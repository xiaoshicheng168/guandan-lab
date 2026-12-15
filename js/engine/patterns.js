import { RANKS, SUITS, power } from './cards.js';

// Rank templates constrain the search before enumerating wildcard assignments.
// A=1 exists only in the low-end window; no circular K-A-2 sequence is generated.
const rankAt = n => n === 1 ? 'A' : RANKS[n - 2];
export function* patterns(size, level) {
  const group = (type, ranks, top, suit = null) => ({ type, ranks, power: top, suit });
  if (size === 1) for (const rank of [...RANKS, 'SJ', 'BJ']) yield group('single', [rank], power({ rank }, level));
  if ([2, 3].includes(size) || size >= 4 && size <= 10) {
    const type = size === 2 ? 'pair' : size === 3 ? 'triple' : 'bomb';
    for (const rank of RANKS) yield group(type, Array(size).fill(rank), power({ rank }, level));
  }
  if (size === 4) yield group('jokerBomb', ['SJ', 'SJ', 'BJ', 'BJ'], 17);
  if (size === 5) {
    for (const three of RANKS) for (const two of RANKS) {
      if (three !== two) yield group('triplePair', [three, three, three, two, two], power({ rank: three }, level));
    }
  }
  const runs = size === 5 ? [['straight', 5, 1], ['straightFlush', 5, 1]]
    : size === 6 ? [['tripleRun', 3, 2], ['tripleLadder', 2, 3]] : [];
  for (const [type, length, copies] of runs) for (let start = 1; start + length - 1 <= 14; start += 1) {
    const ranks = Array.from({ length }, (_, i) => Array(copies).fill(rankAt(start + i))).flat();
    for (const suit of type === 'straightFlush' ? SUITS : [null]) yield group(type, ranks, start + length - 1, suit);
  }
}
