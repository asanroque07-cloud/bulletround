# BulletRound

Camera laser tag for phones. The app opens your rear camera, senses nearby players with GPS, and
draws everyone in your room over the camera view. Pick a blaster, tap a player to shoot, and the hit
shows on their phone in real time.

## Features

- **Camera view** - live rear camera feed, with a sensor-only fallback if the camera is blocked.
- **Full screen and slim HUD** - the game asks for full screen when play starts, and has a full
  screen button in the top bar. The bars stay small so the camera view is not blocked.
- **Real gun sounds and motion** - each blaster plays a real gunshot recording (CC BY 3.0, see
  `public/sounds/CREDITS.txt`), with a browser-made fallback if the file does not load. Hits,
  kills, hurt, pickups, and reloads use short sounds made in the browser. The view kicks on each
  shot, shakes when you are hit, and the crosshair, hit text, dropped guns, and respawn count have
  short animations. Tap the speaker button to mute.
- **Nearby players** - GPS gives each player's distance in meters or kilometers. The compass places
  them left or right in the camera view. You can also drag the scene to look around.
- **Five blasters with scopes** - Pulse Pistol, Rapid SMG, Pulse Rifle (scope x2), Scatter Shot, and
  Longshot (scope x4, up to 1.5 km). Tap **SCOPE** above the FIRE button to zoom the camera view and
  narrow the aim area. Tap it again to zoom out.
- **Realtime damage** - a built-in WebSocket server checks range and cooldown, lowers the target's
  HP, and sends the hit to both phones. At 0 HP the player is down and respawns after 3 seconds.
- **Dropped guns** - when a player or practice target is downed, their blaster drops on the field for
  60 seconds. Walk within 20 m and tap the drop in the camera view, or use **NEARBY** and tap
  **PICK UP**, to equip it.
- **Floating loot crates** - crates spawn 3 to 18 m from a player and float in the camera view.
  No distance or list shows where they are. Look around to find one, then tap it to take it. A crate
  holds a gun, cash, ammo, a scope, or a loot bag. Cash adds to your cash total, ammo reloads your
  blaster at once, a scope lets any gun zoom x2, and a loot bag raises pickup reach to 35 m. Crates
  expire after 90 seconds and new ones appear.
- **Loadout crate** - a small LOADOUT crate floats near you, about 4 to 8 feet away, in practice
  and in rooms. Tap it to open the armory and pick a blaster.
- **Shooter HUD** - enemies show as upright figures in the camera view: red when in reach, grey
  when out of reach. Each blaster has a magazine (the ammo pill shows rounds left). Tap **RELOAD**
  or **FIRE** when empty to load a new magazine. Hits flash an X on the crosshair, a kill feed sits
  at the top right, and a small radar at the top left shows enemies and your view cone.
- **Practice solo** - five simulated targets that walk around, so their distance and direction keep
  changing. One phone can play without GPS.

## Run it

You need Node.js 20.19 or newer.

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`. The server uses port `3000` by default; set `PORT` to change it.

For development with hot reload:

```bash
npm run dev
```

Do not run `npm start` before `npm run build`, because it serves the `dist` folder.

## Play with two phones

1. Put the server on a public **HTTPS** address. Phones let a web page use the camera and location
   only on HTTPS or `localhost`.
2. On phone A, pick a callsign and blaster, then tap **START ROOM MATCH** and allow camera and
   location. Tap **INVITE** and send the link to phone B.
3. Phone B opens the link, picks a blaster, then taps **START ROOM MATCH**.
4. Both players show up in each other's camera view when they are in front of the phone. Tap a
   marker to shoot, or tap **FIRE** to shoot the nearest target near the crosshair.
5. Use **NEARBY** to see every player's distance and status, and **LOOK** to turn toward one.

Each player needs GPS for distance and shooting. A compass (phone sensor) lets markers move as you
turn. If the compass is missing, drag the scene or use **LOOK**.

## Rules

- HP starts at 100. A downed player respawns after 3 seconds and gets 1 point for the shooter.
- A downed player drops their blaster where they fall. Any alive player within 20 m can pick it up
  (35 m with a loot bag). Dropped guns disappear after 60 seconds.
- Loot crates spawn 3 to 18 m around players who have a GPS fix. The same pickup reach rule
  applies. Crates do not show on the NEARBY list.
- Range has a 10 m tolerance for GPS error. Blasters and values are defined in
  `src/shared/game.js`.
- Room codes are 2 to 8 letters or numbers. Only players in the same room can see or shoot each other.

## Privacy

Locations stay in server memory while a player is in a room. They are not written to a database or
a file. Each player only receives locations for players in the same room. The camera video never
leaves the phone.

## Project layout

- `server.mjs` - HTTP server plus WebSocket relay and game rules.
- `src/shared/game.js` - shared blaster stats and distance/bearing math.
- `src/components/Landing.tsx` - callsign, room, and blaster setup.
- `src/components/GameScreen.tsx` - camera scene, HUD, shooting, sheets, and realtime link.
- `src/hooks/` - camera, GPS, and compass hooks.
- `src/styles.css` - all landing and game styles.
