// Browser entry point: connects to the server, switches screens and runs the draw loop.

import { AVATARS, TICK_RATE, ClientMsg, ServerMsg, StateMsg } from '../shared/types';
import { Renderer } from './render';
import { Input } from './input';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let ws: WebSocket | null = null;
let myId = -1;
let chosenAvatar = 0;
let lastLobbyKey = ''; // lobby is only redrawn when it changes, so buttons stay clickable

// The last two server updates and when the newest arrived, used to smooth movement.
let prevState: StateMsg | null = null;
let currState: StateMsg | null = null;
let currTime = 0;
const TICK_MS = 1000 / TICK_RATE;

const canvas = $<HTMLCanvasElement>('canvas');
const renderer = new Renderer(canvas);
const input = new Input(
  canvas,
  (sx, sy) => renderer.toWorld(sx, sy),
  () => currState?.players.find((p) => p.id === myId) ?? null,
);

function showScreen(id: 'home' | 'lobby' | 'game'): void {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === id);
}

function send(msg: ClientMsg): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

// Opens the connection (if needed) and then sends the first message.
function connectAndSend(first: ClientMsg): void {
  $('homeError').textContent = '';
  if (ws && ws.readyState === WebSocket.OPEN) {
    send(first);
    return;
  }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => send(first);
  ws.onmessage = (e) => onMessage(JSON.parse(e.data) as ServerMsg);
  ws.onclose = () => {
    const wasPlaying = myId !== -1;
    ws = null;
    myId = -1;
    prevState = currState = null;
    showScreen('home');
    if (wasPlaying) $('homeError').textContent = 'Disconnected. Join again with the room code.';
  };
  ws.onerror = () => {
    $('homeError').textContent = 'Could not reach the server.';
  };
}

function onMessage(msg: ServerMsg): void {
  if (msg.type === 'error') {
    $('homeError').textContent = msg.message;
    return;
  }
  if (msg.type === 'joined') {
    myId = msg.playerId;
    $('lobbyCode').textContent = msg.code;
    history.replaceState(null, '', `?room=${msg.code}`); // lets people share the page link
    return;
  }
  prevState = currState;
  currState = msg;
  currTime = performance.now();
  updateScreens(msg);
}

// Picks the right screen and fills in lobby and end-of-round details.
function updateScreens(state: StateMsg): void {
  if (state.phase === 'lobby') {
    showScreen('lobby');
    const key = state.players.map((p) => `${p.id}:${p.avatar}`).join(',');
    if (key === lastLobbyKey) return;
    lastLobbyKey = key;
    const list = $('lobbyPlayers');
    list.innerHTML = '';
    for (const p of state.players) {
      const av = AVATARS[p.avatar];
      const li = document.createElement('li');
      li.innerHTML = `<span class="dot" style="background:${av.color}"></span>${av.name}${p.id === myId ? ' (you)' : ''}`;
      list.appendChild(li);
    }
    const me = state.players.find((p) => p.id === myId);
    const taken = new Set(state.players.filter((p) => p.id !== myId).map((p) => p.avatar));
    renderAvatarPicker($('lobbyAvatars'), me?.avatar ?? -1, taken, (a) => send({ type: 'pickAvatar', avatar: a }));
    return;
  }

  lastLobbyKey = '';
  showScreen('game');
  const overlay = $('overlay');
  const bigText = $('bigText');
  const results = $('results');
  const rematch = $('rematchBtn');

  if (state.phase === 'countdown') {
    overlay.classList.add('show');
    bigText.textContent = String(Math.max(1, Math.ceil(state.timeLeft)));
    results.innerHTML = '';
    rematch.style.display = 'none';
  } else if (state.phase === 'ended') {
    overlay.classList.add('show');
    const sorted = [...state.players].sort((a, b) => b.score - a.score);
    const top = sorted[0]?.score ?? 0;
    const winners = sorted.filter((p) => p.score === top).map((p) => AVATARS[p.avatar].name);
    bigText.textContent = winners.length > 1 ? "It's a tie!" : `${winners[0] ?? 'Nobody'} wins!`;
    results.innerHTML = sorted.map((p) => `${AVATARS[p.avatar].name}: ${p.score}`).join('<br>');
    rematch.style.display = '';
  } else {
    overlay.classList.remove('show');
  }
}

// Draws the grid of elf buttons. Elves picked by someone else can't be chosen.
function renderAvatarPicker(el: HTMLElement, selected: number, taken: Set<number>, onPick: (a: number) => void): void {
  el.innerHTML = '';
  AVATARS.forEach((av, i) => {
    const b = document.createElement('button');
    b.className = 'avatar' + (i === selected ? ' selected' : '') + (taken.has(i) ? ' taken' : '');
    b.disabled = taken.has(i);
    b.innerHTML = `<span class="dot" style="background:${av.color}"></span>${av.name}`;
    b.onclick = () => onPick(i);
    el.appendChild(b);
  });
}

function renderHomePicker(): void {
  renderAvatarPicker($('homeAvatars'), chosenAvatar, new Set(), (a) => {
    chosenAvatar = a;
    renderHomePicker();
  });
}

// Home screen buttons.
$('createBtn').onclick = () => connectAndSend({ type: 'create', avatar: chosenAvatar });
$('joinBtn').onclick = () => {
  const code = $<HTMLInputElement>('codeInput').value.trim().toUpperCase();
  if (code.length !== 4) {
    $('homeError').textContent = 'Room codes are 4 letters.';
    return;
  }
  connectAndSend({ type: 'join', code, avatar: chosenAvatar });
};
$<HTMLInputElement>('codeInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('joinBtn').click();
});
$('startBtn').onclick = () => send({ type: 'start' });
$('rematchBtn').onclick = () => send({ type: 'start' });

// Fill the code box if the page was opened from a shared link like ?room=ABCD.
const linkCode = new URLSearchParams(location.search).get('room');
if (linkCode) $<HTMLInputElement>('codeInput').value = linkCode.toUpperCase().slice(0, 4);
renderHomePicker();

// Send controls to the server at the same rate it updates.
setInterval(() => {
  if (currState?.phase !== 'playing') return;
  input.update();
  send({ type: 'input', moveX: input.moveX, moveY: input.moveY, aimX: input.aimX, aimY: input.aimY, throwSeq: input.throwSeq });
}, TICK_MS);

// Draw loop.
function frame(): void {
  if (currState && currState.phase !== 'lobby') {
    input.update();
    const t = Math.min(1, (performance.now() - currTime) / TICK_MS);
    renderer.draw(prevState, currState, t, myId, [input.moveStick, input.aimStick]);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
