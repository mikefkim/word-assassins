// The rules, with no networking. A game is plain JSON so it can be stored as is.
import { WORDS } from './words.js';
import { shuffle, secret } from './random.js';

export const MIN = 3, MAX = 60;
export class Refused extends Error {}
const no = msg => { throw new Refused(msg); };

export const newGame = () => ({
  phase: 'lobby',  // lobby, play, over
  round: 0, nextId: 1, host: null, hostGone: null,
  players: [],     // {id, name, token, shared, move}; `token` ties a player to their own phone, `shared` lets them use any shared
                   // computer, and with neither the seat is open for someone to claim. `move` is a one-time pass to another device
  asg: {},         // player id -> {t: target id, w: kill word}
  ver: {}, seen: {}, // assignment version, and the version that the player has accepted
  hist: [],        // {k: assassin, v: victim, w: word, at, drop}
  used: [], start: null,
});

const find = (g, id) => g.players.find(p => p.id === id) ?? no('That player is not in this room.');
export const alive = g => g.players.filter(p => !g.hist.some(h => h.v === p.id));
const isAlive = (g, id) => alive(g).some(p => p.id === id);

export function join(g, raw, seat) {
  if (seat) {
    const p = find(g, seat);
    if (!isOpen(p)) no('Someone is already in that seat.');
    return reseat(g, p);
  }
  if (g.phase !== 'lobby') no('This game has already started. Ask the host to let you in next round.');
  if (g.players.length >= MAX) no(`This room is full (${MAX} players).`);
  const name = String(raw ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 24).trim();
  if (!name) no('Enter your name.');
  if (g.players.some(p => p.name.toLowerCase() === name.toLowerCase())) no(`${name} is taken. Add an initial to tell you apart.`);
  const p = { id: g.nextId++, name, token: secret() };
  g.players.push(p);
  g.host ??= p.id;
  return p;
}

// A new secret for a seat. Its assignment can be opened again, and everyone sees it as unopened.
function reseat(g, p) { p.token = secret(); p.move = null; p.shared = false; delete g.seen[p.id]; return p; }
export const isOpen = p => !p.token && !p.shared;
export function share(p) { p.token = p.move = null; p.shared = true; }
export function movePass(g, id) { return find(g, id).move ??= secret(); }
export function claimMove(g, pass) {
  return reseat(g, g.players.find(p => p.move && p.move === pass) ?? no('That link has already been used. Ask for a new one.'));
}

export function leave(g, id) {
  if (g.phase !== 'lobby') no('You can only leave between games.');
  find(g, id);
  g.players = g.players.filter(p => p.id !== id);
  if (g.host === id) { g.host = g.players[0]?.id ?? null; g.hostGone = null; }
}

export function freeSeat(g, id) { const p = find(g, id); p.token = p.move = null; p.shared = false; }

export function deal(g, now) {
  if (g.phase === 'play') no('A game is already running.');
  if (g.players.length < MIN) no(`You need at least ${MIN} players.`);
  const names = g.players.map(p => p.name.toLowerCase());
  const ok = WORDS.filter(w => !names.includes(w));
  let pool = ok.filter(w => !g.used.includes(w));
  if (pool.length < g.players.length) { g.used = []; pool = ok; }
  const words = shuffle(pool).slice(0, g.players.length);
  const ring = shuffle(g.players.map(p => p.id));
  g.asg = {}; g.ver = {}; g.seen = {}; g.hist = [];
  ring.forEach((id, i) => {
    g.asg[id] = { t: ring[(i + 1) % ring.length], w: words[i] };
    g.ver[id] = 1;
  });
  g.used.push(...words);
  g.phase = 'play'; g.start = now; g.round++;
}

// The victim leaves the ring and their assassin takes over the assignment. `drop` means they quit, so it is nobody's kill.
export function eliminate(g, victim, drop, now) {
  if (g.phase !== 'play') no('There is no game running.');
  find(g, victim);
  if (!isAlive(g, victim)) no('That player is already out.');
  const k = alive(g).find(p => g.asg[p.id].t === victim).id;
  g.hist.push({ k, v: victim, w: g.asg[k].w, at: now, drop: !!drop });
  g.asg[k] = { ...g.asg[victim] };
  g.ver[k]++;
  if (g.asg[k].t === k) g.phase = 'over';
}

export function undo(g) {
  const h = g.hist.pop() ?? no('There is nothing to undo.');
  g.asg[h.k] = { t: h.v, w: h.w };
  g.ver[h.k]++;
  g.phase = 'play';
}

export function toLobby(g) {
  g.phase = 'lobby'; g.asg = {}; g.ver = {}; g.seen = {}; g.hist = []; g.start = null;
}

export const isFresh = (g, id) => canLook(g, id) && (g.seen[id] ?? 0) < g.ver[id];
export const canLook = (g, id) => g.phase === 'play' && isAlive(g, id);

// Everything one device may know; `ids` are the players who can use it. Assignments are never in here: they go out only on request.
export function viewFor(g, ids) {
  const live = new Set(alive(g).map(p => p.id));
  return {
    phase: g.phase, round: g.round, start: g.start, host: g.host,
    mine: ids.map(id => ({ id, alive: live.has(id), ver: g.ver[id] ?? 0, fresh: isFresh(g, id) })),
    players: g.players.map(p => ({ id: p.id, name: p.name, alive: live.has(p.id), looked: !!g.seen[p.id], open: isOpen(p), shared: !!p.shared })),
    log: g.hist.map(h => ({ k: h.k, v: h.v, at: h.at, drop: h.drop, w: h.drop ? null : h.w })),
  };
}
