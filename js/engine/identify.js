import { assertLevel, cardsError, isWild, isJoker, SUITS, naturalPower } from './cards.js';
import { patterns } from './patterns.js';

export const TYPE_NAMES = Object.freeze({ single: '单张', pair: '对子', triple: '三同张', triplePair: '三带对',
  tripleRun: '三连对', tripleLadder: '三同连张', straight: '顺子', straightFlush: '同花顺', bomb: '炸弹', jokerBomb: '四大天王' });

export function interpretationKey(play) {
  return JSON.stringify([play.type, play.power, play.size,
    play.canonical.map(c => [c.id, c.rank, c.suit]).sort((a, b) => a[0].localeCompare(b[0]))]);
}

export function makePlay(pattern, resolved, physical) {
  const original = new Map(physical.map(c => [c.id, c]));
  const canonical = resolved.map(c => ({ id: c.id, rank: c.rank, suit: c.suit, naturalPower: naturalPower(c) }))
    .sort((a, b) => pattern.ranks.indexOf(a.rank) - pattern.ranks.indexOf(b.rank) || a.id.localeCompare(b.id));
  const wildUse = canonical.filter(c => c.rank !== original.get(c.id).rank || c.suit !== original.get(c.id).suit)
    .map(c => ({ wildId: c.id, asRank: c.rank, asSuit: c.suit }));
  return { type: pattern.type, power: pattern.power, size: physical.length, wildUse, canonical };
}

export function identify(cards, level) {
  assertLevel(level);
  if (cardsError(cards)) return [];
  const wilds = cards.filter(c => isWild(c, level)).sort((a, b) => a.id.localeCompare(b.id));
  const fixed = cards.filter(c => !isWild(c, level));
  const found = new Map();
  for (const pattern of patterns(cards.length, level)) {
    const missing = [...pattern.ranks];
    let fits = true;
    for (const card of fixed) {
      const index = missing.indexOf(card.rank);
      if (index < 0 || pattern.suit && card.suit !== pattern.suit) { fits = false; break; }
      missing.splice(index, 1);
    }
    if (!fits || missing.some(rank => isJoker({ rank }))) continue;
    // Each wildcard has its own id. Distinct rank/suit assignments stay distinct,
    // including swapped assignments to the two physical hearts. Never cap results.
    function assign(index, ranks, replacements) {
      if (index === wilds.length) {
        const play = makePlay(pattern, [...fixed, ...replacements], cards);
        found.set(interpretationKey(play), play);
        return;
      }
      for (const rank of new Set(ranks)) {
        const rest = [...ranks];
        rest.splice(rest.indexOf(rank), 1);
        for (const suit of pattern.suit ? [pattern.suit] : SUITS) {
          assign(index + 1, rest, [...replacements, { id: wilds[index].id, rank, suit }]);
        }
      }
    }
    assign(0, missing, []);
  }
  return [...found.values()].sort((a, b) => a.wildUse.length - b.wildUse.length ||
    a.power - b.power || interpretationKey(a).localeCompare(interpretationKey(b)));
}

export function invalidReason(cards, level) {
  const error = cardsError(cards);
  if (error) return `牌型不成立：${error}`;
  if (identify(cards, level).length) return '';
  if (cards.some(isJoker)) return '牌型不成立：王只能单出或组成两小王加两大王的四大天王，不能成对子、三张或连张；逢人配也不能当王。';
  return '牌型不成立：点数、数量或花色不符合十种牌型。顺子／同花顺固定 5 张，三连对固定 3 对，三同连张固定 2 个三张；连张中的级牌按自然点数。';
}
