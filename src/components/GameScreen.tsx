import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import {
  BAG_PICKUP_RANGE_M,
  BLASTERS,
  CASH_VALUES,
  DROP_TTL_MS,
  FOV_DEG,
  GPS_TOLERANCE_M,
  HP_MAX,
  LOOT_INITIAL,
  LOOT_ITEM_IDS,
  LOOT_META,
  LOOT_TTL_MS,
  PICKUP_RANGE_M,
  RESPAWN_MS,
  angleDelta,
  bearingDegrees,
  formatDistance,
  formatReload,
  getBlaster,
  haversineMeters,
  normalizeBearing,
} from '../shared/game.js';
import { useCamera } from '../hooks/useCamera';
import { useCompass } from '../hooks/useCompass';
import { useGeolocation } from '../hooks/useGeolocation';
import { copyText } from '../lib/clipboard';
import { enterFullscreen, exitFullscreen, isFullscreen, isFullscreenSupported } from '../lib/fullscreen';
import {
  isSoundMuted,
  playCash,
  playDown,
  playDry,
  playHit,
  playHurt,
  playKill,
  playPickup,
  playShot,
  setSoundMuted,
  unlockAudio,
} from '../lib/sound';
import type {
  ConnectionState,
  Drop,
  GeoPosition,
  Loot,
  LootItem,
  PlayerState,
  ServerMessage,
  Session,
  Target,
} from '../types';
import {
  AmmoIcon,
  ArrowUpIcon,
  BagIcon,
  CashIcon,
  CloseIcon,
  CompassIcon,
  CrosshairIcon,
  ExitIcon,
  FullscreenExitIcon,
  FullscreenIcon,
  GunIcon,
  PinIcon,
  ReticleIcon,
  ScopeIcon,
  ShareIcon,
  SoundOffIcon,
  SoundOnIcon,
  StarIcon,
} from './Icons';

interface GameScreenProps {
  session: Session;
  onExit: () => void;
}

const BOT_DEFS = [
  { id: 'bot-viper', name: 'Viper', offsetDeg: -17, distanceM: 9, blaster: 'smg' },
  { id: 'bot-nova', name: 'Nova', offsetDeg: 13, distanceM: 18, blaster: 'pistol' },
  { id: 'bot-ghost', name: 'Ghost', offsetDeg: 42, distanceM: 31, blaster: 'rifle' },
  { id: 'bot-blaze', name: 'Blaze', offsetDeg: -46, distanceM: 52, blaster: 'shotgun' },
  { id: 'bot-echo', name: 'Echo', offsetDeg: -3, distanceM: 82, blaster: 'sniper' },
] as const;

interface BotStat {
  hp: number;
  alive: boolean;
  score: number;
  respawnAt: number | null;
}

type BotStats = Record<string, BotStat>;

function initialBotStats(): BotStats {
  const stats: BotStats = {};
  for (const bot of BOT_DEFS) {
    stats[bot.id] = { hp: HP_MAX, alive: true, score: 0, respawnAt: null };
  }
  return stats;
}

interface BotPos {
  offsetDeg: number;
  distanceM: number;
}

type BotPositions = Record<string, BotPos>;

function initialBotPos(): BotPositions {
  const pos: BotPositions = {};
  for (const bot of BOT_DEFS) {
    pos[bot.id] = { offsetDeg: bot.offsetDeg, distanceM: bot.distanceM };
  }
  return pos;
}

interface BotMotion extends BotPos {
  vDeg: number;
  vM: number;
  minM: number;
  maxM: number;
  baseOffset: number;
}

function initialBotMotion(): Record<string, BotMotion> {
  const motion: Record<string, BotMotion> = {};
  for (const bot of BOT_DEFS) {
    motion[bot.id] = {
      offsetDeg: bot.offsetDeg,
      distanceM: bot.distanceM,
      vDeg: (Math.random() < 0.5 ? -1 : 1) * (8 + Math.random() * 14),
      vM: (Math.random() < 0.5 ? -1 : 1) * (0.8 + Math.random() * 1.6),
      minM: Math.max(4, Math.round(bot.distanceM * 0.35)),
      maxM: Math.round(bot.distanceM * 1.8 + 12),
      baseOffset: bot.offsetDeg,
    };
  }
  return motion;
}

function pickRandomBlasterId(): string {
  return BLASTERS[Math.floor(Math.random() * BLASTERS.length)].id;
}

function lootName(item: LootItem, blaster?: string, amount?: number): string {
  if (item === 'gun') return getBlaster(blaster ?? 'pistol').name;
  if (item === 'cash') return `$${amount ?? 50} cash`;
  if (item === 'bullets') return 'Ammo box';
  if (item === 'scope') return 'Scope';
  return 'Loot bag';
}

function lootLabel(item: LootItem): string {
  return LOOT_META[item]?.label ?? 'LOOT';
}

function lootColor(item: LootItem): string {
  return LOOT_META[item]?.color ?? '#ffd24a';
}

const TOP_LANES = [40, 27, 53, 17];
const DROP_LANES = [62, 68, 56, 65];
const LOOT_LANES = [54, 60, 50, 57];
const FEEDBACK_MS = 1350;

type Sheet = 'blaster' | 'nearby' | null;
type FeedbackTone = 'hit' | 'kill' | 'miss';
type ToastTone = 'info' | 'success' | 'danger';

interface Feedback {
  id: number;
  tone: FeedbackTone;
  title: string;
  sub?: string;
}

interface Toast {
  id: number;
  text: string;
  tone: ToastTone;
}

interface DropView {
  id: string;
  blaster: string;
  distanceM: number | null;
  bearing: number | null;
  expiresAt: number;
}

interface SoloDrop {
  id: string;
  blaster: string;
  bearing: number;
  distanceM: number;
  expiresAt: number;
}

interface SoloLoot {
  id: string;
  item: LootItem;
  blaster?: string;
  amount?: number;
  bearing: number;
  distanceM: number;
  expiresAt: number;
}

interface LootView {
  id: string;
  item: LootItem;
  blaster?: string;
  amount?: number;
  distanceM: number | null;
  bearing: number | null;
  expiresAt: number;
}

function newShotId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    /* insecure context */
  }
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function hpPercent(hp: number): number {
  return Math.max(0, Math.min(100, hp));
}

export function GameScreen({ session, onExit }: GameScreenProps) {
  const isMulti = session.mode === 'multi';

  const [blasterId, setBlasterId] = useState(session.blaster);
  const gun = getBlaster(blasterId);

  const { videoRef, state: cameraState } = useCamera();
  const compass = useCompass(true);
  const { position: myPos, status: geoStatus } = useGeolocation(isMulti);

  const [players, setPlayers] = useState<PlayerState[]>([]);
  const [conn, setConn] = useState<ConnectionState>('connecting');
  const [me, setMe] = useState<{ hp: number; alive: boolean; score: number; respawnAt: number | null }>({
    hp: HP_MAX,
    alive: true,
    score: 0,
    respawnAt: null,
  });
  const [botStats, setBotStats] = useState<BotStats>(initialBotStats);
  const [drops, setDrops] = useState<Drop[]>([]);
  const [soloDrops, setSoloDrops] = useState<SoloDrop[]>([]);
  const [lootList, setLootList] = useState<Loot[]>([]);
  const [soloLoot, setSoloLoot] = useState<SoloLoot[]>([]);
  const [botPos, setBotPos] = useState<BotPositions>(initialBotPos);
  const [scoped, setScoped] = useState(false);
  const [cash, setCash] = useState(0);
  const [ammo, setAmmo] = useState(0);
  const [hasScopeLoot, setHasScopeLoot] = useState(false);
  const [bag, setBag] = useState(false);
  const [spawnHeading, setSpawnHeading] = useState<number | null>(null);
  const [panOffset, setPanOffset] = useState(0);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [cooling, setCooling] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [hurtKey, setHurtKey] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [shotFx, setShotFx] = useState(0);
  const [hitPulse, setHitPulse] = useState(0);
  const [muted, setMuted] = useState(() => isSoundMuted());
  const [fullscreen, setFullscreen] = useState(() => isFullscreen());
  const canFullscreen = isFullscreenSupported();

  const wsRef = useRef<WebSocket | null>(null);
  const fireBtnRef = useRef<HTMLButtonElement | null>(null);
  const myPosRef = useRef<GeoPosition | null>(myPos);
  myPosRef.current = myPos;
  const blasterIdRef = useRef(blasterId);
  blasterIdRef.current = blasterId;

  const pendingRef = useRef<Map<string, number>>(new Map());
  const lastShotAtRef = useRef(0);
  const cooldownTimerRef = useRef<number | null>(null);
  const botTimersRef = useRef<Map<string, number>>(new Map());
  const botMotionRef = useRef<Record<string, BotMotion>>(initialBotMotion());
  const soloDropSeq = useRef(0);
  const soloLootSeq = useRef(0);
  const lootSeededRef = useRef(false);
  const feedbackSeq = useRef(0);
  const feedbackTimer = useRef<number | null>(null);
  const toastSeq = useRef(0);
  const toastTimer = useRef<number | null>(null);
  const sceneRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startPan: number; moved: boolean } | null>(null);

  const showFeedback = useCallback((tone: FeedbackTone, title: string, sub?: string) => {
    const id = feedbackSeq.current + 1;
    feedbackSeq.current = id;
    setFeedback({ id, tone, title, sub });
    if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => {
      setFeedback((current) => (current && current.id === id ? null : current));
    }, FEEDBACK_MS);
  }, []);

  const showToast = useCallback((text: string, tone: ToastTone = 'info', ms = 2600) => {
    const id = toastSeq.current + 1;
    toastSeq.current = id;
    setToast({ id, text, tone });
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      setToast((current) => (current && current.id === id ? null : current));
    }, ms);
  }, []);

  const sendJson = useCallback((payload: unknown) => {
    const socket = wsRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  }, []);

  // Shake the camera view: small kick on each shot, bigger shake when hit.
  const kickScene = useCallback(
    (strong = false) => {
      const frames: Keyframe[] = strong
        ? [
            { transform: 'translate(0, 0)' },
            { transform: 'translate(-6px, 4px) rotate(-0.4deg)' },
            { transform: 'translate(5px, -3px) rotate(0.35deg)' },
            { transform: 'translate(-2px, 1px)' },
            { transform: 'translate(0, 0)' },
          ]
        : [
            { transform: 'translateY(0) scale(1)' },
            { transform: 'translateY(4px) scale(1.015)' },
            { transform: 'translateY(0) scale(1)' },
          ];
      const timing: KeyframeAnimationOptions = { duration: strong ? 340 : 150, easing: 'ease-out' };
      for (const el of [sceneRef.current, videoRef.current]) {
        if (el && typeof el.animate === 'function') {
          try {
            el.animate(frames, timing);
          } catch {
            /* older browser without element animation */
          }
        }
      }
    },
    [videoRef],
  );

  const playFireFx = useCallback(
    (blasterId: string) => {
      playShot(blasterId);
      setShotFx((value) => value + 1);
      kickScene(false);
      const btn = fireBtnRef.current;
      if (btn && typeof btn.animate === 'function') {
        try {
          btn.animate(
            [
              { transform: 'scale(1)' },
              { transform: 'scale(0.9)' },
              { transform: 'scale(1.04)' },
              { transform: 'scale(1)' },
            ],
            { duration: 150, easing: 'ease-out' },
          );
        } catch {
          /* ignore */
        }
      }
    },
    [kickScene],
  );

  const toggleSound = () => {
    const next = !muted;
    setMuted(next);
    setSoundMuted(next);
    if (!next) {
      unlockAudio();
      playPickup();
    }
  };

  const toggleFullscreen = () => {
    if (isFullscreen()) {
      void exitFullscreen();
    } else {
      unlockAudio();
      void enterFullscreen();
    }
  };

  const startCooldown = useCallback((ms: number) => {
    setCooling(true);
    if (cooldownTimerRef.current !== null) window.clearTimeout(cooldownTimerRef.current);
    cooldownTimerRef.current = window.setTimeout(() => setCooling(false), ms);
  }, []);

  const equipBlaster = useCallback((nextId: string) => {
    const nextGun = getBlaster(nextId);
    setBlasterId(nextId);
    const elapsed = Date.now() - lastShotAtRef.current;
    const remaining = lastShotAtRef.current > 0 ? Math.max(0, nextGun.fireMs - elapsed) : 0;
    if (cooldownTimerRef.current !== null) window.clearTimeout(cooldownTimerRef.current);
    cooldownTimerRef.current = null;
    if (remaining > 0) {
      setCooling(true);
      cooldownTimerRef.current = window.setTimeout(() => setCooling(false), remaining);
    } else {
      setCooling(false);
    }
  }, []);

  const applyLoot = useCallback(
    (item: LootItem, blaster?: string, amount?: number) => {
      if (item === 'gun' && blaster) {
        const nextGun = getBlaster(blaster);
        equipBlaster(blaster);
        playPickup();
        showToast(`Picked up ${nextGun.name}`, 'success', 2000);
      } else if (item === 'cash') {
        const value = amount ?? 50;
        setCash((current) => current + value);
        playCash();
        showToast(`Picked up $${value} cash`, 'success', 2000);
      } else if (item === 'bullets') {
        setAmmo((current) => current + 1);
        lastShotAtRef.current = 0;
        if (cooldownTimerRef.current !== null) window.clearTimeout(cooldownTimerRef.current);
        cooldownTimerRef.current = null;
        setCooling(false);
        playPickup();
        showToast('Picked up an ammo box — reloaded', 'success', 2200);
      } else if (item === 'scope') {
        setHasScopeLoot(true);
        playPickup();
        showToast('Picked up a scope — tap SCOPE to zoom', 'success', 2600);
      } else if (item === 'bag') {
        setBag(true);
        playPickup();
        showToast(`Picked up a loot bag — pickup reach ${BAG_PICKUP_RANGE_M} m`, 'success', 2600);
      }
    },
    [equipBlaster, showToast],
  );

  // Clear local timers when the arena closes.
  useEffect(() => {
    return () => {
      if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      if (cooldownTimerRef.current !== null) window.clearTimeout(cooldownTimerRef.current);
      pendingRef.current.forEach((timer) => window.clearTimeout(timer));
      pendingRef.current.clear();
      botTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      botTimersRef.current.clear();
    };
  }, []);

  // Keep the full screen button in sync with the browser.
  useEffect(() => {
    const onChange = () => setFullscreen(isFullscreen());
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, []);

  // Turn the scope off when the equipped blaster has no scope and no scope loot is held.
  useEffect(() => {
    if (getBlaster(blasterId).scope <= 0 && !hasScopeLoot) setScoped(false);
  }, [blasterId, hasScopeLoot]);

  // Escape closes an open sheet.
  useEffect(() => {
    if (!sheet) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSheet(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sheet]);

  // Realtime room link. The server owns HP, range and cooldown rules.
  useEffect(() => {
    if (!isMulti) return;

    let disposed = false;
    let socket: WebSocket | null = null;
    let attempt = 0;
    let retryTimer: number | null = null;
    const playerId = session.id;

    const clearPending = () => {
      pendingRef.current.forEach((timer) => window.clearTimeout(timer));
      pendingRef.current.clear();
    };

    const handleMessage = (msg: ServerMessage) => {
      switch (msg.type) {
        case 'welcome': {
          setConn('online');
          setPlayers(msg.players.filter((player) => player.id !== playerId));
          setMe((current) => ({
            ...current,
            hp: msg.you.hp,
            alive: msg.you.alive,
            score: msg.you.score,
            respawnAt: null,
          }));
          setDrops(msg.drops ?? []);
          setLootList(msg.loot ?? []);
          break;
        }
        case 'player-joined': {
          if (msg.player.id === playerId) break;
          setPlayers((current) => [...current.filter((player) => player.id !== msg.player.id), msg.player]);
          showToast(`${msg.player.name} joined the room`, 'success');
          break;
        }
        case 'player-left': {
          setPlayers((current) => current.filter((player) => player.id !== msg.id));
          break;
        }
        case 'player-moved': {
          setPlayers((current) =>
            current.map((player) =>
              player.id === msg.id ? { ...player, lat: msg.lat, lng: msg.lng } : player,
            ),
          );
          break;
        }
        case 'player-updated': {
          const updated = msg.player;
          if (updated.id === playerId) {
            setMe((current) => ({
              ...current,
              hp: updated.hp,
              alive: updated.alive,
              score: updated.score,
              respawnAt: updated.alive ? null : current.respawnAt,
            }));
            if (msg.reason === 'respawn') showToast('You are back in play', 'success', 1800);
          } else {
            setPlayers((current) => {
              if (current.some((player) => player.id === updated.id)) {
                return current.map((player) => (player.id === updated.id ? updated : player));
              }
              return [...current, updated];
            });
            if (msg.reason === 'respawn') showToast(`${updated.name} is back in play`, 'info', 2000);
          }
          break;
        }
        case 'shot': {
          const pendingTimer = pendingRef.current.get(msg.shotId);
          if (pendingTimer !== undefined) {
            window.clearTimeout(pendingTimer);
            pendingRef.current.delete(msg.shotId);
          }

          setPlayers((current) =>
            current.map((player) => {
              if (player.id === msg.targetId) {
                return { ...player, hp: msg.targetHp, alive: msg.targetAlive };
              }
              if (player.id === msg.shooterId) return { ...player, score: msg.score };
              return player;
            }),
          );

          if (msg.targetId === playerId) {
            const down = !msg.targetAlive;
            setMe((current) => ({
              ...current,
              hp: msg.targetHp,
              alive: msg.targetAlive,
              respawnAt: down ? Date.now() + RESPAWN_MS : null,
            }));
            setHurtKey((key) => key + 1);
            setSheet(null);
            kickScene(true);
            if (down) playDown();
            else playHurt();
            if (typeof navigator.vibrate === 'function') navigator.vibrate(down ? [90, 60, 140] : 70);
            showToast(
              down
                ? `${msg.shooterName} downed you −${msg.damage}`
                : `${msg.shooterName} hit you −${msg.damage}`,
              'danger',
              2600,
            );
          } else if (msg.shooterId === playerId) {
            setMe((current) => ({ ...current, score: msg.score }));
            setHitPulse((value) => value + 1);
            const shotGun = getBlaster(msg.shooterBlaster);
            if (msg.targetAlive) {
              playHit();
              showFeedback(
                'hit',
                `HIT −${msg.damage}`,
                `${msg.targetName} · ${formatDistance(msg.distanceM)} · ${shotGun.name}`,
              );
            } else {
              playKill();
              showFeedback('kill', `DOWNED ${msg.targetName}`, `+1 point · ${formatDistance(msg.distanceM)}`);
            }
          } else {
            showToast(`${msg.shooterName} hit ${msg.targetName} −${msg.damage}`, 'info', 2200);
          }
          break;
        }
        case 'shot-miss': {
          const pendingTimer = pendingRef.current.get(msg.shotId);
          if (pendingTimer !== undefined) {
            window.clearTimeout(pendingTimer);
            pendingRef.current.delete(msg.shotId);
          }
          if (msg.reason === 'cooldown') {
            showToast('Reloading — wait a moment', 'info', 1000);
          } else if (msg.reason === 'out_of_range') {
            showFeedback(
              'miss',
              'OUT OF RANGE',
              `${formatDistance(msg.distanceM)} away · reach ${formatDistance(msg.rangeM)}`,
            );
          } else if (msg.reason === 'you_down') {
            showToast('You are down — wait to respawn', 'danger');
          } else if (msg.reason === 'no_location') {
            showFeedback('miss', 'WAITING FOR GPS', 'Allow location to shoot');
          } else if (msg.reason === 'target_down') {
            showFeedback('miss', 'TARGET IS DOWN', 'Wait for them to respawn');
          } else {
            showFeedback('miss', 'SHOT FAILED', 'The target is out of reach');
          }
          break;
        }
        case 'drop-created': {
          setDrops((current) => [...current.filter((drop) => drop.id !== msg.drop.id), msg.drop]);
          break;
        }
        case 'drop-picked': {
          setDrops((current) => current.filter((drop) => drop.id !== msg.dropId));
          const picked = msg.player;
          const pickedGun = getBlaster(picked.blaster);
          if (picked.id === playerId) {
            equipBlaster(picked.blaster);
            setSheet(null);
            playPickup();
            showToast(`Picked up ${pickedGun.name}`, 'success', 2000);
          } else {
            setPlayers((current) => {
              if (current.some((player) => player.id === picked.id)) {
                return current.map((player) => (player.id === picked.id ? picked : player));
              }
              return [...current, picked];
            });
            showToast(`${picked.name} picked up ${pickedGun.name}`, 'info', 2200);
          }
          break;
        }
        case 'drop-removed': {
          setDrops((current) => current.filter((drop) => drop.id !== msg.dropId));
          break;
        }
        case 'loot-created': {
          setLootList((current) => [...current.filter((loot) => loot.id !== msg.loot.id), msg.loot]);
          break;
        }
        case 'loot-removed': {
          setLootList((current) => current.filter((loot) => loot.id !== msg.lootId));
          break;
        }
        case 'loot-picked': {
          setLootList((current) => current.filter((loot) => loot.id !== msg.lootId));
          const picker = msg.player;
          if (picker.id === playerId) {
            applyLoot(msg.item, msg.blaster ?? picker.blaster, msg.amount);
            setSheet(null);
          } else {
            setPlayers((current) => {
              if (current.some((player) => player.id === picker.id)) {
                return current.map((player) => (player.id === picker.id ? picker : player));
              }
              return [...current, picker];
            });
            showToast(`${picker.name} took ${lootName(msg.item, msg.blaster, msg.amount)}`, 'info', 2200);
          }
          break;
        }
        case 'pickup-miss': {
          if (msg.reason === 'too_far') {
            showFeedback(
              'miss',
              'TOO FAR TO PICK UP',
              `${formatDistance(msg.distanceM)} away · get within ${formatDistance(msg.rangeM)}`,
            );
          } else if (msg.reason === 'no_drop') {
            showToast(msg.lootId ? 'That loot is already gone' : 'That gun is already gone', 'info', 1800);
          } else if (msg.reason === 'you_down') {
            showToast('You are down — wait to respawn', 'danger');
          } else if (msg.reason === 'no_location') {
            showFeedback('miss', 'WAITING FOR GPS', 'Allow location to pick up guns');
          } else {
            showFeedback('miss', 'PICKUP FAILED', 'Try again in a moment');
          }
          break;
        }
        case 'error': {
          showToast(msg.message, 'danger', 3200);
          break;
        }
      }
    };

    const connect = () => {
      if (disposed) return;
      setConn(attempt === 0 ? 'connecting' : 'reconnecting');

      let nextSocket: WebSocket;
      try {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        nextSocket = new WebSocket(`${protocol}//${window.location.host}/ws`);
      } catch {
        retryTimer = window.setTimeout(() => {
          attempt += 1;
          connect();
        }, 1500);
        return;
      }

      socket = nextSocket;
      wsRef.current = nextSocket;

      nextSocket.onopen = () => {
        if (disposed) return;
        attempt = 0;
        const position = myPosRef.current;
        nextSocket.send(
          JSON.stringify({
            type: 'join',
            room: session.room,
            player: {
              id: session.id,
              name: session.name,
              blaster: blasterIdRef.current,
              lat: position?.lat ?? null,
              lng: position?.lng ?? null,
            },
          }),
        );
      };

      nextSocket.onmessage = (event) => {
        if (disposed) return;
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerMessage;
        } catch {
          return;
        }
        handleMessage(msg);
      };

      nextSocket.onclose = () => {
        if (disposed) return;
        if (wsRef.current === nextSocket) wsRef.current = null;
        clearPending();
        setPlayers([]);
        setDrops([]);
        setLootList([]);
        setConn('reconnecting');
        retryTimer = window.setTimeout(
          () => {
            attempt += 1;
            connect();
          },
          Math.min(700 * 2 ** Math.min(attempt, 3), 5000),
        );
      };

      nextSocket.onerror = () => {
        /* onclose follows */
      };
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      clearPending();
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onclose = null;
        socket.onerror = null;
        try {
          socket.close();
        } catch {
          /* already closed */
        }
      }
      if (wsRef.current === socket) wsRef.current = null;
      setPlayers([]);
      setDrops([]);
      setLootList([]);
    };
  }, [
    isMulti,
    session.room,
    session.id,
    session.name,
    showFeedback,
    showToast,
    equipBlaster,
    kickScene,
    applyLoot,
  ]);

  // Share live position with the room.
  useEffect(() => {
    if (!isMulti || !myPos) return;
    sendJson({ type: 'move', lat: myPos.lat, lng: myPos.lng });
  }, [isMulti, myPos, sendJson]);

  // Share blaster changes with the room.
  useEffect(() => {
    if (!isMulti) return;
    sendJson({ type: 'switch', blaster: blasterId });
  }, [isMulti, blasterId, sendJson]);

  // Anchor practice targets to the direction the phone faced when play started.
  useEffect(() => {
    if (isMulti || spawnHeading !== null) return;
    if (compass.status === 'ready') setSpawnHeading(compass.heading);
    else if (compass.status === 'unavailable') setSpawnHeading(0);
  }, [isMulti, spawnHeading, compass.status, compass.heading]);

  // Practice targets walk around. Their distance and direction keep changing.
  useEffect(() => {
    if (isMulti) return;
    let last = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const dt = Math.min(0.4, (now - last) / 1000);
      last = now;
      const motion = botMotionRef.current;
      const next: BotPositions = {};
      for (const bot of BOT_DEFS) {
        const m = motion[bot.id];
        m.offsetDeg += m.vDeg * dt;
        m.distanceM += m.vM * dt;
        if (m.offsetDeg > m.baseOffset + 42 || m.offsetDeg < m.baseOffset - 42) {
          m.vDeg = -m.vDeg;
          m.offsetDeg = Math.max(m.baseOffset - 42, Math.min(m.baseOffset + 42, m.offsetDeg));
        }
        if (m.distanceM > m.maxM || m.distanceM < m.minM) {
          m.vM = -m.vM;
          m.distanceM = Math.max(m.minM, Math.min(m.maxM, m.distanceM));
        }
        // Now and then change pace or heading so the walk looks alive.
        if (Math.random() < 0.04) {
          m.vDeg = (Math.random() < 0.5 ? -1 : 1) * (8 + Math.random() * 14);
          m.vM = (Math.random() < 0.5 ? -1 : 1) * (0.8 + Math.random() * 1.6);
        }
        next[bot.id] = { offsetDeg: m.offsetDeg, distanceM: m.distanceM };
      }
      setBotPos(next);
    }, 120);
    return () => window.clearInterval(timer);
  }, [isMulti]);

  // Practice loot crates: seed one of each item, then keep a few on the field.
  useEffect(() => {
    if (isMulti || spawnHeading === null || lootSeededRef.current) return;
    lootSeededRef.current = true;
    const base = spawnHeading;
    const make = (item: LootItem): SoloLoot => ({
      id: `solo-loot-${++soloLootSeq.current}`,
      item,
      blaster: item === 'gun' ? pickRandomBlasterId() : undefined,
      amount: item === 'cash' ? CASH_VALUES[Math.floor(Math.random() * CASH_VALUES.length)] : undefined,
      bearing: normalizeBearing(base + (-62 + Math.random() * 124)),
      distanceM: Math.round((8 + Math.random() * 17) * 10) / 10,
      expiresAt: Date.now() + LOOT_TTL_MS,
    });
    setSoloLoot([...LOOT_ITEM_IDS].map((item) => make(item as LootItem)));
    const timer = window.setInterval(() => {
      setSoloLoot((current) => {
        const now = Date.now();
        const alive = current.filter((loot) => loot.expiresAt > now);
        if (alive.length >= LOOT_INITIAL) return alive;
        const item = LOOT_ITEM_IDS[Math.floor(Math.random() * LOOT_ITEM_IDS.length)] as LootItem;
        return [...alive, make(item)];
      });
    }, 6000);
    return () => window.clearInterval(timer);
  }, [isMulti, spawnHeading]);

  // Tick the respawn countdown while waiting.
  useEffect(() => {
    if (me.respawnAt === null) return;
    setNowTick(Date.now());
    const timer = window.setInterval(() => setNowTick(Date.now()), 150);
    return () => window.clearInterval(timer);
  }, [me.respawnAt]);

  // Tick while dropped guns or loot lie on the field so expired ones fade out.
  useEffect(() => {
    if (drops.length === 0 && soloDrops.length === 0 && lootList.length === 0 && soloLoot.length === 0) return;
    setNowTick(Date.now());
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [drops.length, soloDrops.length, lootList.length, soloLoot.length]);

  const targets = useMemo<Target[]>(() => {
    if (!isMulti) {
      const base = spawnHeading ?? 0;
      return BOT_DEFS.map((bot) => {
        const stat = botStats[bot.id] ?? { hp: HP_MAX, alive: true, score: 0, respawnAt: null };
        const pos = botPos[bot.id] ?? { offsetDeg: bot.offsetDeg, distanceM: bot.distanceM };
        return {
          id: bot.id,
          name: bot.name,
          kind: 'bot' as const,
          blaster: bot.blaster,
          hp: stat.hp,
          alive: stat.alive,
          score: stat.score,
          distanceM: pos.distanceM,
          bearing: normalizeBearing(base + pos.offsetDeg),
          respawnAt: stat.respawnAt,
        };
      });
    }

    return players.map((player) => {
      let distanceM: number | null = null;
      let bearing: number | null = null;
      if (myPos && player.lat !== null && player.lng !== null) {
        distanceM = haversineMeters(myPos, { lat: player.lat, lng: player.lng });
        bearing = bearingDegrees(myPos, { lat: player.lat, lng: player.lng });
      }
      return {
        id: player.id,
        name: player.name,
        kind: 'player' as const,
        blaster: player.blaster,
        hp: player.hp,
        alive: player.alive,
        score: player.score,
        distanceM,
        bearing,
        respawnAt: null,
      };
    });
  }, [isMulti, botStats, botPos, spawnHeading, players, myPos]);

  const compassReady = compass.status === 'ready';
  const viewHeading = normalizeBearing((compassReady ? compass.heading : 0) + panOffset);

  const scopeZoom = gun.scope > 0 ? gun.scope : hasScopeLoot ? 2 : 0;
  const viewFov = scoped && scopeZoom > 0 ? FOV_DEG / scopeZoom : FOV_DEG;
  const pickupRange = bag ? BAG_PICKUP_RANGE_M : PICKUP_RANGE_M;

  // Put targets in camera view by bearing, with simple lane spreading.
  const markers = useMemo(() => {
    const halfTan = Math.tan(((viewFov / 2) * Math.PI) / 180);
    const items: { target: Target; rel: number; x: number }[] = [];

    for (const target of targets) {
      if (target.bearing === null) continue;
      const rel = angleDelta(viewHeading, target.bearing);
      if (Math.abs(rel) > viewFov / 2) continue;
      const rawX = 50 + (Math.tan((rel * Math.PI) / 180) / halfTan) * 43;
      items.push({ target, rel, x: Math.min(93, Math.max(7, rawX)) });
    }

    items.sort((a, b) => a.x - b.x);
    const laneLastX: number[] = [];
    const laidOut = items.map((item) => {
      let lane = 0;
      while (lane < laneLastX.length && item.x - laneLastX[lane] < 19) lane += 1;
      laneLastX[lane] = item.x;
      return { ...item, top: TOP_LANES[Math.min(lane, TOP_LANES.length - 1)] };
    });
    laidOut.sort((a, b) => a.rel - b.rel);
    return laidOut;
  }, [targets, viewHeading, viewFov]);

  // Dropped guns on the field, nearest first. Practice drops use fixed bearings.
  const dropViews = useMemo<DropView[]>(() => {
    const items: DropView[] = isMulti
      ? drops.map((drop) => {
          let distanceM: number | null = null;
          let bearing: number | null = null;
          if (myPos) {
            distanceM = haversineMeters(myPos, { lat: drop.lat, lng: drop.lng });
            bearing = bearingDegrees(myPos, { lat: drop.lat, lng: drop.lng });
          }
          return { id: drop.id, blaster: drop.blaster, distanceM, bearing, expiresAt: drop.expiresAt };
        })
      : soloDrops.map((drop) => ({ ...drop }));
    return items
      .filter((drop) => drop.expiresAt > nowTick)
      .sort((a, b) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity));
  }, [isMulti, drops, soloDrops, myPos, nowTick]);

  // Put dropped guns in camera view below the player markers.
  const dropMarkers = useMemo(() => {
    const halfTan = Math.tan(((viewFov / 2) * Math.PI) / 180);
    const items: { drop: DropView; x: number }[] = [];
    for (const drop of dropViews) {
      if (drop.bearing === null) continue;
      const rel = angleDelta(viewHeading, drop.bearing);
      if (Math.abs(rel) > viewFov / 2) continue;
      const rawX = 50 + (Math.tan((rel * Math.PI) / 180) / halfTan) * 43;
      items.push({ drop, x: Math.min(93, Math.max(7, rawX)) });
    }
    items.sort((a, b) => a.x - b.x);
    const laneLastX: number[] = [];
    return items.map((item) => {
      let lane = 0;
      while (lane < laneLastX.length && item.x - laneLastX[lane] < 22) lane += 1;
      laneLastX[lane] = item.x;
      return { ...item, top: DROP_LANES[Math.min(lane, DROP_LANES.length - 1)] };
    });
  }, [dropViews, viewHeading, viewFov]);

  // Loot crates on the field (practice crates use local bearings).
  const lootViews = useMemo<LootView[]>(() => {
    const items: LootView[] = isMulti
      ? lootList.map((loot) => {
          let distanceM: number | null = null;
          let bearing: number | null = null;
          if (myPos) {
            distanceM = haversineMeters(myPos, { lat: loot.lat, lng: loot.lng });
            bearing = bearingDegrees(myPos, { lat: loot.lat, lng: loot.lng });
          }
          return {
            id: loot.id,
            item: loot.item,
            blaster: loot.blaster,
            amount: loot.amount,
            distanceM,
            bearing,
            expiresAt: loot.expiresAt,
          };
        })
      : soloLoot.map((loot) => ({
          id: loot.id,
          item: loot.item,
          blaster: loot.blaster,
          amount: loot.amount,
          distanceM: loot.distanceM,
          bearing: loot.bearing,
          expiresAt: loot.expiresAt,
        }));
    return items
      .filter((loot) => loot.expiresAt > nowTick)
      .sort((a, b) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity));
  }, [isMulti, lootList, soloLoot, myPos, nowTick]);

  // Put loot crates in camera view above the dropped guns.
  const lootMarkers = useMemo(() => {
    const halfTan = Math.tan(((viewFov / 2) * Math.PI) / 180);
    const items: { loot: LootView; x: number }[] = [];
    for (const loot of lootViews) {
      if (loot.bearing === null) continue;
      const rel = angleDelta(viewHeading, loot.bearing);
      if (Math.abs(rel) > viewFov / 2) continue;
      const rawX = 50 + (Math.tan((rel * Math.PI) / 180) / halfTan) * 43;
      items.push({ loot, x: Math.min(93, Math.max(7, rawX)) });
    }
    items.sort((a, b) => a.x - b.x);
    const laneLastX: number[] = [];
    return items.map((item) => {
      let lane = 0;
      while (lane < laneLastX.length && item.x - laneLastX[lane] < 22) lane += 1;
      laneLastX[lane] = item.x;
      return { ...item, top: LOOT_LANES[Math.min(lane, LOOT_LANES.length - 1)] };
    });
  }, [lootViews, viewHeading, viewFov]);

  const rangeLimit = gun.rangeM + GPS_TOLERANCE_M;

  const aimTarget = useMemo(() => {
    let best: Target | null = null;
    let bestAngle = Infinity;
    const limit = gun.rangeM + GPS_TOLERANCE_M;
    for (const target of targets) {
      if (!target.alive || target.bearing === null || target.distanceM === null) continue;
      const rel = angleDelta(viewHeading, target.bearing);
      if (Math.abs(rel) > viewFov / 2) continue;
      if (target.distanceM > limit) continue;
      const absRel = Math.abs(rel);
      if (absRel < bestAngle) {
        bestAngle = absRel;
        best = target;
      }
    }
    return best;
  }, [targets, viewHeading, viewFov, gun.rangeM]);

  const nearbyTargets = useMemo(() => {
    return [...targets].sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      return (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity);
    });
  }, [targets]);

  const hasAliveTarget = targets.some((target) => target.alive);
  const hasAliveInView = markers.some((marker) => marker.target.alive);
  const inReachCount = targets.filter(
    (target) => target.alive && target.distanceM !== null && target.distanceM <= rangeLimit,
  ).length;
  const respawnIn = me.respawnAt !== null ? Math.max(0, Math.ceil((me.respawnAt - nowTick) / 1000)) : 0;

  const inviteUrl = useMemo(() => {
    if (!isMulti) return '';
    return `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(session.room)}`;
  }, [isMulti, session.room]);

  const invite = useCallback(async () => {
    if (!inviteUrl) return;

    const fallbackCopy = async () => {
      const ok = await copyText(inviteUrl);
      if (ok) showToast(`Invite link copied · room ${session.room}`, 'success');
      else showToast(`Share this link: ${inviteUrl}`, 'info', 6000);
    };

    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({
          title: 'BulletRound',
          text: `Join my BulletRound room ${session.room}. Open this link on your phone.`,
          url: inviteUrl,
        });
        return;
      }
      await fallbackCopy();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      await fallbackCopy();
    }
  }, [inviteUrl, session.room, showToast]);

  const copyInviteLink = useCallback(async () => {
    if (!inviteUrl) return;
    const ok = await copyText(inviteUrl);
    if (ok) showToast('Invite link copied', 'success');
    else showToast(`Share this link: ${inviteUrl}`, 'info', 6000);
  }, [inviteUrl, showToast]);

  const resetView = () => setPanOffset(0);

  const lookAt = (bearing: number) => {
    const base = compassReady ? compass.heading : 0;
    setPanOffset(angleDelta(base, bearing));
    setSheet(null);
  };

  const chooseBlaster = (nextId: string) => {
    equipBlaster(nextId);
    setSheet(null);
    showToast(`${getBlaster(nextId).name} equipped`, 'success', 1600);
  };

  const pickupDrop = (drop: DropView) => {
    if (!me.alive) {
      showToast('You are down — wait to respawn', 'danger');
      return;
    }
    const dropGun = getBlaster(drop.blaster);
    if (drop.distanceM === null) {
      showFeedback(
        'miss',
        isMulti ? 'WAITING FOR GPS' : 'NO DROP DATA',
        isMulti ? 'Allow location to pick up guns' : 'Try again',
      );
      return;
    }
    if (drop.distanceM > pickupRange) {
      showFeedback(
        'miss',
        'TOO FAR TO PICK UP',
        `${dropGun.name} · ${formatDistance(drop.distanceM)} away · get within ${formatDistance(pickupRange)}`,
      );
      return;
    }

    if (!isMulti) {
      setSoloDrops((current) => current.filter((item) => item.id !== drop.id));
      equipBlaster(drop.blaster);
      setSheet(null);
      playPickup();
      showToast(`Picked up ${dropGun.name}`, 'success', 2000);
      return;
    }

    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN || conn !== 'online') {
      showToast('Reconnecting to the room — try again in a moment', 'danger');
      return;
    }
    sendJson({ type: 'pickup', dropId: drop.id });
  };

  const pickupLoot = (loot: LootView) => {
    if (!me.alive) {
      showToast('You are down — wait to respawn', 'danger');
      return;
    }
    const name = lootName(loot.item, loot.blaster, loot.amount);
    if (loot.distanceM === null) {
      showFeedback(
        'miss',
        isMulti ? 'WAITING FOR GPS' : 'NO LOOT DATA',
        isMulti ? 'Allow location to take loot crates' : 'Try again',
      );
      return;
    }
    if (loot.distanceM > pickupRange) {
      showFeedback(
        'miss',
        'TOO FAR TO PICK UP',
        `${name} · ${formatDistance(loot.distanceM)} away · get within ${formatDistance(pickupRange)}`,
      );
      return;
    }

    if (!isMulti) {
      setSoloLoot((current) => current.filter((item) => item.id !== loot.id));
      applyLoot(loot.item, loot.blaster, loot.amount);
      setSheet(null);
      return;
    }

    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN || conn !== 'online') {
      showToast('Reconnecting to the room — try again in a moment', 'danger');
      return;
    }
    sendJson({ type: 'pickup-loot', lootId: loot.id });
  };

  const toggleScope = () => {
    if (scopeZoom <= 0) return;
    setScoped((value) => !value);
    playDry();
  };

  const fireAt = (target: Target) => {
    if (!me.alive) {
      showToast('You are down — wait to respawn', 'danger');
      return;
    }
    if (!target.alive) {
      showFeedback('miss', 'TARGET IS DOWN', 'Wait for them to respawn');
      return;
    }

    const shotGun = getBlaster(blasterId);
    const distance = target.distanceM;
    if (distance === null) {
      showFeedback(
        'miss',
        'NO DISTANCE YET',
        isMulti ? 'That player has no GPS fix yet' : 'No target data',
      );
      return;
    }
    if (distance > shotGun.rangeM + GPS_TOLERANCE_M) {
      showFeedback(
        'miss',
        'OUT OF RANGE',
        `${formatDistance(distance)} away · ${shotGun.short} reaches ${formatDistance(shotGun.rangeM)}`,
      );
      return;
    }

    const now = Date.now();
    if (now - lastShotAtRef.current < shotGun.fireMs) {
      playDry();
      showToast('Reloading…', 'info', 900);
      return;
    }

    if (!isMulti) {
      lastShotAtRef.current = now;
      startCooldown(shotGun.fireMs);
      playFireFx(shotGun.id);
      const nextHp = Math.max(0, target.hp - shotGun.damage);
      const down = nextHp <= 0;

      if (down) {
        setBotStats((current) => ({
          ...current,
          [target.id]: { ...current[target.id], hp: 0, alive: false, respawnAt: now + RESPAWN_MS },
        }));
        setMe((current) => ({ ...current, score: current.score + 1 }));
        const existing = botTimersRef.current.get(target.id);
        if (existing !== undefined) window.clearTimeout(existing);
        const timer = window.setTimeout(() => {
          botTimersRef.current.delete(target.id);
          setBotStats((current) => ({
            ...current,
            [target.id]: { ...current[target.id], hp: HP_MAX, alive: true, respawnAt: null },
          }));
        }, RESPAWN_MS);
        botTimersRef.current.set(target.id, timer);
        // The downed target drops its blaster near the player, so it can be picked up.
        const dropBearing = target.bearing ?? viewHeading;
        const dropId = `solo-${target.id}-${++soloDropSeq.current}`;
        setSoloDrops((current) => [
          ...current.filter((item) => item.expiresAt > now && !item.id.startsWith(`solo-${target.id}-`)).slice(-4),
          {
            id: dropId,
            blaster: target.blaster,
            bearing: dropBearing,
            distanceM: Math.min(distance, 10),
            expiresAt: now + DROP_TTL_MS,
          },
        ]);
        playKill();
        setHitPulse((value) => value + 1);
        showFeedback('kill', `DOWNED ${target.name}`, `+1 point · ${formatDistance(distance)}`);
      } else {
        setBotStats((current) => ({
          ...current,
          [target.id]: { ...current[target.id], hp: nextHp },
        }));
        playHit();
        setHitPulse((value) => value + 1);
        showFeedback('hit', `HIT −${shotGun.damage}`, `${target.name} · ${formatDistance(distance)}`);
      }
      return;
    }

    if (!myPos) {
      showFeedback('miss', 'WAITING FOR GPS', 'Allow location to shoot');
      return;
    }
    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN || conn !== 'online') {
      showToast('Reconnecting to the room — try again in a moment', 'danger');
      return;
    }

    lastShotAtRef.current = now;
    startCooldown(shotGun.fireMs);
    const shotId = newShotId();
    const timeout = window.setTimeout(() => {
      pendingRef.current.delete(shotId);
      showToast('No reply from the arena', 'danger');
    }, 5000);
    pendingRef.current.set(shotId, timeout);
    sendJson({ type: 'shoot', shotId, targetId: target.id });
    playFireFx(shotGun.id);
  };

  const onFire = () => {
    if (!me.alive) {
      showToast('You are down — wait to respawn', 'danger');
      return;
    }
    const shotGun = getBlaster(blasterId);
    if (Date.now() - lastShotAtRef.current < shotGun.fireMs) {
      playDry();
      showToast('Reloading…', 'info', 900);
      return;
    }
    if (aimTarget) {
      fireAt(aimTarget);
      return;
    }
    if (hasAliveInView) {
      playDry();
      showFeedback(
        'miss',
        'OUT OF RANGE',
        `No target in reach · ${shotGun.name} reaches ${formatDistance(shotGun.rangeM)}`,
      );
      return;
    }
    if (hasAliveTarget) {
      showToast('No one in view — open NEARBY to turn', 'info');
      return;
    }
    showToast(
      isMulti ? `Room ${session.room} is empty — invite a friend` : 'No targets nearby',
      'info',
    );
  };

  const onScenePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startPan: panOffset,
      moved: false,
    };
  };

  const onScenePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (Math.abs(dx) > 6) drag.moved = true;
    if (!drag.moved) return;
    const width = sceneRef.current?.clientWidth || window.innerWidth;
    setPanOffset(drag.startPan - (dx / width) * viewFov);
  };

  const onScenePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  };

  const gpsLabel = !isMulti
    ? 'PRACTICE · NO GPS NEEDED'
    : geoStatus === 'ready' && myPos
      ? `GPS ±${Math.round(myPos.accuracy)} m`
      : geoStatus === 'denied'
        ? 'GPS BLOCKED'
        : geoStatus === 'unavailable'
          ? 'NO GPS FIX'
          : 'GPS…';
  const gpsTone = !isMulti
    ? 'dim'
    : geoStatus === 'ready'
      ? 'ok'
      : geoStatus === 'locating' || geoStatus === 'idle'
        ? 'dim'
        : 'warn';

  const camLabel =
    cameraState === 'on'
      ? 'CAM LIVE'
      : cameraState === 'requesting'
        ? 'CAM…'
        : cameraState === 'denied'
          ? 'CAM BLOCKED'
          : 'NO CAM';
  const camTone = cameraState === 'on' ? 'ok' : cameraState === 'requesting' ? 'dim' : 'warn';

  const netNotice = isMulti && conn !== 'online'
    ? conn === 'connecting'
      ? 'Linking to room…'
      : 'Connection lost — reconnecting. Your shots are paused.'
    : null;

  const hudNote =
    isMulti && (geoStatus === 'denied' || geoStatus === 'unavailable')
      ? 'Location is off. Allow location so nearby players can find you.'
      : cameraState === 'denied'
        ? 'Camera is off. Allow it in site settings, or keep playing in sensor view.'
        : cameraState === 'unavailable'
          ? 'No camera found. Playing in sensor view.'
          : null;

  const showEmptyRoom = isMulti && conn === 'online' && players.length === 0 && me.alive && !sheet;
  const showViewHint = hasAliveTarget && !hasAliveInView && !toast && !sheet && me.alive;
  const hpClass = me.hp <= 25 ? 'critical' : me.hp <= 55 ? 'low' : '';
  const connectionDot = !isMulti ? 'practice' : conn === 'online' ? 'on' : 'warn';
  const connectionText = !isMulti
    ? ''
    : conn === 'online'
      ? 'LIVE'
      : conn === 'connecting'
        ? 'LINKING'
        : 'RECONNECTING';

  return (
    <div className="game">
      <div
        className={`camera-layer ${scoped ? 'scoped' : ''}`}
        style={{ '--zoom': scopeZoom } as CSSProperties}
        aria-hidden="true"
      >
        <video ref={videoRef} className="camera-feed" autoPlay playsInline muted />
        {cameraState !== 'on' && <div className="camera-fallback" />}
        <div className="scene-shade" />
        <div className="scanlines" />
      </div>

      <div key={hurtKey} className={`hurt-flash ${hurtKey > 0 ? 'active' : ''}`} aria-hidden="true" />
      {shotFx > 0 && <div key={shotFx} className="muzzle-flash" aria-hidden="true" />}

      <div
        ref={sceneRef}
        className="scene"
        onPointerDown={onScenePointerDown}
        onPointerMove={onScenePointerMove}
        onPointerUp={onScenePointerEnd}
        onPointerCancel={onScenePointerEnd}
      >
        {me.alive &&
          markers.map(({ target, x, top }) => {
            const inReach =
              target.alive &&
              target.distanceM !== null &&
              target.distanceM <= gun.rangeM + GPS_TOLERANCE_M;
            return (
              <button
                key={target.id}
                type="button"
                className={`marker ${inReach ? 'in' : 'out'} ${target.alive ? '' : 'down'}`}
                style={{ left: `${x}%`, top: `${top}%` }}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => fireAt(target)}
                aria-label={`${target.name}, ${formatDistance(target.distanceM)}, ${
                  target.alive ? (inReach ? 'in range' : 'out of range') : 'down'
                }. Tap to shoot.`}
              >
                <span className="marker-reticle">
                  <ReticleIcon />
                </span>
                <span className="marker-name">{target.name}</span>
                <span className="marker-dist">
                  {target.alive ? formatDistance(target.distanceM) : 'DOWN'}
                </span>
                {target.alive && (
                  <span className="marker-hp" aria-hidden="true">
                    <span style={{ width: `${hpPercent(target.hp)}%` }} />
                  </span>
                )}
              </button>
            );
          })}

        {me.alive &&
          dropMarkers.map(({ drop, x, top }) => {
            const dropGun = getBlaster(drop.blaster);
            const canPick = drop.distanceM !== null && drop.distanceM <= pickupRange;
            return (
              <button
                key={drop.id}
                type="button"
                className={`marker drop-marker ${canPick ? 'in' : 'out'}`}
                style={{ left: `${x}%`, top: `${top}%`, '--gun': dropGun.color } as CSSProperties}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => pickupDrop(drop)}
                aria-label={`Dropped ${dropGun.name}, ${formatDistance(drop.distanceM)} away. ${
                  canPick ? 'Tap to pick up.' : 'Too far to pick up.'
                }`}
              >
                <span className="marker-reticle drop-reticle">
                  <GunIcon />
                </span>
                <span className="marker-name">{dropGun.short} DROP</span>
                <span className="marker-dist">
                  {canPick ? `PICK UP · ${formatDistance(drop.distanceM)}` : formatDistance(drop.distanceM)}
                </span>
              </button>
            );
          })}

        {me.alive &&
          lootMarkers.map(({ loot, x, top }) => {
            const canPick = loot.distanceM !== null && loot.distanceM <= pickupRange;
            const color = lootColor(loot.item);
            const LootIcon =
              loot.item === 'gun'
                ? GunIcon
                : loot.item === 'cash'
                  ? CashIcon
                  : loot.item === 'bullets'
                    ? AmmoIcon
                    : loot.item === 'scope'
                      ? ScopeIcon
                      : BagIcon;
            const title = loot.item === 'gun' ? `${getBlaster(loot.blaster ?? 'pistol').short} GUN` : lootLabel(loot.item);
            return (
              <button
                key={loot.id}
                type="button"
                className={`marker drop-marker loot-marker ${canPick ? 'in' : 'out'}`}
                style={{ left: `${x}%`, top: `${top}%`, '--gun': color } as CSSProperties}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => pickupLoot(loot)}
                aria-label={`${lootName(loot.item, loot.blaster, loot.amount)} crate, ${formatDistance(
                  loot.distanceM,
                )} away. ${canPick ? 'Tap to take.' : 'Too far to take.'}`}
              >
                <span className="marker-reticle drop-reticle loot-reticle">
                  <LootIcon />
                </span>
                <span className="marker-name">{title}</span>
                <span className="marker-dist">
                  {canPick ? `TAKE · ${formatDistance(loot.distanceM)}` : formatDistance(loot.distanceM)}
                </span>
              </button>
            );
          })}

        {showEmptyRoom && (
          <div className="empty-hint" onPointerDown={(event) => event.stopPropagation()}>
            <span className="eyebrow">NOBODY HERE YET</span>
            <strong>Room {session.room} is waiting</strong>
            <p>Send the link to a friend nearby. When they join, they show up here with their distance.</p>
            <button type="button" className="pill-btn" onClick={() => void invite()}>
              <ShareIcon />
              INVITE A FRIEND
            </button>
          </div>
        )}

        {me.alive && (
          <div key={hitPulse} className={`crosshair ${hitPulse > 0 ? 'pulse' : ''}`} aria-hidden="true">
            <CrosshairIcon />
          </div>
        )}

        {me.alive && scoped && scopeZoom > 0 && (
          <div className="scope-overlay" aria-hidden="true">
            <span className="scope-line h" />
            <span className="scope-line v" />
            <span className="scope-readout">SCOPE ×{scopeZoom}</span>
          </div>
        )}
      </div>

      <header className="hud-top">
        <div className="hud-inner">
          <div className="topbar">
            <div className="room-pill">
              <span className={`status-dot ${connectionDot}`} />
              <span className="room-label">{isMulti ? 'ROOM' : 'PRACTICE'}</span>
              {isMulti && <strong className="room-code">{session.room}</strong>}
              {isMulti && <span className="room-state">{connectionText}</span>}
            </div>
            <div className="top-actions">
              <button
                type="button"
                className="icon-btn icon-only"
                onClick={toggleSound}
                aria-label={muted ? 'Turn sound on' : 'Mute sound'}
                aria-pressed={muted}
              >
                {muted ? <SoundOffIcon /> : <SoundOnIcon />}
              </button>
              {canFullscreen && (
                <button
                  type="button"
                  className="icon-btn icon-only"
                  onClick={toggleFullscreen}
                  aria-label={fullscreen ? 'Leave full screen' : 'Go full screen'}
                >
                  {fullscreen ? <FullscreenExitIcon /> : <FullscreenIcon />}
                </button>
              )}
              {isMulti && (
                <button type="button" className="icon-btn" onClick={() => void invite()}>
                  <ShareIcon />
                  INVITE
                </button>
              )}
              <button
                type="button"
                className="icon-btn exit"
                onClick={() => {
                  void exitFullscreen();
                  onExit();
                }}
              >
                <ExitIcon />
                EXIT
              </button>
            </div>
          </div>

          <div className="statbar">
            <div className={`hp-wrap ${hpClass}`}>
              <div className="hp-label">
                <span>YOUR HP</span>
                <strong>{me.hp}</strong>
              </div>
              <div
                className="hp-track"
                role="progressbar"
                aria-label="Your health"
                aria-valuemin={0}
                aria-valuemax={HP_MAX}
                aria-valuenow={me.hp}
              >
                <span className="hp-fill" style={{ width: `${hpPercent(me.hp)}%` }} />
              </div>
            </div>

            <div className="score-chip">
              <StarIcon />
              <strong>{me.score}</strong>
              <span>SCORE</span>
            </div>

            <div className="score-chip cash-chip">
              <CashIcon />
              <strong>{cash}</strong>
              <span>CASH</span>
            </div>

            <div className="sensor-row">
              <span className={`sensor-chip ${gpsTone}`}>
                <PinIcon />
                {gpsLabel}
              </span>
              <span
                className={`sensor-chip ${
                  compass.status === 'ready' ? 'ok' : compass.status === 'waiting' ? 'dim' : 'warn'
                }`}
              >
                <CompassIcon />
                {compass.status === 'ready'
                  ? `HDG ${Math.round(compass.heading)}°`
                  : compass.status === 'unavailable'
                    ? 'DRAG TO LOOK'
                    : 'COMPASS…'}
              </span>
              {Math.abs(panOffset) > 1 && (
                <button type="button" className="sensor-chip sensor-btn" onClick={resetView}>
                  CENTER VIEW
                </button>
              )}
              <span className={`sensor-chip ${camTone}`}>{camLabel}</span>
            </div>
          </div>

          {netNotice && (
            <div className="net-banner" role="status">
              {netNotice}
            </div>
          )}
          {hudNote && <div className="camera-note">{hudNote}</div>}
        </div>
      </header>

      {feedback && (
        <div key={feedback.id} className={`aim-feedback ${feedback.tone}`} aria-live="polite">
          <span className="fb-title">{feedback.title}</span>
          {feedback.sub && <span className="fb-sub">{feedback.sub}</span>}
        </div>
      )}

      {toast && !sheet && (
        <div key={toast.id} className={`toast ${toast.tone}`} role="status">
          {toast.text}
        </div>
      )}

      {showViewHint && (
        <div className="view-hint" aria-hidden="true">
          No one in view — open NEARBY to turn
        </div>
      )}

      <footer className="controls">
        <div className="controls-inner">
          <button type="button" className="ctrl-side" onClick={() => setSheet('blaster')}>
            <span className="ctrl-kicker">BLASTER</span>
            <span className="ctrl-value" style={{ color: gun.color }}>
              {gun.name}
            </span>
          </button>

          <div className="fire-wrap">
            {scopeZoom > 0 && me.alive && (
              <button
                type="button"
                className={`scope-btn ${scoped ? 'on' : ''}`}
                onClick={toggleScope}
                aria-pressed={scoped}
                aria-label={scoped ? 'Turn scope off' : `Look through scope, zoom ${scopeZoom} times`}
              >
                <ScopeIcon />
                {scoped ? `×${scopeZoom}` : 'SCOPE'}
              </button>
            )}
            <button
              type="button"
              ref={fireBtnRef}
              className={`fire-btn ${cooling ? 'cooling' : ''}`}
              onClick={onFire}
              aria-label={`Fire ${gun.name}`}
              aria-disabled={cooling || !me.alive}
            >
              <ReticleIcon className="fire-icon" />
              <span className="fire-label">{cooling ? 'RELOAD' : 'FIRE'}</span>
            </button>
          </div>

          <button type="button" className="ctrl-side" onClick={() => setSheet('nearby')}>
            <span className="ctrl-kicker">NEARBY</span>
            <span className="ctrl-value">
              {targets.length} <small>{inReachCount} in reach</small>
            </span>
          </button>
        </div>
      </footer>

      {!me.alive && (
        <div className="respawn-overlay" role="alert">
          <div className="respawn-card">
            <span className="eyebrow danger">YOU ARE DOWN</span>
            <strong key={respawnIn} className="respawn-count">
              {respawnIn > 0 ? respawnIn : '…'}
            </strong>
            <p>
              {respawnIn > 0
                ? `Respawning in ${respawnIn} s. Stay where you are.`
                : 'Respawning in a moment. Stay where you are.'}
            </p>
          </div>
        </div>
      )}

      {sheet && (
        <div className="sheet-backdrop" onClick={() => setSheet(null)}>
          <section
            className="sheet"
            role="dialog"
            aria-modal="true"
            aria-label={sheet === 'blaster' ? 'Choose your blaster' : 'Nearby targets'}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="sheet-handle" aria-hidden="true" />

            {sheet === 'blaster' ? (
              <>
                <div className="sheet-head">
                  <div>
                    <span className="eyebrow">ARMORY</span>
                    <h2>Choose your blaster</h2>
                  </div>
                  <button type="button" className="sheet-close" onClick={() => setSheet(null)} aria-label="Close armory">
                    <CloseIcon />
                  </button>
                </div>

                <div className="inv-row">
                  <span className="inv-chip">
                    <CashIcon /> CASH ${cash}
                  </span>
                  <span className="inv-chip">
                    <AmmoIcon /> AMMO ×{ammo}
                  </span>
                  <span className={`inv-chip ${scopeZoom > 0 ? 'on' : ''}`}>
                    <ScopeIcon /> {scopeZoom > 0 ? `SCOPE ×${scopeZoom}` : 'NO SCOPE'}
                  </span>
                  <span className={`inv-chip ${bag ? 'on' : ''}`}>
                    <BagIcon /> {bag ? `BAG ${pickupRange} m` : 'NO BAG'}
                  </span>
                </div>

                <div className="blaster-list">
                  {BLASTERS.map((option) => {
                    const selected = option.id === blasterId;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        className={`blaster-card ${selected ? 'selected' : ''}`}
                        style={{ '--gun': option.color } as CSSProperties}
                        onClick={() => chooseBlaster(option.id)}
                        aria-pressed={selected}
                      >
                        <span className="blaster-select-dot" aria-hidden="true" />
                        <span className="blaster-main">
                          <strong>{option.name}</strong>
                          <span className="blaster-role">{option.role}</span>
                          <span className="blaster-desc">
                            {option.scope > 0 ? `Scope ×${option.scope} zoom. ` : ''}
                            {option.description}
                          </span>
                        </span>
                        <span className="blaster-stats">
                          <span>
                            <b>{option.damage}</b>DMG
                          </span>
                          <span>
                            <b>{formatDistance(option.rangeM)}</b>RANGE
                          </span>
                          <span>
                            <b>{formatReload(option.fireMs)}</b>RELOAD
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <div className="sheet-head">
                  <div>
                    <span className="eyebrow">{isMulti ? `ROOM ${session.room}` : 'PRACTICE'}</span>
                    <h2>
                      {isMulti ? 'Nearby players' : 'Practice targets'} · {targets.length}
                    </h2>
                  </div>
                  <button type="button" className="sheet-close" onClick={() => setSheet(null)} aria-label="Close nearby list">
                    <CloseIcon />
                  </button>
                </div>

                {isMulti && (
                  <div className="invite-card">
                    <strong>Bring friends into this room</strong>
                    <span>
                      They open your link on a phone, allow camera and location, then join. You need to be
                      within range of your blaster to score a hit.
                    </span>
                    <div className="invite-row">
                      <input
                        type="text"
                        readOnly
                        value={inviteUrl}
                        aria-label="Invite link"
                        onFocus={(event) => event.currentTarget.select()}
                      />
                      <button type="button" className="pill-btn" onClick={() => void copyInviteLink()}>
                        COPY LINK
                      </button>
                    </div>
                  </div>
                )}

                <div className="inv-row">
                  <span className="inv-chip">
                    <CashIcon /> CASH ${cash}
                  </span>
                  <span className="inv-chip">
                    <AmmoIcon /> AMMO ×{ammo}
                  </span>
                  <span className={`inv-chip ${scopeZoom > 0 ? 'on' : ''}`}>
                    <ScopeIcon /> {scopeZoom > 0 ? `SCOPE ×${scopeZoom}` : 'NO SCOPE'}
                  </span>
                  <span className={`inv-chip ${bag ? 'on' : ''}`}>
                    <BagIcon /> {bag ? `BAG ${pickupRange} m` : 'NO BAG'}
                  </span>
                </div>

                {lootViews.length > 0 && (
                  <div className="drop-section loot-section">
                    <span className="eyebrow">LOOT CRATES · {lootViews.length}</span>
                    <div className="nearby-list">
                      {lootViews.map((loot) => {
                        const color = lootColor(loot.item);
                        const rel = loot.bearing !== null ? angleDelta(viewHeading, loot.bearing) : 0;
                        const canPick = loot.distanceM !== null && loot.distanceM <= pickupRange;
                        return (
                          <div
                            key={loot.id}
                            className="nearby-row drop-row loot-row"
                            style={{ '--gun': color } as CSSProperties}
                          >
                            <div className="nearby-main">
                              <div className="nearby-title">
                                <strong className="drop-gun-name">
                                  {lootName(loot.item, loot.blaster, loot.amount)}
                                </strong>
                                <span className="nearby-gun">{lootLabel(loot.item)}</span>
                              </div>
                              <div className="nearby-meta">
                                <span className="dist">{formatDistance(loot.distanceM)}</span>
                                <span className={`nearby-status ${canPick ? 'in' : ''}`}>
                                  {loot.distanceM === null
                                    ? isMulti
                                      ? 'NO GPS FIX'
                                      : 'NO DATA'
                                    : canPick
                                      ? 'IN PICKUP REACH'
                                      : `GET WITHIN ${formatDistance(pickupRange)}`}
                                </span>
                              </div>
                            </div>
                            <div className="drop-actions">
                              <button
                                type="button"
                                className="look-btn"
                                disabled={loot.bearing === null}
                                onClick={() => {
                                  if (loot.bearing !== null) lookAt(loot.bearing);
                                }}
                              >
                                <span className="look-arrow" style={{ transform: `rotate(${rel}deg)` }}>
                                  <ArrowUpIcon />
                                </span>
                                LOOK
                              </button>
                              <button
                                type="button"
                                className="pickup-btn"
                                disabled={!me.alive}
                                onClick={() => pickupLoot(loot)}
                              >
                                TAKE
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {dropViews.length > 0 && (
                  <div className="drop-section">
                    <span className="eyebrow">DROPPED GUNS · {dropViews.length}</span>
                    <div className="nearby-list">
                      {dropViews.map((drop) => {
                        const dropGun = getBlaster(drop.blaster);
                        const rel = drop.bearing !== null ? angleDelta(viewHeading, drop.bearing) : 0;
                        const canPick = drop.distanceM !== null && drop.distanceM <= pickupRange;
                        return (
                          <div
                            key={drop.id}
                            className="nearby-row drop-row"
                            style={{ '--gun': dropGun.color } as CSSProperties}
                          >
                            <div className="nearby-main">
                              <div className="nearby-title">
                                <strong className="drop-gun-name">{dropGun.name}</strong>
                                <span className="nearby-gun">DROPPED</span>
                              </div>
                              <div className="nearby-meta">
                                <span className="dist">{formatDistance(drop.distanceM)}</span>
                                <span className={`nearby-status ${canPick ? 'in' : ''}`}>
                                  {drop.distanceM === null
                                    ? isMulti
                                      ? 'NO GPS FIX'
                                      : 'NO DATA'
                                                                          : canPick
                                      ? 'IN PICKUP REACH'
                                      : `GET WITHIN ${formatDistance(pickupRange)}`}
                                </span>
                              </div>
                            </div>
                            <div className="drop-actions">
                              <button
                                type="button"
                                className="look-btn"
                                disabled={drop.bearing === null}
                                onClick={() => {
                                  if (drop.bearing !== null) lookAt(drop.bearing);
                                }}
                              >
                                <span className="look-arrow" style={{ transform: `rotate(${rel}deg)` }}>
                                  <ArrowUpIcon />
                                </span>
                                LOOK
                              </button>
                              <button
                                type="button"
                                className="pickup-btn"
                                disabled={!me.alive}
                                onClick={() => pickupDrop(drop)}
                              >
                                PICK UP
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="nearby-list">
                  {nearbyTargets.length === 0 ? (
                    <p className="empty-list">
                      {isMulti
                        ? `No players in room ${session.room} yet. Send the invite link to a friend nearby.`
                        : 'This room is empty.'}
                    </p>
                  ) : (
                    nearbyTargets.map((target) => {
                      const targetGun = getBlaster(target.blaster);
                      const rel = target.bearing !== null ? angleDelta(viewHeading, target.bearing) : 0;
                      const inReach =
                        target.alive && target.distanceM !== null && target.distanceM <= rangeLimit;
                      let statusText = 'Out of range';
                      let statusClass = '';
                      if (!target.alive) {
                        statusText = 'DOWN · RESPAWNING';
                        statusClass = '';
                      } else if (target.distanceM === null) {
                        statusText = isMulti ? 'NO GPS FIX' : 'NO DATA';
                      } else if (inReach) {
                        statusText = 'IN REACH';
                        statusClass = 'in';
                      }

                      return (
                        <div key={target.id} className={`nearby-row ${target.alive ? '' : 'down'}`}>
                          <div className="nearby-main">
                            <div className="nearby-title">
                              <strong>{target.name}</strong>
                              <span className="nearby-gun" style={{ color: targetGun.color }}>
                                {targetGun.name}
                              </span>
                            </div>
                            <div className="nearby-meta">
                              <span className="dist">{formatDistance(target.distanceM)}</span>
                              <span className={`nearby-status ${statusClass}`}>{statusText}</span>
                            </div>
                            {target.alive && (
                              <div className="mini-hp" aria-hidden="true">
                                <span style={{ width: `${hpPercent(target.hp)}%` }} />
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            className="look-btn"
                            disabled={target.bearing === null || !target.alive}
                            onClick={() => {
                              if (target.bearing !== null) lookAt(target.bearing);
                            }}
                          >
                            <span className="look-arrow" style={{ transform: `rotate(${rel}deg)` }}>
                              <ArrowUpIcon />
                            </span>
                            LOOK
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
