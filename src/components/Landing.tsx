import { useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import {
  BLASTERS,
  formatDistance,
  formatReload,
  getBlaster,
  isBlasterId,
  isValidRoomCode,
  normalizeRoomCode,
} from '../shared/game.js';
import { requestCompassPermission } from '../hooks/useCompass';
import { enterFullscreen } from '../lib/fullscreen';
import { generateRoomCode, getTabId, readPreference, writePreference } from '../lib/session';
import { unlockAudio } from '../lib/sound';
import type { GameMode, Session } from '../types';
import { LockIcon, RefreshIcon, ReticleIcon } from './Icons';

interface LandingProps {
  onStart: (session: Session) => void;
}

function initialRoom(): string {
  const fromUrl = normalizeRoomCode(new URLSearchParams(window.location.search).get('room') ?? '');
  if (isValidRoomCode(fromUrl)) return fromUrl;
  const saved = normalizeRoomCode(readPreference('bulletround.room'));
  return isValidRoomCode(saved) ? saved : generateRoomCode();
}

function initialBlaster(): string {
  const saved = readPreference('bulletround.blaster');
  return isBlasterId(saved) ? saved : 'pistol';
}

export function Landing({ onStart }: LandingProps) {
  const [name, setName] = useState(() => readPreference('bulletround.name'));
  const [room, setRoom] = useState(initialRoom);
  const [blasterId, setBlasterId] = useState(initialBlaster);
  const [error, setError] = useState('');

  const gun = getBlaster(blasterId);

  const start = async (mode: GameMode) => {
    setError('');
    // Ask for full screen and sound while this tap still counts as a user action.
    unlockAudio();
    void enterFullscreen();
    const cleanName =
      name
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 16) || 'Rookie';
    let code = '';

    if (mode === 'multi') {
      code = normalizeRoomCode(room);
      if (!isValidRoomCode(code)) {
        setError('Room code needs 2 to 8 letters or numbers.');
        return;
      }
    }

    await requestCompassPermission();
    writePreference('bulletround.name', cleanName);
    writePreference('bulletround.blaster', blasterId);
    if (mode === 'multi') writePreference('bulletround.room', code);

    onStart({
      mode,
      room: mode === 'multi' ? code : 'SOLO',
      name: cleanName,
      blaster: blasterId,
      id: getTabId(),
    });
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void start('multi');
  };

  const regenerateRoom = () => {
    setRoom(generateRoomCode());
    setError('');
  };

  return (
    <main className="landing">
      <div className="landing-bg" aria-hidden="true">
        <span className="landing-grid" />
        <span className="orb orb-a" />
        <span className="orb orb-b" />
      </div>

      <div className="landing-inner">
        <header className="hero">
          <div className="brand-row">
            <span className="brand-mark">
              <ReticleIcon />
            </span>
            <span className="brand-name">BULLETROUND</span>
            <span className="brand-tag">CAMERA LASER TAG</span>
          </div>

          <h1>
            Your phone is the <span>arena.</span>
          </h1>
          <p className="hero-copy">
            Point your camera at the people around you. Friends in your room show up in your view with
            their distance. Pick a blaster and tag them before they tag you.
          </p>

          <div className="hero-steps">
            <div className="hero-step">
              <span>01</span>
              <div>
                <strong>See the real world</strong>
                <p>Your rear camera shows what is in front of you. The game draws your room over it.</p>
              </div>
            </div>
            <div className="hero-step">
              <span>02</span>
              <div>
                <strong>Find friends by distance</strong>
                <p>GPS and your compass place each player in view. Distances show in meters or kilometers.</p>
              </div>
            </div>
            <div className="hero-step">
              <span>03</span>
              <div>
                <strong>Tap to tag</strong>
                <p>Every hit lowers the other player&apos;s HP on their own phone. First to zero scores a point.</p>
              </div>
            </div>
          </div>
        </header>

        <form className="setup-card" onSubmit={onSubmit} aria-labelledby="setup-title">
          <div className="card-head">
            <span className="eyebrow">MATCH SETUP</span>
            <h2 id="setup-title">Choose your loadout</h2>
          </div>

          <label className="field" htmlFor="callsign">
            <span className="field-label">
              CALLSIGN <span>shown to your room</span>
            </span>
            <input
              id="callsign"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Rookie"
              maxLength={16}
              autoComplete="off"
              autoCapitalize="words"
              spellCheck={false}
              enterKeyHint="next"
            />
          </label>

          <div className="field">
            <label className="field-label" htmlFor="room-code">
              ROOM CODE <span>friends join with this code</span>
            </label>
            <div className="room-row">
              <input
                id="room-code"
                type="text"
                value={room}
                onChange={(event) => {
                  setRoom(normalizeRoomCode(event.target.value));
                  setError('');
                }}
                onFocus={(event) => event.currentTarget.select()}
                placeholder="ABCD"
                maxLength={8}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                enterKeyHint="go"
              />
              <button type="button" className="refresh-btn" onClick={regenerateRoom} aria-label="Make a new room code">
                <RefreshIcon />
              </button>
            </div>
          </div>

          <div className="field">
            <span className="field-label" id="blaster-label">
              BLASTER <span>tap to pick · change it anytime in the game</span>
            </span>
            <div className="blaster-grid" role="radiogroup" aria-labelledby="blaster-label">
              {BLASTERS.map((option) => {
                const selected = option.id === blasterId;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`blaster-option ${selected ? 'selected' : ''}`}
                    style={{ '--gun': option.color } as CSSProperties}
                    onClick={() => setBlasterId(option.id)}
                  >
                    <span className="blaster-opt-top">
                      <span className="blaster-dot" aria-hidden="true" />
                      <strong>{option.name}</strong>
                    </span>
                    <span className="blaster-role">{option.role}</span>
                    <span className="blaster-mini">
                      <span>
                        <b>{option.damage}</b> DMG
                      </span>
                      <span>
                        <b>{formatDistance(option.rangeM)}</b> RANGE
                      </span>
                      <span>
                        <b>{formatReload(option.fireMs)}</b> RELOAD
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          <div className="start-buttons">
            <button type="submit" className="btn primary">
              <span>START ROOM MATCH</span>
              <small>Join room {normalizeRoomCode(room) || '—'}</small>
            </button>
            <button type="button" className="btn ghost" onClick={() => void start('solo')}>
              <span>PRACTICE SOLO</span>
              <small>5 simulated targets</small>
            </button>
          </div>

          <p className="privacy-note">
            <LockIcon />
            <span>
              No account. No install. Your location is shared only with players in your room while you
              play, and it is never saved to a database. Best on a phone with {gun.short} ready.
            </span>
          </p>
        </form>
      </div>

      <footer className="landing-foot">
        Camera and location need HTTPS or localhost. Room updates use a live link on this site.
      </footer>
    </main>
  );
}
