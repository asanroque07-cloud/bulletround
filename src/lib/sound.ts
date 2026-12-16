/**
 * Sound kit for BulletRound.
 * Gunshots use real CC0/CC-BY recordings from /public/sounds (see CREDITS.txt).
 * Hits, pickups and alerts are made from short Web Audio tones and noise.
 */

const MUTE_KEY = 'bulletround.muted';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let mutedCache: boolean | null = null;

const SAMPLE_URLS: Record<string, string> = {
  pistol: '/sounds/pistol.wav',
  smg: '/sounds/smg.wav',
  rifle: '/sounds/rifle.wav',
  shotgun: '/sounds/shotgun.wav',
  sniper: '/sounds/sniper.wav',
};

const sampleBuffers: Record<string, AudioBuffer> = {};
const samplePromises: Record<string, Promise<AudioBuffer | null>> = {};

function isMuted(): boolean {
  if (mutedCache === null) {
    try {
      mutedCache = window.localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      mutedCache = false;
    }
  }
  return mutedCache;
}

export function isSoundMuted(): boolean {
  return isMuted();
}

export function setSoundMuted(value: boolean): void {
  mutedCache = value;
  try {
    window.localStorage.setItem(MUTE_KEY, value ? '1' : '0');
  } catch {
    /* private mode or blocked storage */
  }
}

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    return ctx;
  }
  try {
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
    master = null;
    return null;
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  return ctx;
}

function loadSample(c: AudioContext, id: string): Promise<AudioBuffer | null> {
  const url = SAMPLE_URLS[id];
  if (!url) return Promise.resolve(null);
  const ready = sampleBuffers[id] as AudioBuffer | undefined;
  if (ready) return Promise.resolve(ready);
  const loading = samplePromises[id] as Promise<AudioBuffer | null> | undefined;
  if (loading) return loading;

  const promise = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((data) => c.decodeAudioData(data))
    .then((buffer) => {
      sampleBuffers[id] = buffer;
      return buffer;
    })
    .catch(() => null);
  samplePromises[id] = promise;
  return promise;
}

/** Start loading the real gunshot files. Call after the first tap. */
export function preloadShots(): void {
  const c = getCtx();
  if (!c) return;
  for (const id of Object.keys(SAMPLE_URLS)) void loadSample(c, id);
}

/** Call from a tap or click so phones allow sound to start. */
export function unlockAudio(): void {
  const c = getCtx();
  if (!c) return;
  if (c.state === 'suspended') void c.resume().catch(() => undefined);
  preloadShots();
}

function output(c: AudioContext): AudioNode {
  return master ?? c.destination;
}

function getNoise(c: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === c.sampleRate) return noiseBuffer;
  const length = Math.floor(c.sampleRate * 0.8);
  const buffer = c.createBuffer(1, length, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  noiseBuffer = buffer;
  return buffer;
}

interface ToneOptions {
  type?: OscillatorType;
  from: number;
  to: number;
  duration: number;
  gain: number;
  delay?: number;
}

function tone(c: AudioContext, o: ToneOptions): void {
  const t0 = c.currentTime + (o.delay ?? 0);
  const end = t0 + o.duration;
  const osc = c.createOscillator();
  const amp = c.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(Math.max(20, o.from), t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), end);
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain), t0 + Math.min(0.014, o.duration * 0.3));
  amp.gain.exponentialRampToValueAtTime(0.0001, end);
  osc.connect(amp);
  amp.connect(output(c));
  osc.start(t0);
  osc.stop(end + 0.03);
}

interface NoiseOptions {
  duration: number;
  gain: number;
  from?: number;
  to?: number;
  delay?: number;
}

function noise(c: AudioContext, o: NoiseOptions): void {
  const t0 = c.currentTime + (o.delay ?? 0);
  const end = t0 + o.duration;
  const src = c.createBufferSource();
  src.buffer = getNoise(c);
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.max(60, o.from ?? 2400), t0);
  filter.frequency.exponentialRampToValueAtTime(Math.max(60, o.to ?? 400), end);
  filter.Q.value = 0.7;
  const amp = c.createGain();
  amp.gain.setValueAtTime(Math.max(0.0002, o.gain), t0);
  amp.gain.exponentialRampToValueAtTime(0.0001, end);
  src.connect(filter);
  filter.connect(amp);
  amp.connect(output(c));
  src.start(t0);
  src.stop(end + 0.03);
}

function playSample(c: AudioContext, buffer: AudioBuffer, gainValue: number): void {
  const src = c.createBufferSource();
  src.buffer = buffer;
  // Small random pitch shift so repeated shots do not sound the same.
  src.playbackRate.value = 0.97 + Math.random() * 0.06;
  const amp = c.createGain();
  amp.gain.value = gainValue;
  src.connect(amp);
  amp.connect(output(c));
  src.start();
}

interface ShotSpec {
  type: OscillatorType;
  from: number;
  to: number;
  duration: number;
  gain: number;
  noiseGain: number;
  noiseFrom: number;
  noiseTo: number;
}

// Fallback only: used when the real recording has not loaded yet.
const SHOT_SPECS: Record<string, ShotSpec> = {
  pistol: { type: 'triangle', from: 760, to: 190, duration: 0.14, gain: 0.42, noiseGain: 0.16, noiseFrom: 3200, noiseTo: 800 },
  smg: { type: 'square', from: 980, to: 340, duration: 0.07, gain: 0.24, noiseGain: 0.14, noiseFrom: 4200, noiseTo: 1200 },
  rifle: { type: 'sawtooth', from: 520, to: 120, duration: 0.2, gain: 0.36, noiseGain: 0.2, noiseFrom: 2800, noiseTo: 500 },
  shotgun: { type: 'sawtooth', from: 190, to: 55, duration: 0.3, gain: 0.46, noiseGain: 0.34, noiseFrom: 1800, noiseTo: 180 },
  sniper: { type: 'sawtooth', from: 300, to: 60, duration: 0.5, gain: 0.5, noiseGain: 0.3, noiseFrom: 2400, noiseTo: 140 },
};

const SAMPLE_GAIN: Record<string, number> = {
  pistol: 0.7,
  smg: 0.55,
  rifle: 0.75,
  shotgun: 0.85,
  sniper: 0.9,
};

export function playShot(blasterId: string): void {
  if (isMuted()) return;
  const c = getCtx();
  if (!c) return;

  const buffer = sampleBuffers[blasterId];
  if (buffer) {
    playSample(c, buffer, SAMPLE_GAIN[blasterId] ?? 0.7);
    return;
  }

  // Start loading the real recording, and use the synth sound until it is ready.
  void loadSample(c, blasterId);
  const spec = SHOT_SPECS[blasterId] ?? SHOT_SPECS.pistol;
  tone(c, { type: spec.type, from: spec.from, to: spec.to, duration: spec.duration, gain: spec.gain });
  noise(c, { duration: spec.duration + 0.03, gain: spec.noiseGain, from: spec.noiseFrom, to: spec.noiseTo });
}

export function playHit(): void {
  if (isMuted()) return;
  const c = getCtx();
  if (!c) return;
  tone(c, { type: 'sine', from: 560, to: 250, duration: 0.09, gain: 0.34 });
  noise(c, { duration: 0.06, gain: 0.12, from: 3000, to: 900 });
}

export function playKill(): void {
  if (isMuted()) return;
  const c = getCtx();
  if (!c) return;
  tone(c, { type: 'triangle', from: 620, to: 880, duration: 0.11, gain: 0.34 });
  tone(c, { type: 'triangle', from: 880, to: 1320, duration: 0.18, gain: 0.34, delay: 0.1 });
}

export function playHurt(): void {
  if (isMuted()) return;
  const c = getCtx();
  if (!c) return;
  tone(c, { type: 'square', from: 210, to: 75, duration: 0.22, gain: 0.3 });
  noise(c, { duration: 0.14, gain: 0.2, from: 900, to: 160 });
}

export function playDown(): void {
  if (isMuted()) return;
  const c = getCtx();
  if (!c) return;
  tone(c, { type: 'sawtooth', from: 420, to: 55, duration: 0.55, gain: 0.36 });
  noise(c, { duration: 0.4, gain: 0.24, from: 1400, to: 120 });
}

export function playPickup(): void {
  if (isMuted()) return;
  const c = getCtx();
  if (!c) return;
  tone(c, { type: 'sine', from: 520, to: 720, duration: 0.09, gain: 0.3 });
  tone(c, { type: 'sine', from: 760, to: 1120, duration: 0.14, gain: 0.3, delay: 0.09 });
}

export function playCash(): void {
  if (isMuted()) return;
  const c = getCtx();
  if (!c) return;
  tone(c, { type: 'triangle', from: 1320, to: 1760, duration: 0.07, gain: 0.26 });
  tone(c, { type: 'triangle', from: 1760, to: 2340, duration: 0.12, gain: 0.24, delay: 0.07 });
}

export function playReload(): void {
  if (isMuted()) return;
  const c = getCtx();
  if (!c) return;
  // Magazine out, fresh magazine in.
  tone(c, { type: 'square', from: 250, to: 150, duration: 0.045, gain: 0.16 });
  noise(c, { duration: 0.04, gain: 0.1, from: 2600, to: 700, delay: 0.02 });
  tone(c, { type: 'square', from: 170, to: 320, duration: 0.05, gain: 0.18, delay: 0.14 });
  noise(c, { duration: 0.05, gain: 0.12, from: 3200, to: 900, delay: 0.22 });
}

export function playDry(): void {
  if (isMuted()) return;
  const c = getCtx();
  if (!c) return;
  tone(c, { type: 'square', from: 160, to: 110, duration: 0.05, gain: 0.14 });
}
