// The end-of-game superlatives, worked out from the elimination log.
export const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
export const plural = n => `${n} kill${n === 1 ? '' : 's'}`;
export function span(ms) {
  const m = Math.round(ms / 6e4), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return ms < 59500 ? `${Math.max(1, Math.round(ms / 1e3))} sec` : m < 60 ? `${m} min`
    : h < 24 ? `${h} hr${m % 60 ? ` ${m % 60} min` : ''}` : `${d} day${d > 1 ? 's' : ''}${h % 24 ? ` ${h % 24} hr` : ''}`;
}

// S is the state from the server; nm(id) returns an escaped name. An award that nobody earned is left out.
export function awards(S, nm) {
  const K = S.log.filter(h => !h.drop), kills = id => K.filter(h => h.k === id).length, A = [];
  if (!K.length) return A;
  const add = (icon, title, ids, why) => A.push({ icon, title, who: ids.map(nm).join(' and '), why });
  const got = h => `Got ${nm(h.v)} to say “${esc(h.w)}”`;
  // A hunt runs from when the killer got that target to the kill. A dropout also hands over a target.
  const timed = S.log.map((h, i) => ({ ...h, ms: h.at - (S.log.slice(0, i).filter(x => x.k === h.k).at(-1)?.at ?? S.start) }))
    .filter(h => !h.drop).sort((a, b) => a.ms - b.ms);
  const tie = (ids, n) => `${plural(n)}${ids.length > 1 ? ' each' : ''}`;
  const max = Math.max(...S.players.map(p => kills(p.id))), top = S.players.filter(p => kills(p.id) === max).map(p => p.id);
  if (top.length < 4) add('knife', 'Most kills', top, tie(top, max));
  add('bolt', 'Quickest kill', [timed[0].k], `${got(timed[0])} in ${span(timed[0].ms)}`);
  if (timed.length > 1) add('glass', 'Longest hunt', [timed.at(-1).k], `${got(timed.at(-1))} after ${span(timed.at(-1).ms)}`);
  add('drop', 'First blood', [K[0].k], got(K[0]));
  let best = 0, who, run = 0;
  K.forEach((h, i) => { run = i && K[i - 1].k === h.k ? run + 1 : 1; if (run > best) { best = run; who = h.k; } });
  if (best > 1) add('flame', 'Hot streak', [who], `${best} kills in a row with nobody else scoring`);
  const quiet = K.filter(h => !kills(h.v)).at(-1);
  if (quiet && quiet !== K[0]) add('dove', 'Most peaceful', [quiet.v], 'Lasted longest without getting anyone');
  const last = S.log.at(-1);
  if (!last.drop) add('medal', 'So close', [last.v], 'Made the final two');
  return A;
}
const ICON={
  knife:'<path d="M42 17 50 26V54H34V26Z"/><path d="M28 56H56M42 57V68"/>',bolt:'<path d="M46 16 28 46H41L37 68 57 37H44Z"/>',
  glass:'<path d="M29 18H55M29 66H55M32 18Q32 34 42 42 52 34 52 18M32 66Q32 50 42 42 52 50 52 66"/>',drop:'<path d="M42 16Q60 40 58 50A16 16 0 0 1 26 50Q24 40 42 16Z"/>',
flame:'<path d="M43 15Q60 32 58 50 55 67 42 67 27 66 26 50 27 40 34 34 36 42 40 42 46 30 43 15Z"/>',
  dove:'<path d="M20 46Q34 48 38 32 40 22 52 18 50 28 54 32L66 34 58 40Q56 60 38 60H26L34 53Q24 53 20 46Z"/>',
  medal:'<path d="M30 16 38 36M54 16 46 36"/><circle cx="42" cy="50" r="15"/><path d="M38 46Q42 41 46 45 47 49 38 56H47"/>'};
const SEAL='M'+Array.from({length:32},(_,i)=>{const a=i*Math.PI/16,q=i%2?36:41;return`${(42+q*Math.cos(a)).toFixed(1)} ${(42+q*Math.sin(a)).toFixed(1)}`}).join('L')+'Z';
export const badge = icon => `<svg viewBox="0 0 84 84" aria-hidden="true"><path d="${SEAL}" fill="#ffdc3e" stroke="#ffdc3e" stroke-width="2" stroke-linejoin="round"/><g fill="none" stroke="#1a090c" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${ICON[icon]}</g></svg>`;
