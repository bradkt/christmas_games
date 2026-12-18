// Draws the arena, forts, elves, snowballs and scores on the canvas.
// Positions are blended between the last two server updates so movement looks smooth.

import {
  WORLD_W, WORLD_H, PLAYER_RADIUS, BALL_RADIUS, MAX_AMMO, FORT_HP, AVATARS,
  StateMsg, PlayerView,
} from '../shared/types';
import type { Point, Stick } from './input';

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private scale = 1; // device pixels per arena unit
  private offX = 0; // letterbox offset in device pixels
  private offY = 0;
  private dpr = 1;
  private specks: Point[] = []; // fixed snow texture dots

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    for (let i = 0; i < 160; i++) {
      this.specks.push({ x: Math.random() * WORLD_W, y: Math.random() * WORLD_H });
    }
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  // Fits the arena to the window, keeping its shape.
  resize(): void {
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.floor(window.innerWidth * this.dpr);
    this.canvas.height = Math.floor(window.innerHeight * this.dpr);
    this.scale = Math.min(this.canvas.width / WORLD_W, this.canvas.height / WORLD_H);
    this.offX = (this.canvas.width - WORLD_W * this.scale) / 2;
    this.offY = (this.canvas.height - WORLD_H * this.scale) / 2;
  }

  // Converts a screen position (CSS pixels) to arena units.
  toWorld(sx: number, sy: number): Point {
    return {
      x: (sx * this.dpr - this.offX) / this.scale,
      y: (sy * this.dpr - this.offY) / this.scale,
    };
  }

  // prev and curr are the last two server updates; t (0 to 1) is how far to blend between them.
  draw(prev: StateMsg | null, curr: StateMsg, t: number, myId: number, sticks: (Stick | null)[]): void {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#0b2545';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // Everything below is drawn in arena units.
    ctx.setTransform(this.scale, 0, 0, this.scale, this.offX, this.offY);
    this.drawGround();

    for (const f of curr.forts) {
      const shade = 0.55 + 0.45 * (f.hp / FORT_HP); // darker as it gets damaged
      ctx.fillStyle = `rgb(${Math.round(200 * shade)}, ${Math.round(225 * shade)}, ${Math.round(245 * shade)})`;
      roundRect(ctx, f.x, f.y, f.w, f.h, 8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(80, 120, 160, 0.6)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    const prevPlayers = new Map((prev?.players ?? []).map((p) => [p.id, p]));
    const players = curr.players.map((p) => blendPlayer(prevPlayers.get(p.id), p, t));
    // Draw lower elves last so they appear in front.
    players.sort((a, b) => a.y - b.y);
    for (const p of players) this.drawElf(p, p.id === myId);

    const prevBalls = new Map((prev?.balls ?? []).map((b) => [b.id, b]));
    for (const b of curr.balls) {
      const pb = prevBalls.get(b.id);
      const x = pb ? lerp(pb.x, b.x, t) : b.x;
      const y = pb ? lerp(pb.y, b.y, t) : b.y;
      ctx.fillStyle = 'rgba(0, 30, 60, 0.2)';
      ctx.beginPath();
      ctx.ellipse(x, y + 8, BALL_RADIUS, BALL_RADIUS * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y, BALL_RADIUS, 0, Math.PI * 2);
      ctx.fill();
    }

    this.drawHud(curr, myId);

    // Screen-space extras: my snowball count and the thumb sticks.
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const me = curr.players.find((p) => p.id === myId);
    if (me && curr.phase === 'playing') this.drawAmmoBar(me.ammo);
    for (const stick of sticks) {
      if (!stick) continue;
      ctx.strokeStyle = 'rgba(11, 37, 69, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(stick.start.x, stick.start.y, 50, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(11, 37, 69, 0.35)';
      ctx.beginPath();
      ctx.arc(stick.now.x, stick.now.y, 22, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Large snowball counter at the bottom centre, sized in screen pixels so it stays readable on phones.
  private drawAmmoBar(ammo: number): void {
    const ctx = this.ctx;
    const size = 14;
    const gap = 12;
    const total = MAX_AMMO * size * 2 + (MAX_AMMO - 1) * gap;
    const x0 = window.innerWidth / 2 - total / 2 + size;
    const y = window.innerHeight - size - 14;
    ctx.fillStyle = 'rgba(11, 37, 69, 0.45)';
    roundRect(ctx, x0 - size - 10, y - size - 8, total + 20, size * 2 + 16, size + 8);
    ctx.fill();
    for (let i = 0; i < MAX_AMMO; i++) {
      ctx.fillStyle = i < ammo ? '#ffffff' : 'rgba(255, 255, 255, 0.2)';
      ctx.beginPath();
      ctx.arc(x0 + i * (size * 2 + gap), y, size, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawGround(): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#eef6fc';
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);
    ctx.fillStyle = 'rgba(150, 190, 220, 0.35)';
    for (const s of this.specks) ctx.fillRect(s.x, s.y, 3, 3);
    ctx.strokeStyle = '#9fc3e0';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, WORLD_W - 6, WORLD_H - 6);
  }

  private drawElf(p: PlayerView, isMe: boolean): void {
    const ctx = this.ctx;
    const av = AVATARS[p.avatar] ?? AVATARS[0];
    const r = PLAYER_RADIUS;

    // Shadow, and a ring under my own elf so I can find it.
    ctx.fillStyle = 'rgba(0, 30, 60, 0.2)';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + r * 0.9, r, r * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
    if (isMe) {
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + r * 0.9, r + 4, r * 0.5, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Aim line.
      ctx.strokeStyle = 'rgba(11, 37, 69, 0.35)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(p.x + p.aimX * (r + 6), p.y + p.aimY * (r + 6));
      ctx.lineTo(p.x + p.aimX * (r + 60), p.y + p.aimY * (r + 60));
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Body and face.
    ctx.fillStyle = av.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffdcb5';
    ctx.beginPath();
    ctx.arc(p.x, p.y - 2, r * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0b2545';
    ctx.beginPath();
    ctx.arc(p.x - 4, p.y - 4, 2, 0, Math.PI * 2);
    ctx.arc(p.x + 4, p.y - 4, 2, 0, Math.PI * 2);
    ctx.fill();

    // Pointy hat with a white bobble.
    ctx.fillStyle = av.color;
    ctx.beginPath();
    ctx.moveTo(p.x - r * 0.7, p.y - r * 0.6);
    ctx.lineTo(p.x + r * 0.7, p.y - r * 0.6);
    ctx.lineTo(p.x + r * 0.9, p.y - r * 1.7);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(p.x + r * 0.9, p.y - r * 1.7, 4, 0, Math.PI * 2);
    ctx.fill();

    // Icy bubble while frozen.
    if (p.frozen) {
      ctx.fillStyle = 'rgba(160, 220, 255, 0.55)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y - 4, r + 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Name above, snowballs left below.
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0b2545';
    ctx.fillText(av.name, p.x, p.y - r * 2.1);
    for (let i = 0; i < MAX_AMMO; i++) {
      ctx.fillStyle = i < p.ammo ? '#ffffff' : 'rgba(11, 37, 69, 0.2)';
      ctx.strokeStyle = '#0b2545';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x + (i - 1) * 15, p.y + r + 14, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  private drawHud(state: StateMsg, myId: number): void {
    const ctx = this.ctx;
    if (state.phase === 'playing') {
      const secs = Math.ceil(state.timeLeft);
      ctx.font = 'bold 28px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = secs <= 10 ? '#e63946' : '#0b2545';
      ctx.fillText(`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`, WORLD_W / 2, 38);
    }

    // Scoreboard, top left.
    const sorted = [...state.players].sort((a, b) => b.score - a.score);
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.textAlign = 'left';
    sorted.forEach((p, i) => {
      const av = AVATARS[p.avatar] ?? AVATARS[0];
      const y = 28 + i * 22;
      ctx.fillStyle = av.color;
      ctx.beginPath();
      ctx.arc(22, y - 5, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0b2545';
      ctx.fillText(`${av.name}${p.id === myId ? ' (you)' : ''}  ${p.score}`, 36, y);
    });
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function blendPlayer(prev: PlayerView | undefined, curr: PlayerView, t: number): PlayerView {
  if (!prev) return curr;
  return { ...curr, x: lerp(prev.x, curr.x, t), y: lerp(prev.y, curr.y, t) };
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
