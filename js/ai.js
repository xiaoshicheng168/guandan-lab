import { legalMoves, power, isWild, isJoker, partnerOf, TYPE_NAMES } from './engine/index.js';

export const AI_DELAY_MS = 400;
// Leave half the 200 ms allowance for the last bounded engine call and fallback.
export const AI_BUDGET_MS = 100;
export const isBomb = play => ['bomb', 'straightFlush', 'jokerBomb'].includes(play.type);
const byText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const ordered = (hand, level) => [...hand].sort((a, b) => power(a, level) - power(b, level) || byText(a.id, b.id));
const without = (hand, cards) => {
  const ids = new Set(cards.map(c => c.id));
  return hand.filter(c => !ids.has(c.id));
};
const TIMEOUT = Symbol('AI budget');

// Deliberately expose no other player's cards or history to the policy.
export function observeTable(table, seat = table.turnSeat) {
  return { seat, level: table.level, hand: table.hands[seat].map(c => ({ ...c })),
    counts: table.hands.map(hand => hand.length),
    maximum: table.trick.maximum ? { seat: table.trick.maximum.seat, play: table.trick.maximum.play } : null };
}

// Greedy disjoint cover. Every iteration removes >= 1 physical card (<= 27
// iterations). Re-enumeration finds witnesses among the remaining copies.
// This cover estimates structure, never authorizes a play or invents a rule.
export function decomposeHand(hand, level, check = () => {}, initialMoves = null) {
  let rest = ordered(hand, level);
  const groups = [];
  while (rest.length) {
    check();
    const moves = initialMoves || legalMoves(rest, level);
    initialMoves = null;
    check();
    let best, bestValue = -Infinity;
    for (const move of moves) {
      // Protect complete natural bombs; prefer large combinations and avoid
      // spending a wildcard when a comparable natural group is available.
      const wilds = move.cards.filter(c => isWild(c, level)).length;
      const value = (isBomb(move.play) ? 650 : 0) + (move.cards.length - 1) * 100 - wilds * 120 - move.play.power;
      if (value > bestValue) { best = move; bestValue = value; }
    }
    if (!best) throw new Error('AI 无法为非空手牌找到合法分组。');
    groups.push(best);
    rest = without(rest, best.cards);
  }
  return groups;
}

export function moveCost(move, groups, level) {
  const ids = new Set(move.cards.map(c => c.id));
  let broken = 0;
  for (const group of groups) {
    const used = group.cards.filter(c => ids.has(c.id)).length;
    if (used && (used < group.cards.length || isBomb(group.play) && !isBomb(move.play))) broken += 1;
  }
  const reserved = move.cards.reduce((total, c) => total +
    (isWild(c, level) ? 120 : isJoker(c) ? 100 : c.rank === level ? 80 : 0), 0);
  // Bomb >> broken group >> size >> rank. Reserve costs also prevent a wild
  // declared as a low single from appearing cheaper than a natural small card.
  const cost = Number(isBomb(move.play)) * 10000000 + broken * 100000 - move.cards.length * 1000 +
    move.play.power * 10 + reserved;
  return { cost, broken, reserved };
}

export function decide(observation, { now = () => performance.now() } = {}) {
  const started = now();
  const { seat, level, counts, maximum } = observation;
  const hand = ordered(observation.hand, level);
  if (!hand.length) throw new Error('已出完的席位不能调用 AI 决策。');
  const check = () => { if (now() - started >= AI_BUDGET_MS) throw TIMEOUT; };
  const result = (action, reason, move = null, extra = {}) => ({ action, reason, ...(move || {}),
    timedOut: false, ...extra, elapsedMs: now() - started });
  let moves;
  try {
    check();
    moves = legalMoves(hand, level, maximum?.play || null);
    check();
    const finish = moves.filter(m => m.cards.length === hand.length)
      .sort((a, b) => Number(isBomb(a.play)) - Number(isBomb(b.play)) || a.play.power - b.play.power)[0];
    if (finish) return result('play', `出完：用${TYPE_NAMES[finish.play.type]}一次走完剩余 ${hand.length} 张。`, finish);
    if (!moves.length) return result('pass', '过牌：没有能压过当前最大牌的合法出法。');
    const allMoves = maximum ? null : moves;
    const groups = decomposeHand(hand, level, check, allMoves);
    check();
    const teammate = maximum && maximum.seat === partnerOf(seat);
    if (teammate && groups.length > 2) return result('pass', '过牌：当前是队友的牌，自己还不能在一两手内出完，让队友保留牌权。');
    const opponent = maximum && maximum.seat !== seat && !teammate;
    const remaining = opponent ? counts[maximum.seat] : null;
    const danger = opponent && remaining > 0 && remaining <= 5;
    const urgent = danger && remaining <= 3;
    const ranked = moves.map(move => ({ ...move, evaluation: moveCost(move, groups, level) }))
      .sort((a, b) => a.evaluation.cost - b.evaluation.cost);
    if (!maximum) {
      // Do not break a protected group on lead. If only intact bombs remain,
      // lead a whole bomb; the bomb restriction concerns following normal plays.
      const intact = ranked.filter(move => move.evaluation.broken === 0);
      const move = (intact.length ? intact : ranked)[0];
      check();
      return result('play', `领出：先走${TYPE_NAMES[move.play.type]}，一次出 ${move.cards.length} 张，在完整分组中优先多张低点组合。`, move);
    }
    const ordinary = ranked.find(move => !isBomb(move.play));
    if (ordinary) {
      check();
      const structure = ordinary.evaluation.broken ? '为跟牌需拆开部分结构' : '保留其余完整结构';
      const prefix = urgent ? `拦截：对手只剩 ${remaining} 张，用` : teammate ? '跟牌：自己已接近出完，用' : '跟牌：用';
      return result('play', `${prefix}代价最低的${TYPE_NAMES[ordinary.play.type]}压过，${structure}。`, ordinary);
    }
    for (const move of ranked) {
      check();
      if (danger) return result('play', `用炸弹：对手只剩 ${remaining} 张，没有普通牌能压过，拦下这手避免他走完。`, move);
      const rest = without(hand, move.cards);
      // Only a bounded one-hand check, no lookahead into other players' cards.
      if (rest.length <= 10 && legalMoves(rest, level).some(m => m.cards.length === rest.length)) {
        check();
        return result('play', '用炸弹：炸完后自己的剩余手牌能再一手出完。', move);
      }
    }
    check();
    return result('pass', '过牌：只有炸弹能压过，当前不符合拦截或炸后再一手出完的条件，保留炸弹。');
  } catch (error) {
    if (error !== TIMEOUT) throw error;
    if (maximum) return result('pass', '过牌：本步思考达到时间预算，退化为能过就过。', null, { timedOut: true });
    // A single always exists in a nonempty valid hand. Use an engine declaration
    // even for the emergency play (including a lone wildcard).
    const emergencyCards = hand.filter((c, index) => index === 0 || isWild(c, level));
    const singles = moves?.filter(m => m.play.type === 'single') || emergencyCards.flatMap(c => legalMoves([c], level));
    const move = singles.sort((a, b) => a.play.power - b.play.power ||
      Number(isWild(a.cards[0], level)) - Number(isWild(b.cards[0], level)))[0];
    return result('play', '领出：本步思考达到时间预算，退化为最小合法单张。', move, { timedOut: true });
  }
}
