/**
 * Shared rules used by the browser game and the realtime server.
 * Plain ESM JavaScript so Node can import it directly.
 */

/**
 * @typedef {Object} Blaster
 * @property {string} id
 * @property {string} name
 * @property {string} short
 * @property {string} role
 * @property {number} damage
 * @property {number} rangeM
 * @property {number} fireMs
 * @property {number} mag Rounds in one magazine.
 * @property {number} reloadMs Time to load a fresh magazine.
 * @property {number} scope Zoom factor. 0 means the blaster has no scope.
 * @property {string} color
 * @property {string} description
 */

export const HP_MAX = 100;
export const RESPAWN_MS = 3000;
export const GPS_TOLERANCE_M = 10;
export const FOV_DEG = 68;
export const PICKUP_RANGE_M = 20;
export const BAG_PICKUP_RANGE_M = 35;
export const DROP_TTL_MS = 60000;
export const LOOT_TTL_MS = 90000;
export const LOOT_MAX = 8;
export const LOOT_INITIAL = 4;
/** Loot crates spawn this far from a player, inside pickup reach. */
export const LOOT_SPAWN_MIN_M = 3;
export const LOOT_SPAWN_MAX_M = 18;
/** The loadout crate floats near the player, at least 3 feet (1 m) away. */
export const LOADOUT_MIN_M = 1.2;
export const LOADOUT_MAX_M = 2.4;

/** Loot item types found in loot crates on the field. */
export const LOOT_ITEM_IDS = Object.freeze(['gun', 'cash', 'bullets', 'scope', 'bag']);

/** @type {Record<string, { label: string, color: string }>} */
export const LOOT_META = Object.freeze({
  gun: { label: 'GUN', color: '#ffb347' },
  cash: { label: 'CASH', color: '#ffd24a' },
  bullets: { label: 'AMMO', color: '#48e5ff' },
  scope: { label: 'SCOPE', color: '#d9a7ff' },
  bag: { label: 'BAG', color: '#ff9f43' },
});

/** Cash amounts a loot crate can hold. */
export const CASH_VALUES = Object.freeze([50, 100, 150, 250]);

/**
 * @param {unknown} item
 * @returns {boolean}
 */
export function isLootItem(item) {
  return typeof item === 'string' && LOOT_ITEM_IDS.includes(item);
}

/** @type {readonly Blaster[]} */
export const BLASTERS = Object.freeze([
  {
    id: 'pistol',
    name: 'Pulse Pistol',
    short: 'PISTOL',
    role: 'BALANCED STARTER',
    damage: 20,
    rangeM: 40,
    fireMs: 550,
    mag: 12,
    reloadMs: 900,
    scope: 0,
    color: '#c8ff3d',
    description: 'Steady shots for close and mid range. A good first pick.',
  },
  {
    id: 'smg',
    name: 'Rapid SMG',
    short: 'SMG',
    role: 'RAPID FIRE',
    damage: 9,
    rangeM: 30,
    fireMs: 140,
    mag: 30,
    reloadMs: 1200,
    scope: 0,
    color: '#48e5ff',
    description: 'Small hits, very fast fire. Hold your aim on the target.',
  },
  {
    id: 'rifle',
    name: 'Pulse Rifle',
    short: 'RIFLE',
    role: 'MID RANGE',
    damage: 30,
    rangeM: 150,
    fireMs: 850,
    mag: 20,
    reloadMs: 1300,
    scope: 2,
    color: '#ffb347',
    description: 'Strong hits. Reaches across a street or a field.',
  },
  {
    id: 'shotgun',
    name: 'Scatter Shot',
    short: 'SCATTER',
    role: 'CLOSE QUARTERS',
    damage: 48,
    rangeM: 20,
    fireMs: 1300,
    mag: 6,
    reloadMs: 1500,
    scope: 0,
    color: '#ff7d6b',
    description: 'Heavy damage. Works only when the target is close.',
  },
  {
    id: 'sniper',
    name: 'Longshot',
    short: 'LONGSHOT',
    role: 'EXTREME RANGE',
    damage: 65,
    rangeM: 1500,
    fireMs: 1800,
    mag: 5,
    reloadMs: 1800,
    scope: 4,
    color: '#d9a7ff',
    description: 'Huge damage up to 1.5 km. Slow to reload.',
  },
]);

/** @type {Record<string, Blaster>} */
const blasterIndex = {};
for (const blaster of BLASTERS) {
  blasterIndex[blaster.id] = blaster;
}

export const BLASTER_MAP = Object.freeze(blasterIndex);

/**
 * @param {unknown} id
 * @returns {boolean}
 */
export function isBlasterId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(BLASTER_MAP, id);
}

/**
 * @param {unknown} id
 * @returns {Blaster}
 */
export function getBlaster(id) {
  return isBlasterId(id) ? BLASTER_MAP[id] : BLASTER_MAP.pistol;
}

/**
 * @param {unknown} value
 * @returns {string}
 */
/**
 * Move a point by meters along a compass bearing.
 * @param {{ lat: number, lng: number }} origin
 * @param {number} bearingDeg
 * @param {number} meters
 * @returns {{ lat: number, lng: number }}
 */
export function offsetLatLng(origin, bearingDeg, meters) {
  const toRad = Math.PI / 180;
  const rad = bearingDeg * toRad;
  const dLat = (meters * Math.cos(rad)) / 111320;
  const latRad = origin.lat * toRad;
  const dLng = (meters * Math.sin(rad)) / (111320 * Math.max(0.05, Math.cos(latRad)));
  let lat = origin.lat + dLat;
  let lng = origin.lng + dLng;
  if (lat > 90) lat = 90;
  if (lat < -90) lat = -90;
  if (lng > 180) lng -= 360;
  if (lng < -180) lng += 360;
  return { lat, lng };
}

export function normalizeRoomCode(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidRoomCode(value) {
  return typeof value === 'string' && /^[A-Z0-9]{2,8}$/.test(value);
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function sanitizeName(value) {
  const cleaned = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return cleaned || 'Rookie';
}

/**
 * @param {unknown} lat
 * @param {unknown} lng
 * @returns {boolean}
 */
export function isValidLatLng(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

/**
 * Great-circle distance in meters.
 * @param {{ lat: number, lng: number }} a
 * @param {{ lat: number, lng: number }} b
 * @returns {number}
 */
export function haversineMeters(a, b) {
  const toRad = Math.PI / 180;
  const earthRadiusM = 6371000;
  const dLat = (b.lat - a.lat) * toRad;
  const dLng = (b.lng - a.lng) * toRad;
  const lat1 = a.lat * toRad;
  const lat2 = b.lat * toRad;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * earthRadiusM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Compass bearing from a to b, in degrees clockwise from north (0..360).
 * @param {{ lat: number, lng: number }} a
 * @param {{ lat: number, lng: number }} b
 * @returns {number}
 */
export function bearingDegrees(a, b) {
  const toRad = Math.PI / 180;
  const lat1 = a.lat * toRad;
  const lat2 = b.lat * toRad;
  const dLng = (b.lng - a.lng) * toRad;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return normalizeBearing((Math.atan2(y, x) * 180) / Math.PI);
}

/**
 * @param {number} deg
 * @returns {number}
 */
export function normalizeBearing(deg) {
  return ((deg % 360) + 360) % 360;
}

/**
 * Shortest signed turn from one bearing to another, in -180..180.
 * Positive means turn clockwise (right).
 * @param {number} fromDeg
 * @param {number} toDeg
 * @returns {number}
 */
export function angleDelta(fromDeg, toDeg) {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

/**
 * Meters below 1 km, kilometers at or above 1 km.
 * @param {number | null | undefined} meters
 * @returns {string}
 */
export function formatDistance(meters) {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return '—';
  const rounded = Math.round(meters);
  if (rounded < 1000) return `${rounded} m`;
  const km = meters / 1000;
  return `${km < 9.95 ? km.toFixed(1) : km.toFixed(0)} km`;
}

/**
 * @param {number} ms
 * @returns {string}
 */
export function formatReload(ms) {
  const seconds = ms / 1000;
  if (ms % 1000 === 0) return `${seconds}s`;
  if (ms % 100 === 0) return `${seconds.toFixed(1)}s`;
  return `${seconds.toFixed(2)}s`;
}
