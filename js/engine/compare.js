import { assertLevel } from './cards.js';

export const INCOMPARABLE = null;
const tier = play => play.type === 'jokerBomb' ? 5 : play.type === 'bomb' ? (play.size >= 6 ? 4 : play.size === 5 ? 2 : 1)
  : play.type === 'straightFlush' ? 3 : 0;

// Inputs are declarations from identify(), not raw cards. 1 / 0 / -1 / null.
export function compare(a, b, level) {
  assertLevel(level);
  const left = tier(a), right = tier(b);
  if (left !== right) return Math.sign(left - right);
  if (!left && (a.type !== b.type || a.size !== b.size)) return INCOMPARABLE;
  if (a.type === 'bomb' && a.size !== b.size) return Math.sign(a.size - b.size);
  return Math.sign(a.power - b.power);
}
