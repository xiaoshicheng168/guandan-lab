import { assertLevel, cardsError, isWild, isJoker } from './cards.js';
import { patterns } from './patterns.js';
import { makePlay, interpretationKey } from './identify.js';
import { compare } from './compare.js';

// One physical witness per available rank/suit template, not every equivalent
// subset of a 27-card hand. All ten types and all legal sizes are searched.
export function legalMoves(hand, level, current = null) {
  assertLevel(level);
  if (cardsError(hand)) return [];
  const fixed = hand.filter(c => !isWild(c, level));
  const wilds = hand.filter(c => isWild(c, level));
  const results = new Map();
  for (let size = 1; size <= Math.min(10, hand.length); size += 1) for (const pattern of patterns(size, level)) {
    if (current && compare({ ...pattern, size }, current, level) !== 1) continue;
    const cards = [], resolved = [], missing = [];
    for (const rank of pattern.ranks) {
      const card = fixed.find(c => c.rank === rank && (!pattern.suit || c.suit === pattern.suit) && !cards.includes(c));
      if (card) { cards.push(card); resolved.push(card); }
      else missing.push(rank);
    }
    if (missing.length > wilds.length || missing.some(rank => isJoker({ rank }))) continue;
    missing.forEach((rank, index) => {
      const wild = wilds[index];
      cards.push(wild);
      resolved.push({ id: wild.id, rank, suit: pattern.suit || wild.suit });
    });
    const play = makePlay(pattern, resolved, cards);
    results.set(interpretationKey(play), { cards, play });
  }
  return [...results.values()];
}
