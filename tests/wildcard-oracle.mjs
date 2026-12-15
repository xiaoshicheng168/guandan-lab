// Deliberately slow independent reference: 52^w substitutions, then direct
// frequency/adjacency checks. No production templates or evaluator are imported.
const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const suits = ['S', 'H', 'D', 'C'];
const value = rank => ({ J: 11, Q: 12, K: 13, A: 14, SJ: 16, BJ: 17 }[rank] ?? Number(rank));
const point = (rank, level) => rank === level ? 15 : value(rank);
export const oracleKey = play => JSON.stringify([play.type, play.power, play.size,
  play.canonical.map(c => [c.id, c.rank, c.suit]).sort(),
  play.wildUse.map(w => [w.wildId, w.asRank, w.asSuit]).sort()]);

export function exhaustiveInterpretations(physical, level) {
  const result = new Set();
  function evaluate(resolved) {
    const n = resolved.length;
    const frequencies = new Map();
    for (const c of resolved) frequencies.set(c.rank, (frequencies.get(c.rank) || 0) + 1);
    const counts = [...frequencies.values()].sort();
    const unique = [...frequencies.keys()];
    function add(type, power) {
      result.add(oracleKey({ type, power, size: n, canonical: resolved,
        wildUse: resolved.filter((c, i) => c.rank !== physical[i].rank || c.suit !== physical[i].suit)
          .map(c => ({ wildId: c.id, asRank: c.rank, asSuit: c.suit })) }));
    }
    if (n === 1) add('single', point(resolved[0].rank, level));
    if (n === 4 && frequencies.get('SJ') === 2 && frequencies.get('BJ') === 2) add('jokerBomb', 17);
    if (unique.some(rank => ['SJ', 'BJ'].includes(rank))) return;
    if (unique.length === 1) {
      if (n === 2) add('pair', point(unique[0], level));
      if (n === 3) add('triple', point(unique[0], level));
      if (n >= 4) add('bomb', point(unique[0], level));
    }
    if (n === 5 && counts.join(',') === '2,3') add('triplePair', point(unique.find(r => frequencies.get(r) === 3), level));
    for (const lowAce of [false, true]) {
      const numbers = unique.map(r => lowAce && r === 'A' ? 1 : value(r)).sort((a, b) => a - b);
      if (!numbers.every((v, i) => i === 0 || v === numbers[i - 1] + 1)) continue;
      if (n === 5 && counts.join(',') === '1,1,1,1,1') {
        add('straight', numbers.at(-1));
        if (new Set(resolved.map(c => c.suit)).size === 1) add('straightFlush', numbers.at(-1));
      }
      if (n === 6 && counts.join(',') === '2,2,2') add('tripleRun', numbers.at(-1));
      if (n === 6 && counts.join(',') === '3,3') add('tripleLadder', numbers.at(-1));
    }
  }
  function visit(index, resolved) {
    if (index === physical.length) { evaluate(resolved); return; }
    const card = physical[index];
    if (card.rank !== level || card.suit !== 'H') visit(index + 1, [...resolved, card]);
    else for (const rank of ranks) for (const suit of suits) visit(index + 1, [...resolved, { ...card, rank, suit }]);
  }
  visit(0, []);
  return result;
}
