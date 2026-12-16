// Web server: serves the game page, handles WebSocket connections and room codes.
// Rooms live in memory only, so restarting the server ends every game.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { Game } from './game';
import { AVATARS, MAX_PLAYERS, TICK_RATE, ClientMsg, ServerMsg } from '../shared/types';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = process.cwd();

// The only files the server will hand out.
const FILES: Record<string, { file: string; type: string }> = {
  '/': { file: 'client/index.html', type: 'text/html; charset=utf-8' },
  '/main.js': { file: 'dist/main.js', type: 'text/javascript; charset=utf-8' },
};

interface Room {
  code: string;
  game: Game;
  sockets: Map<number, WebSocket>;
  timer: NodeJS.Timeout;
}

const rooms = new Map<string, Room>();
let nextPlayerId = 1;

// Letters that are hard to confuse when read aloud or on a small screen (no I or O).
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function makeCode(): string {
  let code = '';
  do {
    code = Array.from({ length: 4 }, () => CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function send(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

// Creates a room and starts its game loop, which also sends the state to everyone in it.
function createRoom(): Room {
  const code = makeCode();
  const game = new Game();
  const sockets = new Map<number, WebSocket>();
  const timer = setInterval(() => {
    game.tick(1 / TICK_RATE);
    const data = JSON.stringify(game.view());
    for (const ws of sockets.values()) {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    }
  }, 1000 / TICK_RATE);
  const room = { code, game, sockets, timer };
  rooms.set(code, room);
  return room;
}

// Gives the wanted elf if free, otherwise the next free one.
function freeAvatar(game: Game, wanted: number): number {
  const taken = game.takenAvatars();
  const start = Number.isInteger(wanted) && wanted >= 0 && wanted < AVATARS.length ? wanted : 0;
  for (let i = 0; i < AVATARS.length; i++) {
    const a = (start + i) % AVATARS.length;
    if (!taken.has(a)) return a;
  }
  return start;
}

// Parses a browser message and drops anything malformed.
function parse(raw: string): ClientMsg | null {
  try {
    const msg = JSON.parse(raw);
    if (!msg || typeof msg.type !== 'string') return null;
    if (msg.type === 'input') {
      for (const k of ['moveX', 'moveY', 'aimX', 'aimY', 'throwSeq']) {
        if (typeof msg[k] !== 'number' || !Number.isFinite(msg[k])) return null;
      }
    }
    return msg as ClientMsg;
  } catch {
    return null;
  }
}

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  const entry = FILES[url];
  if (!entry) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  fs.readFile(path.join(ROOT, entry.file), (err, data) => {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Server error');
      return;
    }
    res.writeHead(200, { 'Content-Type': entry.type, 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// maxPayload keeps any one message tiny, since the game only needs small inputs.
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });

wss.on('connection', (ws) => {
  let room: Room | null = null;
  let playerId = 0;
  let alive = true;
  ws.on('pong', () => { alive = true; });

  // Checks every 30 seconds that the browser is still there, and drops it if not.
  const heartbeat = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, 30000);

  function enter(target: Room, avatar: number): void {
    if (target.game.players.size >= MAX_PLAYERS) {
      send(ws, { type: 'error', message: 'That room is full.' });
      return;
    }
    room = target;
    playerId = nextPlayerId++;
    room.game.addPlayer(playerId, freeAvatar(room.game, avatar));
    room.sockets.set(playerId, ws);
    send(ws, { type: 'joined', code: room.code, playerId });
  }

  ws.on('message', (raw) => {
    const msg = parse(raw.toString());
    if (!msg) return;

    if (!room) {
      if (msg.type === 'create') {
        enter(createRoom(), msg.avatar);
      } else if (msg.type === 'join') {
        const code = String(msg.code || '').trim().toUpperCase();
        const target = rooms.get(code);
        if (target) enter(target, msg.avatar);
        else send(ws, { type: 'error', message: 'No room with that code.' });
      }
      return;
    }

    if (msg.type === 'input') {
      room.game.setInput(playerId, msg);
    } else if (msg.type === 'start') {
      room.game.start();
    } else if (msg.type === 'pickAvatar') {
      const a = msg.avatar;
      const taken = room.game.takenAvatars();
      if (Number.isInteger(a) && a >= 0 && a < AVATARS.length && !taken.has(a)) {
        room.game.setAvatar(playerId, a);
      }
    }
  });

  ws.on('close', () => {
    clearInterval(heartbeat);
    if (!room) return;
    room.game.removePlayer(playerId);
    room.sockets.delete(playerId);
    // Close the room when the last player leaves.
    if (room.sockets.size === 0) {
      clearInterval(room.timer);
      rooms.delete(room.code);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Snowball game running on http://localhost:${PORT}`);
});
