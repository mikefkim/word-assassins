// Plays whole games over real sockets against `npm run dev`, and checks that no phone is ever sent someone else's secret.
import assert from 'node:assert/strict';
const base = process.argv[2] ?? 'http://localhost:8787';
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 200; i++) { const v = f(); if (v) return v; await wait(20); } throw new Error('Timed out: ' + what); };

class Phone {
  constructor(code, first) {
    this.raw = []; this.all = []; this.first = first;
    this.ws = new WebSocket(`${base.replace('http', 'ws')}/api/rooms/${code}`);
    this.ws.onopen = () => first && this.send(first);
    this.ws.onmessage = e => { this.raw.push(e.data); const m = JSON.parse(e.data); this.all.push(m); if (m.t === 'state') { this.s = m; m.me = m.mine[0]; } if (m.t === 'you') { this.token = m.token; this.seat = { id: m.id, token: m.token }; } if (m.t === 'unseated') this.s = null; };
    this.ws.onclose = e => { this.closed = e.code; };
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  async err(m) { const n = this.all.filter(x => x.t === 'error').length; this.send(m); await until(() => this.all.filter(x => x.t === 'error').length > n, 'refusal of ' + JSON.stringify(m)); return this.all.filter(x => x.t === 'error').at(-1).msg; }
  async look(as = this.s.me.id) { const n = this.all.filter(x => x.t === 'assignment').length; this.send({ t: 'look', as }); return until(() => this.all.filter(x => x.t === 'assignment')[n], 'assignment'); }
  now() { return { round: this.s.round, n: this.s.log.length }; }
}

const { code } = await (await fetch(base + '/api/rooms', { method: 'POST' })).json();
const names = ['Alice', 'Bob', 'Charlie', 'Dee', 'Eve <b>'], P = {};
for (const n of names) { P[n] = new Phone(code, { t: 'join', name: n }); await until(() => P[n].s, n + ' joins'); }
const all = Object.values(P), host = P.Alice;
await until(() => all.every(p => p.s.players.length === 5), 'everyone sees 5');

const dup = new Phone(code, { t: 'join', name: 'alice' });
await until(() => dup.all.some(m => m.t === 'error'), 'duplicate name refused');
assert.match(await P.Bob.err({ t: 'start', round: 0 }), /Only the host/);
host.send({ t: 'start', round: 0 }); host.send({ t: 'start', round: 0 });
await until(() => all.every(p => p.s.phase === 'play'), 'dealt');
assert.equal(host.s.round, 1, 'a double tap deals once');

// One ring, distinct words
const A = {};
for (const n of names) A[n] = await P[n].look();
const ring = ['Alice']; while (ring.length < 5) ring.push(A[ring.at(-1)].target);
assert.equal(new Set(ring).size, 5); assert.equal(A[ring[4]].target, 'Alice');
assert.equal(new Set(names.map(n => A[n].word)).size, 5);
// Secrecy: a word appears only on its owner's phone, and nobody gets another player's token
const leaks = () => { for (const p of all) for (const n of names) { if (P[n] !== p) { assert(!p.raw.some(r => r.includes(P[n].token)), 'token leak'); if (!host.s.log.some(h => h.w === A[n].word) && !p.inherits?.includes(n)) assert(!p.raw.some(r => r.includes(A[n].word)), `${n}'s word leaked`); } } };
leaks();
P.Bob.send({ t: 'accept', as: P.Bob.s.me.id, ver: 1 }); await until(() => !P.Bob.s.me.fresh && host.s.players.find(p => p.name === 'Bob').looked, 'accept');

// ring[1] is caught by ring[0], who inherits
const k = P[ring[0]], v = P[ring[1]], stale = v.now();
v.send({ t: 'caught', as: v.s.me.id, ...stale }); v.send({ t: 'caught', as: v.s.me.id, ...stale });
await until(() => all.every(p => p.s.log.length === 1), 'one kill');
assert(k.s.me.fresh); k.inherits = [ring[1]];
const got = await k.look();
assert.deepEqual([got.target, got.word], [A[ring[1]].target, A[ring[1]].word]);
assert.match(await v.err({ t: 'look', as: v.s.me.id }), /no assignment/); leaks();

// Undo restores both; then replay it
host.send({ t: 'undo', ...host.now() }); await until(() => all.every(p => p.s.log.length === 0), 'undo');
const back = await k.look(); assert.deepEqual([back.target, back.word], [A[ring[0]].target, A[ring[0]].word]);
const vid = v.s.me.id;
host.send({ t: 'out', id: vid, drop: false, ...host.now() }); await until(() => all.every(p => p.s.log.length === 1), 'host marks out');

// Someone quits: no word shown, no kill, target passed on
const q = P[ring[2]];
host.send({ t: 'out', id: q.s.me.id, drop: true, ...host.now() }); await until(() => all.every(p => p.s.log.length === 2), 'drop');
assert.equal(host.s.log[1].w, null); k.inherits.push(ring[2]);
assert.equal((await k.look()).word, A[ring[2]].word);

// Lost phone: the seat frees, a new phone claims it, the old token is dead. Strangers cannot join mid-game.
const lost = P[ring[3]], lostName = ring[3] === 'Alice' ? ring[4] : ring[3], old = P[lostName].seat;
const late = new Phone(code, { t: 'join', name: 'Zed' }); await until(() => late.all.some(m => m.t === 'error' && /already started/.test(m.msg)), 'late join refused');
host.send({ t: 'free', id: P[lostName].s.me.id }); const open = await until(() => late.all.findLast(m => m.t === 'door')?.open[0], 'seat opens');
const fresh = new Phone(code, { t: 'join', seat: open.id }); await until(() => fresh.s, 'seat claimed');
assert.equal((await fresh.look()).word, A[lostName].word);
const ghost = new Phone(code, { t: 'resume', seats: [old] }); await until(() => ghost.all.some(m => m.t === 'unseated'), 'old token refused');
P[lostName] = fresh; all[names.indexOf(lostName)] = fresh;
// Same seat on a second phone
const twin = new Phone(code, { t: 'resume', seats: [host.seat] }); await until(() => twin.s?.me.id === host.s.me.id, 'resume');

// Finish
for (const i of [3, 4]) { const p = P[ring[i]]; p.send({ t: 'caught', as: p.s.me.id, ...p.now() }); await until(() => all.every(p => p.s.log.length === i), 'kill ' + i); }
assert.equal(host.s.phase, 'over'); assert.equal(host.s.players.filter(p => p.alive).length, 1);

// Again, with fresh words; then the lobby, leaving, and host handover
host.send({ t: 'start', round: 1 }); await until(() => all.every(p => p.s.round === 2 && p.s.phase === 'play'), 'round 2');
const second = await Promise.all(all.map(p => p.look())); assert(second.every(a => !Object.values(A).some(b => b.word === a.word)), 'words not repeated');
assert.match(await P.Bob.err({ t: 'claimHost' }), /still here/);
host.send({ t: 'lobby' }); await until(() => all.every(p => p.s.phase === 'lobby'), 'lobby');
host.send({ t: 'leave', as: host.s.me.id }); await until(() => P.Bob.s.players.length === 4 && P.Bob.s.host === P.Bob.s.me.id, 'host passes on');

// Two shared computers and one phone in the same room. Nobody is tied to a computer.
const room = (await (await fetch(base + '/api/rooms', { method: 'POST' })).json()).code;
const pc1 = new Phone(room, { t: 'join', name: 'Ann' }); await until(() => pc1.s, 'Ann joins');
assert.equal(pc1.s.table, false);
for (const n of ['Ben', 'Cat']) pc1.send({ t: 'join', name: n });
await until(() => pc1.s?.table && pc1.s.mine.length === 3, 'a second player makes it a shared computer');
const pc2 = new Phone(room, { t: 'table' }), gus = new Phone(room, { t: 'join', name: 'Gus' });
await until(() => pc2.s && gus.s, 'devices open');
for (const n of ['Dan', 'Fay']) pc2.send({ t: 'join', name: n });
const devs = [pc1, pc2, gus];
await until(() => devs.every(d => d.s?.players.length === 6) && pc1.s.mine.length === 5 && pc2.s.mine.length === 5, 'both computers list all five');
pc2.send({ t: 'start', round: 0 }); await until(() => devs.every(d => d.s.phase === 'play'), 'dealt from the other computer');
const idOf = n => pc1.s.players.find(p => p.name === n).id, B = {};
const g = await gus.look();
// Ann signed up on computer 1 and opens her envelope on computer 2: it shuts on both, and only that screen got the word
for (const [n, pc, other] of [['Ann', pc2, pc1], ['Ben', pc1, pc2], ['Cat', pc2, pc1], ['Dan', pc1, pc2], ['Fay', pc1, pc2]]) {
  const id = idOf(n), a = B[n] = await pc.look(id);
  await until(() => devs.every(d => d.s.players.find(p => p.id === id).looked), 'locks everywhere');
  assert.match(await other.err({ t: 'look', as: id }), /already been opened/);
  assert.match(await pc.err({ t: 'look', as: id }), /already been opened/);
  assert(!other.raw.concat(gus.raw).some(r => r.includes(a.word)), 'word reached another device');
}
assert(!pc1.raw.concat(pc2.raw).some(r => r.includes(g.word)), 'phone word stays on the phone');
assert.match(await pc1.err({ t: 'look', as: idOf('Gus') }), /isn’t on this device/);
assert.match(await gus.err({ t: 'caught', as: idOf('Ann'), round: 1 }), /isn’t on this device/);
assert.equal((await gus.look()).word, g.word, 'a phone can look again');
// A kill recorded on one computer opens the killer's envelope on both
const killer = ['Ann', 'Ben', 'Cat', 'Dan', 'Fay'].find(n => B[n].target !== 'Gus'), t = B[killer].target;
pc1.send({ t: 'caught', as: idOf(t), round: 1 });
await until(() => [pc1, pc2].every(d => d.s.mine.find(p => p.id === idOf(killer)).fresh), 'inherits on every computer');
assert.equal((await pc2.look(idOf(killer))).word, B[t].word);
// Moving to an own phone: one-time link, and the player leaves the shared computers
pc1.send({ t: 'move', as: idOf(killer) }); const pass = (await until(() => pc1.all.find(m => m.t === 'pass'), 'pass')).pass;
const own = new Phone(room, { t: 'claim', pass }); await until(() => own.s && [pc1, pc2].every(d => d.s.mine.length === 4), 'moved');
assert.equal((await own.look()).word, B[t].word); assert(!pc2.raw.concat(gus.raw).some(r => r.includes(pass)));
const thief = new Phone(room, { t: 'claim', pass }); await until(() => thief.all.some(m => m.t === 'error'), 'link works once');
// A computer added in the middle of a game works like the others
const pc3 = new Phone(room, { t: 'table' }); await until(() => pc3.s?.mine.length === 4, 'late computer');

const none = new Phone('BBBBB'); await until(() => none.closed, 'missing room'); assert.equal(none.closed, 4404);
console.log('All checks passed.'); process.exit(0);
