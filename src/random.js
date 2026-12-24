// Unbiased random integer in [0, n).
export function rnd(n) {
  const a = new Uint32Array(1), max = 2 ** 32 - (2 ** 32 % n);
  do crypto.getRandomValues(a); while (a[0] >= max);
  return a[0] % n;
}
export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// No vowels, so a code never spells a word.
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
export const roomCode = () => Array.from({ length: 5 }, () => LETTERS[rnd(LETTERS.length)]).join('');
export const secret = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
