// Game settings and message formats used by both the server and the browser.

// Arena size in world units. The browser scales this to fit the screen.
export const WORLD_W = 960;
export const WORLD_H = 540;

export const TICK_RATE = 30; // server updates per second
export const ROUND_SECONDS = 90;
export const COUNTDOWN_SECONDS = 3;
export const MAX_PLAYERS = 4;

export const PLAYER_RADIUS = 18;
export const PLAYER_SPEED = 220; // units per second
export const MAX_AMMO = 3;
export const RELOAD_SECONDS = 0.5; // time to pack one snowball while standing still
export const THROW_COOLDOWN = 0.3;
export const BALL_SPEED = 520;
export const BALL_RADIUS = 6;
export const BALL_LIFETIME = 1.2; // seconds before a snowball falls apart
export const FREEZE_SECONDS = 1; // how long a hit player can't move or throw
export const SHIELD_SECONDS = 1.5; // a hit player can't be hit again for this long
export const FORT_HP = 4; // hits a fort takes before it breaks

// Preset elves. Each one can be picked by only one player per room.
export interface Avatar {
  name: string;
  color: string;
}

export const AVATARS: Avatar[] = [
  { name: 'Jingle', color: '#d62828' },
  { name: 'Tinsel', color: '#2a9d8f' },
  { name: 'Pepper', color: '#f77f00' },
  { name: 'Frost', color: '#4361ee' },
  { name: 'Plum', color: '#7b2cbf' },
  { name: 'Sprout', color: '#55a630' },
];

export type Phase = 'lobby' | 'countdown' | 'playing' | 'ended';

// Browser to server.
// throwSeq goes up by one per throw, so a quick tap is never lost between updates.
export type ClientMsg =
  | { type: 'create'; avatar: number }
  | { type: 'join'; code: string; avatar: number }
  | { type: 'pickAvatar'; avatar: number }
  | { type: 'start' }
  | { type: 'input'; moveX: number; moveY: number; aimX: number; aimY: number; throwSeq: number };

export interface PlayerView {
  id: number;
  avatar: number;
  x: number;
  y: number;
  aimX: number;
  aimY: number;
  ammo: number;
  frozen: boolean;
  score: number;
}

export interface BallView {
  id: number;
  x: number;
  y: number;
}

export interface FortView {
  x: number;
  y: number;
  w: number;
  h: number;
  hp: number;
}

export interface StateMsg {
  type: 'state';
  phase: Phase;
  timeLeft: number; // countdown seconds before a round, round seconds during play
  players: PlayerView[];
  balls: BallView[];
  forts: FortView[];
}

// Server to browser.
export type ServerMsg =
  | { type: 'joined'; code: string; playerId: number }
  | { type: 'error'; message: string }
  | StateMsg;
