// Runs one room's snowball fight: movement, throws, hits, forts, score and timer.
// The server is the only source of truth; browsers just send inputs and draw.

import {
  WORLD_W, WORLD_H, ROUND_SECONDS, COUNTDOWN_SECONDS,
  PLAYER_RADIUS, PLAYER_SPEED, MAX_AMMO, RELOAD_SECONDS, THROW_COOLDOWN,
  BALL_SPEED, BALL_RADIUS, BALL_LIFETIME, FREEZE_SECONDS, SHIELD_SECONDS, FORT_HP,
  Phase, StateMsg, ClientMsg,
} from '../shared/types';

interface Player {
  id: number;
  avatar: number;
  x: number;
  y: number;
  moveX: number;
  moveY: number;
  aimX: number;
  aimY: number;
  ammo: number;
  reload: number; // time spent standing still toward the next snowball
  cooldown: number; // time until the next throw is allowed
  frozen: number; // time left frozen after being hit
  shield: number; // time left where hits are ignored
  score: number;
  throwSeq: number; // latest throw counter from the browser
  usedThrowSeq: number; // last throw counter already handled
}

interface Ball {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

interface Fort {
  x: number;
  y: number;
  w: number;
  h: number;
  hp: number;
}

// Corner starting spots, one per player slot.
const SPAWNS = [
  { x: 80, y: 80 },
  { x: WORLD_W - 80, y: WORLD_H - 80 },
  { x: WORLD_W - 80, y: 80 },
  { x: 80, y: WORLD_H - 80 },
];

// Fort positions (top-left corner, width, height). Rebuilt each round.
const FORT_LAYOUT = [
  { x: 210, y: 110, w: 80, h: 36 },
  { x: 670, y: 394, w: 80, h: 36 },
  { x: 670, y: 110, w: 80, h: 36 },
  { x: 210, y: 394, w: 80, h: 36 },
  { x: 450, y: 210, w: 60, h: 120 },
];

// Clamp a value into a range.
function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

// True when a circle overlaps a rectangle.
function circleHitsRect(cx: number, cy: number, r: number, f: Fort): boolean {
  const nx = clamp(cx, f.x, f.x + f.w);
  const ny = clamp(cy, f.y, f.y + f.h);
  return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r;
}

export class Game {
  phase: Phase = 'lobby';
  timeLeft = 0;
  players = new Map<number, Player>();
  private balls: Ball[] = [];
  private forts: Fort[] = [];
  private nextBallId = 1;

  constructor() {
    this.buildForts();
  }

  // Adds a player at the next free corner.
  addPlayer(id: number, avatar: number): void {
    const spawn = SPAWNS[this.players.size % SPAWNS.length];
    this.players.set(id, {
      id, avatar, x: spawn.x, y: spawn.y,
      moveX: 0, moveY: 0, aimX: 1, aimY: 0,
      ammo: MAX_AMMO, reload: 0, cooldown: 0, frozen: 0, shield: 0, score: 0,
      throwSeq: 0, usedThrowSeq: 0,
    });
  }

  removePlayer(id: number): void {
    this.players.delete(id);
    this.balls = this.balls.filter((b) => b.ownerId !== id);
  }

  // Avatars already taken in this room.
  takenAvatars(): Set<number> {
    return new Set([...this.players.values()].map((p) => p.avatar));
  }

  setAvatar(id: number, avatar: number): void {
    const p = this.players.get(id);
    if (p) p.avatar = avatar;
  }

  // Stores the latest controls from a browser. Values are clamped so bad input can't break the game.
  setInput(id: number, msg: Extract<ClientMsg, { type: 'input' }>): void {
    const p = this.players.get(id);
    if (!p) return;
    p.moveX = clamp(msg.moveX, -1, 1);
    p.moveY = clamp(msg.moveY, -1, 1);
    const len = Math.hypot(msg.aimX, msg.aimY);
    if (len > 0.001) {
      p.aimX = msg.aimX / len;
      p.aimY = msg.aimY / len;
    }
    p.throwSeq = msg.throwSeq;
  }

  // Starts a new round from the lobby or after a round ends.
  start(): void {
    if (this.phase !== 'lobby' && this.phase !== 'ended') return;
    this.buildForts();
    this.balls = [];
    let i = 0;
    for (const p of this.players.values()) {
      const spawn = SPAWNS[i++ % SPAWNS.length];
      Object.assign(p, {
        x: spawn.x, y: spawn.y, ammo: MAX_AMMO, reload: 0, cooldown: 0,
        frozen: 0, shield: 0, score: 0, usedThrowSeq: p.throwSeq,
      });
    }
    this.phase = 'countdown';
    this.timeLeft = COUNTDOWN_SECONDS;
  }

  // Advances the game by dt seconds.
  tick(dt: number): void {
    if (this.phase === 'countdown') {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) {
        this.phase = 'playing';
        this.timeLeft = ROUND_SECONDS;
      }
      return;
    }
    if (this.phase !== 'playing') return;

    this.timeLeft -= dt;
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.phase = 'ended';
      this.balls = [];
      return;
    }

    for (const p of this.players.values()) this.updatePlayer(p, dt);
    this.updateBalls(dt);
  }

  private updatePlayer(p: Player, dt: number): void {
    p.cooldown = Math.max(0, p.cooldown - dt);
    p.shield = Math.max(0, p.shield - dt);

    const wantsThrow = p.throwSeq > p.usedThrowSeq;
    p.usedThrowSeq = p.throwSeq; // throws pressed while frozen are dropped, not saved up

    if (p.frozen > 0) {
      p.frozen -= dt;
      return;
    }

    // Move, or pack snowballs while standing still.
    const len = Math.hypot(p.moveX, p.moveY);
    if (len > 0.1) {
      const scale = PLAYER_SPEED * dt / Math.max(1, len);
      p.x = clamp(p.x + p.moveX * scale, PLAYER_RADIUS, WORLD_W - PLAYER_RADIUS);
      p.y = clamp(p.y + p.moveY * scale, PLAYER_RADIUS, WORLD_H - PLAYER_RADIUS);
      this.pushOutOfForts(p);
      p.reload = 0;
    } else if (p.ammo < MAX_AMMO) {
      p.reload += dt;
      if (p.reload >= RELOAD_SECONDS) {
        p.ammo++;
        p.reload = 0;
      }
    }

    if (wantsThrow && p.ammo > 0 && p.cooldown === 0) {
      const start = PLAYER_RADIUS + BALL_RADIUS + 2;
      this.balls.push({
        id: this.nextBallId++, ownerId: p.id,
        x: p.x + p.aimX * start, y: p.y + p.aimY * start,
        vx: p.aimX * BALL_SPEED, vy: p.aimY * BALL_SPEED,
        life: BALL_LIFETIME,
      });
      p.ammo--;
      p.cooldown = THROW_COOLDOWN;
    }
  }

  // Keeps a player from walking through a fort by nudging them to its nearest edge.
  private pushOutOfForts(p: Player): void {
    for (const f of this.forts) {
      if (!circleHitsRect(p.x, p.y, PLAYER_RADIUS, f)) continue;
      const nx = clamp(p.x, f.x, f.x + f.w);
      const ny = clamp(p.y, f.y, f.y + f.h);
      const dx = p.x - nx;
      const dy = p.y - ny;
      const dist = Math.hypot(dx, dy);
      if (dist > 0) {
        p.x = nx + (dx / dist) * PLAYER_RADIUS;
        p.y = ny + (dy / dist) * PLAYER_RADIUS;
      } else {
        // Centre is inside the fort: push out the shortest way.
        const left = p.x - f.x, right = f.x + f.w - p.x;
        const top = p.y - f.y, bottom = f.y + f.h - p.y;
        const min = Math.min(left, right, top, bottom);
        if (min === left) p.x = f.x - PLAYER_RADIUS;
        else if (min === right) p.x = f.x + f.w + PLAYER_RADIUS;
        else if (min === top) p.y = f.y - PLAYER_RADIUS;
        else p.y = f.y + f.h + PLAYER_RADIUS;
      }
    }
  }

  private updateBalls(dt: number): void {
    const kept: Ball[] = [];
    for (const b of this.balls) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0 || b.x < 0 || b.y < 0 || b.x > WORLD_W || b.y > WORLD_H) continue;

      // Forts soak up snowballs and break after enough hits.
      const fort = this.forts.find((f) => circleHitsRect(b.x, b.y, BALL_RADIUS, f));
      if (fort) {
        fort.hp--;
        continue;
      }

      // A hit scores for the thrower and freezes the target.
      let hit = false;
      for (const p of this.players.values()) {
        if (p.id === b.ownerId || p.shield > 0) continue;
        if (Math.hypot(p.x - b.x, p.y - b.y) < PLAYER_RADIUS + BALL_RADIUS) {
          p.frozen = FREEZE_SECONDS;
          p.shield = SHIELD_SECONDS;
          const thrower = this.players.get(b.ownerId);
          if (thrower) thrower.score++;
          hit = true;
          break;
        }
      }
      if (!hit) kept.push(b);
    }
    this.balls = kept;
    this.forts = this.forts.filter((f) => f.hp > 0);
  }

  private buildForts(): void {
    this.forts = FORT_LAYOUT.map((f) => ({ ...f, hp: FORT_HP }));
  }

  // Snapshot sent to every browser in the room. Numbers are rounded to keep messages small.
  view(): StateMsg {
    const r = (n: number) => Math.round(n * 10) / 10;
    return {
      type: 'state',
      phase: this.phase,
      timeLeft: r(this.timeLeft),
      players: [...this.players.values()].map((p) => ({
        id: p.id, avatar: p.avatar, x: r(p.x), y: r(p.y),
        aimX: Math.round(p.aimX * 100) / 100, aimY: Math.round(p.aimY * 100) / 100,
        ammo: p.ammo, frozen: p.frozen > 0, score: p.score,
      })),
      balls: this.balls.map((b) => ({ id: b.id, x: r(b.x), y: r(b.y) })),
      forts: this.forts.map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h, hp: f.hp })),
    };
  }
}
