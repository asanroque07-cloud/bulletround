export type GameMode = 'solo' | 'multi';

export interface Session {
  mode: GameMode;
  room: string;
  name: string;
  blaster: string;
  id: string;
}

export interface GeoPosition {
  lat: number;
  lng: number;
  accuracy: number;
}

export interface PlayerState {
  id: string;
  name: string;
  blaster: string;
  lat: number | null;
  lng: number | null;
  hp: number;
  alive: boolean;
  score: number;
}

export interface Drop {
  id: string;
  blaster: string;
  lat: number;
  lng: number;
  expiresAt: number;
}

export type LootItem = 'gun' | 'cash' | 'bullets' | 'scope' | 'bag';

export interface Loot {
  id: string;
  item: LootItem;
  blaster?: string;
  amount?: number;
  lat: number;
  lng: number;
  expiresAt: number;
}

export type TargetKind = 'player' | 'bot';

export interface Target {
  id: string;
  name: string;
  kind: TargetKind;
  blaster: string;
  hp: number;
  alive: boolean;
  score: number;
  distanceM: number | null;
  bearing: number | null;
  respawnAt: number | null;
}

export type ServerMessage =
  | {
      type: 'welcome';
      room: string;
      you: PlayerState;
      players: PlayerState[];
      drops: Drop[];
      loot: Loot[];
    }
  | { type: 'player-joined'; player: PlayerState }
  | { type: 'player-left'; id: string }
  | { type: 'player-moved'; id: string; lat: number; lng: number }
  | { type: 'player-updated'; player: PlayerState; reason: 'loadout' | 'respawn' }
  | {
      type: 'shot';
      shotId: string;
      shooterId: string;
      shooterName: string;
      shooterBlaster: string;
      targetId: string;
      targetName: string;
      damage: number;
      targetHp: number;
      targetAlive: boolean;
      respawnAt: number | null;
      score: number;
      distanceM: number;
      at: number;
    }
  | {
      type: 'shot-miss';
      shotId: string;
      targetId: string;
      reason: string;
      distanceM?: number;
      rangeM?: number;
    }
  | { type: 'drop-created'; drop: Drop }
  | { type: 'drop-picked'; dropId: string; player: PlayerState }
  | { type: 'drop-removed'; dropId: string; reason: string }
  | { type: 'pickup-miss'; dropId?: string; lootId?: string; reason: string; distanceM?: number; rangeM?: number }
  | { type: 'loot-created'; loot: Loot }
  | { type: 'loot-removed'; lootId: string; reason: string }
  | {
      type: 'loot-picked';
      lootId: string;
      player: PlayerState;
      item: LootItem;
      blaster?: string;
      amount?: number;
    }
  | { type: 'error'; code: string; message: string };

export type ConnectionState = 'connecting' | 'online' | 'reconnecting';
