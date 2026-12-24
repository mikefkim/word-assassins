import { qrcode } from './qrcode.mjs';
import { esc, span, plural, awards, badge } from './awards.js';

const $ = id => document.getElementById(id);
const CODE = /^[BCDFGHJKLMNPQRSTVWXZ]{5}$/;
let code = null, seats = [];     // the room, and what this device is in it: [{id, token}] for one player's own phone, or [{table: true}]
let pass = null;                 // a one-time pass from a "move to another device" link
let S = null, D = null;          // the game as this device may see it, or the room as a stranger sees it
let M = null;                    // the open dialog
let ws = null, tries = 0, timer = 0, pongTimer = 0, skew = 0, pendingName = null, shown = '', beatenAt = '';

// ---- Remembering the seat ----
const mem = {};
const seat = {
  get: c => { try { return JSON.parse(localStorage.getItem('wa:' + c)) ?? mem[c] ?? []; } catch { return mem[c] ?? []; } },
  set: (c, list) => { mem[c] = list; try { list.length ? localStorage.setItem('wa:' + c, JSON.stringify(list)) : localStorage.removeItem('wa:' + c); } catch {} },
};

// ---- Connection ----
const send = (t, more) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ t, ...more })); else toast('No connection. Trying again…'); };
function connect() {
  clearTimeout(timer);
  if (ws) { const old = ws; ws = null; old.close(); }
  const s = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/rooms/${code}`);
  s.onopen = () => { if (s !== ws) return; tries = 0; $('net').hidden = true; s.send(JSON.stringify(seats[0]?.table ? { t: 'table' } : seats.length ? { t: 'resume', seats } : { t: 'hello' })); if (pass) { s.send(JSON.stringify({ t: 'claim', pass })); pass = null; } };
  s.onmessage = e => { if (s === ws) e.data === 'pong' ? clearTimeout(pongTimer) : receive(JSON.parse(e.data)); };
  s.onclose = e => {
    if (s !== ws) return;
    ws = null; clearTimeout(pongTimer);
    if (e.code === 4404) { seat.set(code, []); goHome(`There’s no room ${code}. Check the code, or start a new room.`); return; }
    $('net').hidden = false;
    timer = setTimeout(connect, Math.min(10000, 500 * 2 ** tries++));
  };
}
function beat() {
  if (ws?.readyState !== 1) return;
  clearTimeout(pongTimer);
  ws.send('ping');
  pongTimer = setTimeout(() => { $('net').hidden = false; connect(); }, 5000);
}
setInterval(() => { if (!document.hidden) beat(); takeover(); }, 25000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (M?.k === 'show' && solo()) { M = null; modal(); } return; }  // never leave a word on a phone that was put down
  if (code) ws?.readyState === 1 ? beat() : connect();
});

function receive(m) {
  if (m.t === 'you') { seats = [{ id: m.id, token: m.token }]; seat.set(code, seats); }
  if (m.t === 'table') { seats = [{ table: true }]; seat.set(code, seats); }
  if (m.t === 'error') { $('door').hidden ? toast(m.msg) : $('doormsg').textContent = m.msg; }
  if (m.t === 'unseated') {
    seats = []; seat.set(code, seats);
    S = null; M = null; modal(); $('doormsg').textContent = m.why ?? '';
  }
  if (m.t === 'door') {
    D = m; S = null;
    if (pendingName) { const name = pendingName; pendingName = null; return send('join', { name }); }
    render();
  }
  if (m.t === 'assignment' && M?.k === 'wait' && M.id === m.id) open({ ...m, k: 'show' });
  if (m.t === 'pass' && M?.k === 'phone' && M.id === m.id) open({ ...M, pass: m.pass });
  if (m.t === 'state') {
    S = m; D = null; skew = m.now - Date.now();
    const had = M;
    if (M && !stands(M)) M = null;
    if (!M && solo()?.fresh && !document.hidden) M = { k: 'gate', id: solo().id };
    render(); if (M !== had) modal();
  }
}

// The player whose own phone this is, or undefined on a shared computer. There, S.mine is everyone who uses shared computers.
const solo = () => S.table ? undefined : S.mine[0];
const mine = id => S.mine.find(p => p.id === id);
// Does an open dialog still make sense in the new state? Someone reading their word shouldn't be cut off by a kill elsewhere.
function stands(m) {
  if (m.phase !== S.phase || m.round !== S.round) return false;
  const p = mine(m.id);
  if (S.table && ['gate', 'wait'].includes(m.k) && !p?.fresh) return false;  // opened on another shared computer
  if (['gate', 'wait', 'show', 'caught'].includes(m.k)) return p?.alive && p.ver === m.ver;
  if (m.k === 'phone') return !!p;
  if (m.k === 'player') return S.players.some(p => p.id === m.id && p.alive);
  if (m.k === 'undo') return m.n === S.log.length;
  if (m.k === 'claim') return S.players.some(p => p.id === m.id && p.open);
  return true;
}

// A different kill word in the start page's speech bubble each time, sized to fit. Only for show: the server deals from its own list.
const SHOW = `
  acrobat aquarium bakery blender broccoli burrito caramel casserole castle cemetery cinnamon closet crossword
  cupcake curtain dentist diploma doughnut dumpling eggplant ferry flamingo ghost goat honeymoon jigsaw juggler
  lasagna mailbox mango meatball microscope mustard oatmeal orchestra parrot pickle pineapple popcorn roommate
  saddle sailboat sandal scarecrow scooter shark shovel skateboard skeleton spaghetti sponge surfboard sweater
  teapot thunderstorm toaster tractor vampire wizard zipper`.trim().split(/\s+/);
function stab() {
  const w = SHOW[Math.floor(Math.random() * SHOW.length)];
  $('stab').textContent = w;
  $('stab').setAttribute('font-size', Math.min(66, Math.round(520 / w.length)));
}

// ---- Moving between pages. The room code sits in the address, after #. ----
function goHome(msg = '') {
  const old = ws; ws = null; old?.close(); clearTimeout(timer); clearTimeout(pongTimer);
  code = S = D = M = pass = null; seats = []; $('net').hidden = true;
  history.replaceState(null, '', location.pathname);
  $('homemsg').textContent = msg; stab(); render(); modal();
}
function route() {
  const [c, t] = location.hash.slice(1).split('.');
  const up = c.toUpperCase();
  if (!CODE.test(up)) { if (code || c) goHome(c ? 'That room code doesn’t look right. It has five letters.' : ''); else render(); return; }
  if (t) { pass = t; history.replaceState(null, '', '#' + up); }
  if (up === code && !t) return;
  code = up; seats = seat.get(up); S = D = M = null; $('doormsg').textContent = '';
  render(); connect();
}
addEventListener('hashchange', route);

// ---- Drawing ----
const nm = id => esc(S.players.find(p => p.id === id)?.name ?? 'Someone');
const isHost = () => !!mine(S.host);
const link = extra => `${location.origin}/#${code}${extra ? '.' + extra : ''}`;
function qr(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ scalable: true, margin: 2 }); }
let toastTimer;
function toast(msg) { $('toast').textContent = msg; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 4500); }
const btn = (act, text, cls = '') => `<button class="${cls}" data-act="${act}">${text}</button>`;
function takeover() { $('takeover').hidden = !(S && !isHost() && S.hostAway && Date.now() + skew - S.hostAway > 120000); }

function render() {
  const page = S ? { lobby: 'lobby', play: 'play', over: 'over' }[S.phase] : code ? 'door' : 'home';
  for (const id of ['home', 'door', 'lobby', 'play', 'over']) $(id).hidden = id !== page;
  if (page !== shown) { shown = page; scrollTo(0, 0); }
  takeover();
  ({ home() {}, door, lobby, play, over })[page]();
}
function door() {
  const lobby = D?.phase === 'lobby';
  $('doortitle').textContent = !D ? 'Joining…' : lobby ? (D.host ? `Join ${D.host}’s room` : `Join room ${code}`) : 'This game has started';
  $('doorsub').textContent = !D ? '' : lobby ? `${D.count} ${D.count === 1 ? 'player is' : 'players are'} in so far. Enter your name to play on this device by yourself.` : 'New players can join when the host starts another round. Keep this page open.';
  $('fjoin').hidden = !lobby;
  $('seats').innerHTML = D?.open.length ? `<h2>Were you already playing?</h2><p>Tap your name to get your seat back.</p><div class="row">${D.open.map(p => `<button data-seat="${p.id}">${esc(p.name)}</button>`).join('')}</div>` : '';
}
let qrFor = '';
function lobby() {
  const n = S.players.length;
  $('roomcode').textContent = code; $('site').textContent = location.host;
  if (qrFor !== code) { qrFor = code; $('qr').innerHTML = qr(link()); }
  $('share').hidden = !navigator.share;
  $('count').textContent = n === 1 ? '1 player' : `${n} players`;
  $('roster').innerHTML = S.players.map(p => tile(p, p.id === S.host ? 'Host' : '')).join('')
    + Array.from({ length: Math.max(0, 3 - n) }, () => '<li class="blank">Waiting…</li>').join('');
  $('lobbyact').innerHTML = (isHost() ? `<button class="go" data-act="start"${n < 3 ? ' disabled' : ''}>Deal assignments</button>${n < 3 ? '<span>You need at least 3 players.</span>' : ''}` : `<span>Waiting for ${nm(S.host)} to deal the assignments.</span>`) + (solo() ? btn('leave', 'Leave room', 'quiet') : btn('untable', 'Stop using this computer', 'quiet'));
  $('share-note').textContent = solo() ? 'Sharing computers? Add another player to turn this into a shared computer.' : 'Add everyone who doesn’t have their own phone. They can use any shared computer in the room.';
}
// The host's tiles are buttons that open the controls for that player.
function tile(p, note) {
  const here = mine(p.id), tap = S.phase === 'lobby' ? !solo() && here || isHost() && !here : isHost();
  if (p.shared) note = [note, 'Shared computers'].filter(Boolean).join('. ');
  const text = `${esc(p.name)}${here && solo() ? ' (you)' : ''}${p.open ? '<small>Seat open to rejoin</small>' : note ? `<small>${note}</small>` : ''}`;
  return `<li class="slip">${tap ? `<button data-player="${p.id}">${text}</button>` : `<div>${text}</div>`}</li>`;
}
function play() {
  const live = S.players.filter(p => p.alive), me = solo();
  if (me) {
    const h = S.log.find(h => h.v === me.id);
    $('mine').innerHTML = me.alive
      ? `<h1>${me.fresh ? 'New assignment' : 'The hunt is on'}</h1><button class="env" data-act="gate"><i></i><b>${me.fresh ? 'Open your assignment' : 'Look at your assignment'}</b></button><div class="row">${btn('caught', 'I said my kill word')}</div>`
      : `<h1>You’re out</h1><p>${h.drop ? 'You left this game.' : `${nm(h.k)} got you to say “${esc(h.w)}”.`} Stay here to watch how it ends.</p>`;
  } else {
    const waiting = S.mine.filter(p => p.fresh).length, up = S.mine.some(p => p.alive);
    $('mine').innerHTML = `<h1>${waiting ? 'Collect your assignment' : up ? 'The hunt is on' : 'Shared computer'}</h1><p>${!S.mine.length ? 'Everyone in this game is playing on their own phone.' : waiting ? 'Use any shared computer. Come up one at a time and tap your own name. Each envelope opens once, so memorize what’s inside.' : up ? 'An envelope opens again when its player gets a new target.' : 'Everyone who uses shared computers is out. Stay here to watch how it ends.'}</p>
      <ul class="grid envs">${S.mine.map(p => `<li><button class="env" data-gate="${p.id}"${p.fresh ? '' : ' disabled'}><i></i><b>${nm(p.id)}${p.fresh ? '' : `<small>${p.alive ? 'Collected' : 'Out'}</small>`}</b></button></li>`).join('')}</ul>
      ${up ? `<div class="row">${btn('caught', 'Someone said their kill word')}</div>` : ''}`;
  }
  const open = me ? [] : S.players.filter(p => p.alive && p.open);
  if (open.length) $('mine').innerHTML += `<div class="row">${open.map(p => `<button class="quiet" data-claim="${p.id}">Let ${nm(p.id)} use shared computers</button>`).join('')}</div>`;
  $('left').textContent = `${live.length} assassins left`;
  $('hosttip').hidden = !isHost();
  $('living').innerHTML = live.map(p => tile(p, p.looked ? '' : 'Hasn’t opened their assignment')).join('');
  $('logbox').hidden = !S.log.length;
  $('log').innerHTML = [...S.log].reverse().map(h => `<li>${h.drop ? `${nm(h.v)} left the game` : `${nm(h.k)} got ${nm(h.v)} to say <em>${esc(h.w)}</em>`}</li>`).join('');
  $('playact').innerHTML = (solo() || S.mine.some(p => p.alive) ? btn('phone', solo() ? 'Move to another device' : 'Move a player to their own phone', 'quiet') : '') + (isHost() ? (S.log.length ? btn('undo', 'Undo last elimination', 'quiet') : '') + btn('end', 'End game', 'quiet') : '');
}
function over() {
  const w = S.players.find(p => p.alive), n = S.log.filter(h => h.k === w.id && !h.drop).length;
  const kills = id => S.log.filter(h => h.k === id && !h.drop).length;
  $('wname').textContent = solo()?.id === w.id ? 'You win!' : `${w.name} wins!`;
  $('wsub').textContent = `${solo()?.id === w.id ? 'You outlasted' : 'Outlasted'} ${S.players.length - 1} other assassins with ${plural(n)} in a game of ${span(S.log.at(-1).at - S.start)}.`;
  const key = `${code} ${S.round} ${S.log.at(-1).at}`;
  if (key !== beatenAt) {
    beatenAt = key;
    const r = n => Math.floor(Math.random() * n);
    $('conf').innerHTML = Array.from({ length: 44 }, (_, i) => `<i style="left:${r(100)}%;--x:${r(120) - 60}px;animation-delay:${r(2200)}ms;background:${['#c41c2b', '#fff', '#1a090c'][i % 3]}"></i>`).join('');
  }
  const list = awards(S, nm);
  $('awards').previousElementSibling.hidden = !list.length;
  $('awards').innerHTML = list.map(a => `<li>${badge(a.icon)}<div><strong>${a.title}</strong><b>${a.who}</b><span>${a.why}</span></div></li>`).join('');
  $('ranks').innerHTML = [{ v: w.id }, ...[...S.log].reverse()].map((h, i) => `<li><span class="n">${i + 1}</span><b>${nm(h.v)}</b><span>${plural(kills(h.v))}</span><span class="how">${!i ? 'Never caught' : `${h.drop ? 'Left the game' : `Said “${esc(h.w)}” to ${nm(h.k)}`}, ${span(h.at - S.start)} in`}</span></li>`).join('');
  $('overact').innerHTML = isHost() ? btn('start', 'Play again, same players', 'go') + btn('lobby', 'Change players', 'quiet') + btn('undo', 'Undo last elimination', 'quiet') : `<span>Waiting for ${nm(S.host)} to start another round.</span>`;
}

// ---- Dialogs ----
function modal() {
  const d = $('dlg'), b = $('box');
  if (!M) { b.innerHTML = ''; if (d.open) d.close(); return; }
  d.className = ['gate', 'wait', 'show'].includes(M.k) ? '' : 'ask';
  const h = t => `<h2 id="dh" tabindex="-1">${t}</h2>`, last = S?.log.at(-1);
  const ask = (title, text, act, yes, keep) => `${h(title)}<p>${text}</p><div class="row">${btn(act, yes)}${btn('close', keep, 'quiet')}</div>`;
  b.innerHTML = {
    gate: () => `${mine(M.id).fresh && last && last.k === M.id ? `<p>${nm(last.v)} is out. ${solo() ? 'You have' : `${nm(M.id)} has`} a new assignment.</p>` : solo() ? '' : `<p>${nm(M.id)}</p>`}${h('For your eyes only')}<p>Make sure nobody else can see your target assignment!</p><div class="row">${btn('look', 'Confirm', 'go')}${btn('close', solo() ? 'Not now' : `I’m not ${nm(M.id)}`, 'quiet')}</div>`,
    wait: () => h('One moment…'),
    show: () => `${h(solo() ? 'Your assignment' : `${nm(M.id)}, your assignment`)}<div class="card"><p>Your target</p><p class="who">${esc(M.target)}</p><p>Get them to say</p><div class="word">${esc(M.word)}</div></div><div class="row">${btn('accept', !solo() || mine(M.id).fresh ? 'Accept assignment' : 'Hide', 'go')}</div>`,
    caught: () => solo()
      ? ask('Did you say your kill word?', 'You’ll be out, and your assassin will take over your target. Only confirm if the person who was hunting you caught you saying it.', 'caught!', 'Yes, I’m out', 'Not yet')
      : ask(`Is ${nm(M.id)} out?`, `Only confirm if ${nm(M.id)}’s own assassin got them to say the word. The assassin takes over ${nm(M.id)}’s target.`, 'caught!', 'Yes, they’re out', 'Not yet'),
    pick: () => `${h(M.next === 'caught' ? 'Who said their kill word?' : 'Who is moving?')}${M.next === 'caught' ? '<p>Click on the name of the player who was ELIMINATED.</p>' : ''}<div class="stack">${S.mine.filter(p => p.alive).map(p => `<button data-pick="${p.id}">${nm(p.id)}</button>`).join('')}${btn('close', 'Cancel', 'quiet')}</div>`,
    claim: () => ask(`Let ${nm(M.id)} use shared computers?`, `Only do this if ${nm(M.id)} asked for it. Their envelope can be opened once more, on any shared computer.`, 'claim!', 'Yes, move them', 'Cancel'),
    undo: () => ask('Undo the last elimination?', `${nm(last.v)} comes back in, and ${nm(last.k)} goes back to hunting them with the same word.`, 'undo!', 'Undo it', 'Keep it'),
    end: () => ask('End this game?', 'All assignments are thrown away and everyone goes back to the lobby.', 'lobby', 'End game', 'Keep playing'),
    leave: () => ask('Leave this room?', 'You can join again with the room code before the next deal.', 'leave!', 'Leave', 'Stay'),
    phone: () => `${h(solo() ? 'Move to another device' : `Move ${nm(M.id)} to another device`)}<p>Scan this with the other device, or open the link there. It works once, and it lets whoever opens it play as ${solo() ? 'you' : nm(M.id)}.</p><div class="qr">${M.pass ? qr(link(M.pass)) : ''}</div><div class="row">${btn('copyseat', 'Copy link')}${btn('close', 'Done', 'quiet')}</div>`,
    player: () => {
      const p = S.players.find(p => p.id === M.id), me = mine(p.id);
      if (S.phase === 'lobby') return ask(`Remove ${esc(p.name)}?`, me ? 'You can add them again before the next deal.' : 'They can join again with the room code.', 'remove', 'Remove', 'Cancel');
      return `${h(esc(p.name))}<div class="stack">${btn('out', 'Said their kill word')}${btn('drop', 'Left the game')}${me || p.open ? '' : btn('free', 'Needs to rejoin on another device')}${btn('close', 'Cancel', 'quiet')}</div><p>Leaving counts as nobody’s kill. For a rejoin, their seat opens to the first person with the room code who taps their name.</p>`;
    },
  }[M.k]();
  if (!d.open) d.showModal();
  d.scrollTop = 0; $('dh').focus();
}
const open = m => { M = m && { phase: S.phase, round: S.round, n: S.log.length, ver: mine(m.id)?.ver, ...m }; modal(); }, close = () => open(null);
$('dlg').addEventListener('close', () => { if (M) { M = null; } });

const now = () => ({ round: S.round, n: S.log.length });
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Link copied.'); } catch { toast(`Copy this link: ${text}`); } }
const movePhone = id => { open({ k: 'phone', id }); send('move', { as: id }); };
const ACT = {
  close, gate: () => open({ k: 'gate', id: solo().id }), caught: () => open(solo() ? { k: 'caught', id: solo().id } : { k: 'pick', next: 'caught' }), undo: () => open({ k: 'undo' }),
  end: () => open({ k: 'end' }), leave: () => open({ k: 'leave' }), phone: () => solo() ? movePhone(solo().id) : open({ k: 'pick', next: 'phone' }),
  look: () => { const { id } = M; open({ k: 'wait', id }); send('look', { as: id }); if (ws?.readyState !== 1) close(); },
  accept: () => { const { id, ver } = M; close(); if (solo()?.fresh) send('accept', { as: id, ver }); },
  'caught!': () => { const m = { as: M.id, ...now() }; close(); send('caught', m); },
  'claim!': () => { const { id } = M; close(); send('join', { seat: id }); },
  'undo!': () => { const n = now(); close(); send('undo', n); },
  'leave!': () => { const as = solo().id; close(); send('leave', { as }); if (ws?.readyState !== 1) return; const c = code; setTimeout(() => { if (code === c && !S) goHome(); }, 400); },
  untable: () => { seat.set(code, []); goHome(); },
  lobby: () => { close(); send('lobby'); },
  start: () => send('start', { round: S.round }),
  remove: () => { const { id } = M; close(); mine(id) ? send('leave', { as: id }) : send('remove', { id }); },
  out: () => { const m = { id: M.id, drop: false, ...now() }; close(); send('out', m); },
  drop: () => { const m = { id: M.id, drop: true, ...now() }; close(); send('out', m); },
  free: () => { const { id } = M; close(); send('free', { id }); },
  copyseat: () => M.pass && copy(link(M.pass)),
};
document.addEventListener('click', e => {
  const d = e.target.closest('button')?.dataset;
  if (!d) return;
  if (d.act) ACT[d.act]();
  if (d.send) send(d.send);
  if (d.player) open({ k: 'player', id: +d.player });
  if (d.gate) open({ k: 'gate', id: +d.gate });
  if (d.claim) open({ k: 'claim', id: +d.claim });
  if (d.pick) M.next === 'caught' ? open({ k: 'caught', id: +d.pick }) : movePhone(+d.pick);
  if (d.seat) send('join', { seat: +d.seat });
});
$('copy').onclick = () => copy(link());
$('share').onclick = () => navigator.share({ title: 'Word Assassins', text: `Join my Word Assassins room: ${code}`, url: link() }).catch(() => {});
$('doorback').onclick = () => goHome();
$('fjoin').onsubmit = e => { e.preventDefault(); $('doormsg').textContent = ''; send('join', { name: $('joinname').value }); };
$('totable').onclick = () => { $('doormsg').textContent = ''; send('table'); };
$('fadd').onsubmit = e => { e.preventDefault(); send('join', { name: $('addname').value }); $('addname').value = ''; $('addname').focus(); };
$('fcode').onsubmit = e => {
  e.preventDefault();
  const c = $('code').value.replace(/[^a-z]/gi, '').toUpperCase();
  if (!CODE.test(c)) { $('homemsg').textContent = 'That room code doesn’t look right. It has five letters.'; return; }
  $('homemsg').textContent = ''; location.hash = c;
};
$('fnew').onsubmit = async e => {
  e.preventDefault();
  const b = e.submitter ?? e.target.querySelector('button'), name = $('newname').value.trim();
  if (!name) return $('newname').focus();
  b.disabled = true; $('homemsg').textContent = '';
  try {
    const r = await (await fetch('/api/rooms', { method: 'POST' })).json();
    if (!r.code) throw new Error(r.error);
    pendingName = name; location.hash = r.code;
  } catch { $('homemsg').textContent = 'Couldn’t start a room. Check your connection and try again.'; }
  b.disabled = false;
};
stab();
route();
