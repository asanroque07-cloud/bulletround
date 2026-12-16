import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  BAG_PICKUP_RANGE_M,
  BLASTERS,
  CASH_VALUES,
  DROP_TTL_MS,
  GPS_TOLERANCE_M,
  HP_MAX,
  LOOT_INITIAL,
  LOOT_ITEM_IDS,
  LOOT_MAX,
  LOOT_SPAWN_MAX_M,
  LOOT_SPAWN_MIN_M,
  LOOT_TTL_MS,
  PICKUP_RANGE_M,
  RESPAWN_MS,
  getBlaster,
  haversineMeters,
  isBlasterId,
  isValidLatLng,
  isValidRoomCode,
  normalizeRoomCode,
  offsetLatLng,
  sanitizeName,
} from './src/shared/game.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, 'dist');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DEV = process.argv.includes('--dev') || process.env.NODE_ENV === 'development';
const MAX_MESSAGE_BYTES = 16 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Live rooms. Everything here is in memory only:
 * rooms: Map<roomCode, Map<playerId, Player>>
 */
const rooms = new Map();
/** Dropped guns per room: roomCode -> Map<dropId, Drop>. Also memory only. */
const roomDrops = new Map();
const MAX_DROPS_PER_ROOM = 12;
/** Loot crates per room: roomCode -> Map<lootId, Loot>. Also memory only. */
const roomLoot = new Map();

function publicLoot(loot) {
  const out = {
    id: loot.id,
    item: loot.item,
    lat: loot.lat,
    lng: loot.lng,
    expiresAt: loot.expiresAt,
  };
  if (loot.blaster) out.blaster = loot.blaster;
  if (loot.amount) out.amount = loot.amount;
  return out;
}

function publicDrop(drop) {
  return {
    id: drop.id,
    blaster: drop.blaster,
    lat: drop.lat,
    lng: drop.lng,
    expiresAt: drop.expiresAt,
  };
}

function publicPlayer(p) {
  return {
    id: p.id,
    name: p.name,
    blaster: p.blaster,
    lat: p.lat,
    lng: p.lng,
    hp: p.hp,
    alive: p.alive,
    score: p.score,
  };
}

function send(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(roomCode, payload, excludeId = null) {
  const room = rooms.get(roomCode);
  if (!room) return;
  const raw = JSON.stringify(payload);
  for (const player of room.values()) {
    if (player.id === excludeId) continue;
    if (player.ws.readyState === WebSocket.OPEN) player.ws.send(raw);
  }
}

function sanitizePlayerId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(value) ? value : null;
}

function getPlayer(ws) {
  if (!ws.roomCode || !ws.playerId) return null;
  const room = rooms.get(ws.roomCode);
  if (!room) return null;
  const player = room.get(ws.playerId);
  if (!player || player.ws !== ws) return null;
  return player;
}

function getRoomDrops(roomCode) {
  let drops = roomDrops.get(roomCode);
  if (!drops) {
    drops = new Map();
    roomDrops.set(roomCode, drops);
  }
  return drops;
}

function clearRoomDrops(roomCode) {
  const drops = roomDrops.get(roomCode);
  if (!drops) return;
  for (const drop of drops.values()) clearTimeout(drop.timer);
  drops.clear();
  roomDrops.delete(roomCode);
}

function removeDrop(roomCode, dropId, reason) {
  const drops = roomDrops.get(roomCode);
  const drop = drops?.get(dropId);
  if (!drop) return null;
  clearTimeout(drop.timer);
  drops.delete(dropId);
  if (drops.size === 0) roomDrops.delete(roomCode);
  broadcast(roomCode, { type: 'drop-removed', dropId, reason });
  return drop;
}

function createDrop(roomCode, blaster, lat, lng) {
  const drops = getRoomDrops(roomCode);
  const now = Date.now();
  // Keep the field clean: remove the oldest drop when the room is full.
  while (drops.size >= MAX_DROPS_PER_ROOM) {
    let oldest = null;
    for (const drop of drops.values()) {
      if (!oldest || drop.expiresAt < oldest.expiresAt) oldest = drop;
    }
    if (!oldest) break;
    clearTimeout(oldest.timer);
    drops.delete(oldest.id);
    broadcast(roomCode, { type: 'drop-removed', dropId: oldest.id, reason: 'expired' });
  }
  const drop = {
    id: `d-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    blaster,
    lat,
    lng,
    expiresAt: now + DROP_TTL_MS,
    timer: null,
  };
  drop.timer = setTimeout(() => removeDrop(roomCode, drop.id, 'expired'), DROP_TTL_MS);
  drops.set(drop.id, drop);
  broadcast(roomCode, { type: 'drop-created', drop: publicDrop(drop) });
  return drop;
}

function clearRoomLoot(roomCode) {
  const lootMap = roomLoot.get(roomCode);
  if (!lootMap) return;
  for (const loot of lootMap.values()) clearTimeout(loot.timer);
  lootMap.clear();
  roomLoot.delete(roomCode);
}

function removeLoot(roomCode, lootId, reason) {
  const lootMap = roomLoot.get(roomCode);
  const loot = lootMap?.get(lootId);
  if (!loot) return null;
  clearTimeout(loot.timer);
  lootMap.delete(lootId);
  if (lootMap.size === 0) roomLoot.delete(roomCode);
  broadcast(roomCode, { type: 'loot-removed', lootId, reason });
  return loot;
}

function makeLoot(roomCode, origin) {
  const lootMap = roomLoot.get(roomCode) ?? new Map();
  if (lootMap.size >= LOOT_MAX) return null;
  const now = Date.now();
  const item = LOOT_ITEM_IDS[Math.floor(Math.random() * LOOT_ITEM_IDS.length)];
  const spot = offsetLatLng(
    origin,
    Math.random() * 360,
    LOOT_SPAWN_MIN_M + Math.random() * (LOOT_SPAWN_MAX_M - LOOT_SPAWN_MIN_M),
  );
  const loot = {
    id: `l-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    item,
    lat: spot.lat,
    lng: spot.lng,
    expiresAt: now + LOOT_TTL_MS,
    timer: null,
  };
  if (item === 'gun') loot.blaster = BLASTERS[Math.floor(Math.random() * BLASTERS.length)].id;
  if (item === 'cash') loot.amount = CASH_VALUES[Math.floor(Math.random() * CASH_VALUES.length)];
  loot.timer = setTimeout(() => removeLoot(roomCode, loot.id, 'expired'), LOOT_TTL_MS);
  lootMap.set(loot.id, loot);
  roomLoot.set(roomCode, lootMap);
  broadcast(roomCode, { type: 'loot-created', loot: publicLoot(loot) });
  return loot;
}

/** Spawn loot crates around players who have a GPS fix, until the room has `target` crates. */
function fillRoomLoot(roomCode, target) {
  const room = rooms.get(roomCode);
  if (!room) return;
  const positioned = [...room.values()].filter((p) => isValidLatLng(p.lat, p.lng));
  if (positioned.length === 0) return;
  let count = roomLoot.get(roomCode)?.size ?? 0;
  while (count < target) {
    const origin = positioned[Math.floor(Math.random() * positioned.length)];
    if (!makeLoot(roomCode, { lat: origin.lat, lng: origin.lng })) break;
    count += 1;
  }
}

function leaveRoom(ws) {
  if (ws.replaced) return;
  const player = getPlayer(ws);
  if (!player) return;
  const roomCode = ws.roomCode;
  const room = rooms.get(roomCode);
  if (player.respawnTimer) clearTimeout(player.respawnTimer);
  room.delete(player.id);
  ws.roomCode = null;
  ws.playerId = null;
  broadcast(roomCode, { type: 'player-left', id: player.id });
  if (room.size === 0) {
    rooms.delete(roomCode);
    clearRoomDrops(roomCode);
    clearRoomLoot(roomCode);
  }
}

function handleJoin(ws, msg) {
  if (ws.roomCode) {
    send(ws, { type: 'error', code: 'already_joined', message: 'You are already in a room.' });
    return;
  }

  const playerInput = msg.player && typeof msg.player === 'object' ? msg.player : {};
  const roomCode = normalizeRoomCode(msg.room);
  const id = sanitizePlayerId(playerInput.id);

  if (!isValidRoomCode(roomCode)) {
    send(ws, { type: 'error', code: 'bad_room', message: 'Room code must be 2 to 8 letters or numbers.' });
    return;
  }
  if (!id) {
    send(ws, { type: 'error', code: 'bad_id', message: 'Could not start your player. Reload the page.' });
    return;
  }

  let room = rooms.get(roomCode);
  if (!room) {
    room = new Map();
    rooms.set(roomCode, room);
  }

  const old = room.get(id);
  if (old) {
    old.ws.replaced = true;
    if (old.respawnTimer) clearTimeout(old.respawnTimer);
    room.delete(id);
    try {
      old.ws.close(4000, 'Replaced by a newer connection');
    } catch {
      /* already closing */
    }
  }

  const hasPosition = isValidLatLng(playerInput.lat, playerInput.lng);
  const player = {
    id,
    name: sanitizeName(playerInput.name),
    blaster: isBlasterId(playerInput.blaster) ? playerInput.blaster : 'pistol',
    lat: hasPosition ? playerInput.lat : null,
    lng: hasPosition ? playerInput.lng : null,
    hp: HP_MAX,
    alive: true,
    score: 0,
    bag: false,
    ws,
    lastShotAt: 0,
    respawnTimer: null,
    joinedAt: Date.now(),
  };

  room.set(id, player);
  ws.roomCode = roomCode;
  ws.playerId = id;

  send(ws, {
    type: 'welcome',
    room: roomCode,
    you: publicPlayer(player),
    players: [...room.values()].filter((p) => p.id !== id).map(publicPlayer),
    drops: [...(roomDrops.get(roomCode)?.values() ?? [])]
      .filter((drop) => drop.expiresAt > Date.now())
      .map(publicDrop),
    loot: [...(roomLoot.get(roomCode)?.values() ?? [])]
      .filter((loot) => loot.expiresAt > Date.now())
      .map(publicLoot),
  });
  broadcast(roomCode, { type: 'player-joined', player: publicPlayer(player) }, id);
  fillRoomLoot(roomCode, LOOT_INITIAL);
}

function handleMove(ws, msg) {
  const player = getPlayer(ws);
  if (!player) return;
  if (!isValidLatLng(msg.lat, msg.lng)) return;
  player.lat = msg.lat;
  player.lng = msg.lng;
  broadcast(ws.roomCode, { type: 'player-moved', id: player.id, lat: player.lat, lng: player.lng }, player.id);
  fillRoomLoot(ws.roomCode, LOOT_INITIAL);
}

function handleSwitch(ws, msg) {
  const player = getPlayer(ws);
  if (!player) return;
  if (!isBlasterId(msg.blaster)) return;
  player.blaster = msg.blaster;
  broadcast(ws.roomCode, { type: 'player-updated', player: publicPlayer(player), reason: 'loadout' });
}

function denyShot(ws, shotId, targetId, reason, extra = {}) {
  send(ws, { type: 'shot-miss', shotId, targetId, reason, ...extra });
}

function handleShoot(ws, msg) {
  const roomCode = ws.roomCode;
  const room = rooms.get(roomCode);
  const shooter = getPlayer(ws);
  if (!room || !shooter) return;

  const shotId = typeof msg.shotId === 'string' ? msg.shotId.slice(0, 64) : '';
  const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
  if (!shotId) return;

  if (!shooter.alive) return denyShot(ws, shotId, targetId, 'you_down');

  const blaster = getBlaster(shooter.blaster);
  const now = Date.now();
  if (now - shooter.lastShotAt < blaster.fireMs) {
    return denyShot(ws, shotId, targetId, 'cooldown');
  }
  if (!isValidLatLng(shooter.lat, shooter.lng)) {
    return denyShot(ws, shotId, targetId, 'no_location');
  }

  const target = room.get(targetId);
  if (!target) return denyShot(ws, shotId, targetId, 'no_target');
  if (!target.alive) return denyShot(ws, shotId, targetId, 'target_down');
  if (!isValidLatLng(target.lat, target.lng)) {
    return denyShot(ws, shotId, targetId, 'target_no_location');
  }

  const distanceM = haversineMeters(
    { lat: shooter.lat, lng: shooter.lng },
    { lat: target.lat, lng: target.lng },
  );
  if (distanceM > blaster.rangeM + GPS_TOLERANCE_M) {
    return denyShot(ws, shotId, targetId, 'out_of_range', { distanceM, rangeM: blaster.rangeM });
  }

  shooter.lastShotAt = now;
  target.hp = Math.max(0, target.hp - blaster.damage);
  const down = target.hp <= 0;
  let respawnAt = null;

  if (down) {
    target.alive = false;
    shooter.score += 1;
    // The downed player's blaster falls where they are.
    createDrop(roomCode, target.blaster, target.lat, target.lng);
    respawnAt = now + RESPAWN_MS;
    target.respawnTimer = setTimeout(() => {
      const liveRoom = rooms.get(roomCode);
      const liveTarget = liveRoom?.get(target.id);
      if (!liveRoom || !liveTarget || liveTarget !== target) return;
      liveTarget.respawnTimer = null;
      liveTarget.hp = HP_MAX;
      liveTarget.alive = true;
      broadcast(roomCode, { type: 'player-updated', player: publicPlayer(liveTarget), reason: 'respawn' });
    }, RESPAWN_MS);
  }

  broadcast(roomCode, {
    type: 'shot',
    shotId,
    shooterId: shooter.id,
    shooterName: shooter.name,
    shooterBlaster: blaster.id,
    targetId: target.id,
    targetName: target.name,
    damage: blaster.damage,
    targetHp: target.hp,
    targetAlive: target.alive,
    respawnAt,
    score: shooter.score,
    distanceM,
    at: now,
  });
}

function handlePickup(ws, msg) {
  const roomCode = ws.roomCode;
  const player = getPlayer(ws);
  if (!player) return;
  const dropId = typeof msg.dropId === 'string' ? msg.dropId.slice(0, 64) : '';
  if (!dropId) return;

  const deny = (reason, extra = {}) => {
    send(ws, { type: 'pickup-miss', dropId, reason, ...extra });
  };

  if (!player.alive) return deny('you_down');
  const drops = roomDrops.get(roomCode);
  const drop = drops?.get(dropId);
  if (!drop || drop.expiresAt <= Date.now()) return deny('no_drop');
  if (!isValidLatLng(player.lat, player.lng)) return deny('no_location');

  const distanceM = haversineMeters(
    { lat: player.lat, lng: player.lng },
    { lat: drop.lat, lng: drop.lng },
  );
  const rangeM = player.bag ? BAG_PICKUP_RANGE_M : PICKUP_RANGE_M;
  if (distanceM > rangeM) {
    return deny('too_far', { distanceM, rangeM });
  }

  clearTimeout(drop.timer);
  drops.delete(dropId);
  if (drops.size === 0) roomDrops.delete(roomCode);
  player.blaster = drop.blaster;
  broadcast(roomCode, { type: 'drop-picked', dropId, player: publicPlayer(player) });
}

function handlePickupLoot(ws, msg) {
  const roomCode = ws.roomCode;
  const player = getPlayer(ws);
  if (!player) return;
  const lootId = typeof msg.lootId === 'string' ? msg.lootId.slice(0, 64) : '';
  if (!lootId) return;

  const deny = (reason, extra = {}) => {
    send(ws, { type: 'pickup-miss', lootId, reason, ...extra });
  };

  if (!player.alive) return deny('you_down');
  const lootMap = roomLoot.get(roomCode);
  const loot = lootMap?.get(lootId);
  if (!loot || loot.expiresAt <= Date.now()) return deny('no_drop');
  if (!isValidLatLng(player.lat, player.lng)) return deny('no_location');

  const distanceM = haversineMeters(
    { lat: player.lat, lng: player.lng },
    { lat: loot.lat, lng: loot.lng },
  );
  const rangeM = player.bag ? BAG_PICKUP_RANGE_M : PICKUP_RANGE_M;
  if (distanceM > rangeM) {
    return deny('too_far', { distanceM, rangeM });
  }

  clearTimeout(loot.timer);
  lootMap.delete(lootId);
  if (lootMap.size === 0) roomLoot.delete(roomCode);

  if (loot.item === 'gun' && isBlasterId(loot.blaster)) player.blaster = loot.blaster;
  if (loot.item === 'bag') player.bag = true;
  broadcast(roomCode, {
    type: 'loot-picked',
    lootId,
    player: publicPlayer(player),
    item: loot.item,
    blaster: loot.blaster,
    amount: loot.amount,
  });
}

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.roomCode = null;
  ws.playerId = null;
  ws.replaced = false;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

    if (msg.type === 'join') {
      handleJoin(ws, msg);
    } else if (msg.type === 'move') {
      handleMove(ws, msg);
    } else if (msg.type === 'switch') {
      handleSwitch(ws, msg);
    } else if (msg.type === 'shoot') {
      handleShoot(ws, msg);
    } else if (msg.type === 'pickup') {
      handlePickup(ws, msg);
    } else if (msg.type === 'pickup-loot') {
      handlePickupLoot(ws, msg);
    }
  });

  ws.on('close', () => leaveRoom(ws));
  ws.on('error', () => leaveRoom(ws));
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      /* closing */
    }
  }
}, 30000);

const lootTicker = setInterval(() => {
  for (const [roomCode, room] of rooms) {
    const positioned = [...room.values()].filter((p) => isValidLatLng(p.lat, p.lng));
    if (positioned.length === 0) continue;
    const count = roomLoot.get(roomCode)?.size ?? 0;
    if (count < LOOT_MAX) fillRoomLoot(roomCode, count + 1);
  }
}, 8000);

wss.on('close', () => {
  clearInterval(heartbeat);
  clearInterval(lootTicker);
});

let vite = null;

async function sendStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let filePath = path.resolve(DIST_DIR, relative);
  if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let stat = null;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    stat = null;
  }

  if (!stat || !stat.isFile()) {
    if (pathname.startsWith('/assets/')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    filePath = path.join(DIST_DIR, 'index.html');
    try {
      stat = await fsp.stat(filePath);
    } catch {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('App is not built yet. Run "npm run build" first.');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const isAsset = filePath.startsWith(path.join(DIST_DIR, 'assets') + path.sep);
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath)
    .on('error', () => res.destroy())
    .pipe(res);
}

const httpServer = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('ok');
      return;
    }
    if (vite) {
      vite.middlewares(req, res, () => {
        sendStatic(req, res, url).catch(() => {
          if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Server error');
        });
      });
      return;
    }
    await sendStatic(req, res, url);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('Server error');
  }
});

httpServer.on('upgrade', (req, socket, head) => {
  let pathname = '';
  try {
    pathname = new URL(req.url || '/', 'http://localhost').pathname;
  } catch {
    socket.destroy();
    return;
  }
  if (pathname === '/ws') {
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    return;
  }
  // In dev mode Vite's HMR socket also uses this server. Leave other upgrades to it.
  if (!vite) socket.destroy();
});

if (DEV) {
  const { createServer } = await import('vite');
  vite = await createServer({
    server: {
      middlewareMode: true,
      hmr: { server: httpServer },
    },
    appType: 'spa',
  });
}

httpServer.listen(PORT, HOST, () => {
  console.log(`BulletRound ${DEV ? 'dev' : 'production'} server listening on http://${HOST}:${PORT}`);
});
