import { RANKS, Table, deal, power, naturalPower, isWild, partnerOf } from './engine/index.js';

export const teamOf = seat => seat % 2;
const fail = (code, message) => ({ ok: false, code, message });

export function upgradedLevel(level, steps) {
  const index = RANKS.indexOf(level);
  if (index < 0 || !Number.isInteger(steps) || steps < 0) throw new RangeError('等级或升级数无效。');
  return RANKS[Math.min(RANKS.length - 1, index + steps)];
}

function checkResult(result) {
  if (!Array.isArray(result) || result.length !== 4 || [...result].sort().join(',') !== '0,1,2,3') {
    throw new Error('结算需要上游、二游、三游、下游四个不同座位。');
  }
}

export function calculateUpgrade(result, levels) {
  checkResult(result);
  if (!Array.isArray(levels) || levels.length !== 2 || levels.some(level => !RANKS.includes(level))) {
    throw new Error('需要两队各自的有效等级。');
  }
  const winner = teamOf(result[0]);
  const partnerPlace = result.indexOf(partnerOf(result[0])) + 1;
  const steps = 5 - partnerPlace;
  const nextLevels = [...levels];
  nextLevels[winner] = upgradedLevel(levels[winner], steps);
  return { result: [...result], winner, partnerPlace, steps, beforeLevels: [...levels],
    levels: nextLevels, nextLevel: nextLevels[winner] };
}

// No suit ordering is introduced: equally powerful physical cards are equivalent
// for tribute. Preserve the deal's order when choosing a witness of the maximum.
export function tributeCard(hand, level) {
  return hand.filter(card => !isWild(card, level))
    .reduce((best, card) => !best || power(card, level) > power(best, level) ? card : best, null);
}

export function canResist(hands, donors) {
  return donors.flatMap(seat => hands[seat]).filter(card => card.rank === 'BJ').length === 2;
}

export function calculateSettlement(result, levels, playedLevel) {
  const summary = calculateUpgrade(result, levels);
  // 业务方裁决：按获胜队在本副开始前的等级判资格；levelTeam 仅记录级牌来源。
  const winnerWasAtA = summary.beforeLevels[summary.winner] === 'A';
  const passedA = playedLevel === 'A' && winnerWasAtA && summary.partnerPlace !== 4;
  const aMessage = playedLevel !== 'A' || passedA ? '' : !winnerWasAtA
    ? '本副打 A，但获胜队在本副开始前的等级不是 A：按正常规则升级，本副不触发过 A。'
    : '头游的搭档为末游，未过 A，继续留在 A 级。';
  return { ...summary, passedA, aMessage };
}

export function returnChoices(hand, level) {
  const low = hand.filter(card => naturalPower(card) >= 2 && naturalPower(card) <= 10);
  if (low.length) return low;
  const minimum = Math.min(...hand.map(card => power(card, level)));
  return hand.filter(card => power(card, level) === minimum);
}

export function prepareTribute(hands, result, level) {
  checkResult(result);
  // Use the existing validator and copy identities; the completed Table is never
  // reused or changed. Exchanges happen exclusively on the upcoming deal.
  const nextHands = new Table({ hands, level }).hands;
  const head = result[0], double = result[1] === partnerOf(head);
  // 双下：头游与二游同队，输方三游、下游都进贡。
  // 单下：头游搭档为三游或末游，由输方游数较差者进贡；末游可能是赢方搭档。
  const losers = result.filter(seat => teamOf(seat) !== teamOf(head));
  const donors = double ? result.slice(2) : losers.slice(-1);
  const pending = { hands: nextHands, level, kind: double ? 'double' : 'single', donors,
    resisted: canResist(nextHands, donors), leadSeat: head, exchanges: [] };
  if (pending.resisted) return pending;
  const tributes = donors.map(from => ({ from, tribute: tributeCard(nextHands[from], level) }));
  if (tributes.some(entry => !entry.tribute)) throw new Error('规则未决：手中只有红桃级牌，无可进贡的牌。完整 27 张发牌不会出现此情形。');
  // Seats increase counterclockwise in Table. Walk 0 → 3 → 2 → 1 clockwise,
  // starting at the head, when two tribute points are equal (§2.3.4).
  const clockwiseDistance = seat => (head - seat + 4) % 4;
  tributes.sort((a, b) => power(b.tribute, level) - power(a.tribute, level)
    || clockwiseDistance(a.from) - clockwiseDistance(b.from));
  pending.exchanges = tributes.map((entry, index) => ({ ...entry, to: index === 0 ? head : partnerOf(head), returned: null, returnMode: null }));
  pending.leadSeat = pending.exchanges[0].from;
  for (const exchange of pending.exchanges) transfer(nextHands, exchange.from, exchange.to, exchange.tribute);
  for (const exchange of pending.exchanges) {
    const choices = returnChoices(nextHands[exchange.to], level);
    if (exchange.to === 0 && choices.length !== 1) continue;
    // A bounded return choice only; G3's play policy is neither called nor changed.
    // Prefer smaller power, so eligible level cards are never actively recommended.
    const card = choices.reduce((best, c) => power(c, level) < power(best, level) ? c : best);
    completeReturn(pending, exchange, card, exchange.to === 0 ? 'unique' : 'ai');
  }
  return pending;
}

function transfer(hands, from, to, card) {
  hands[from] = hands[from].filter(c => c.id !== card.id);
  hands[to].push(card);
}

function completeReturn(pending, exchange, card, mode) {
  transfer(pending.hands, exchange.to, exchange.from, card);
  exchange.returned = card;
  exchange.returnMode = mode;
}

// One Table per deal, with all G1 play/pass logic left untouched. Nothing here
// is persisted or passed to the G3 policy. Injected factories are offline fixtures.
export class Match {
  constructor({ tableFactory, dealHands = deal, levels = ['2', '2'], levelTeam = null } = {}) {
    if (levels.length !== 2 || levels.some(level => !RANKS.includes(level))) throw new Error('两队等级无效。');
    if (levelTeam !== null && ![0, 1].includes(levelTeam)) throw new Error('级牌所属队无效。');
    this.dealHands = dealHands;
    this.table = tableFactory ? tableFactory() : new Table({ hands: dealHands(), level: '2', leadSeat: 0 });
    this.levels = [...levels];
    this.levelTeam = levelTeam;
    this.playedLevel = this.table.level;
    this.dealNumber = 1;
    this.phase = 'playing';
    this.settlement = null;
    this.pending = null;
    this.winner = null;
    this.history = [];
  }

  get ready() { return Boolean(this.pending && this.pending.exchanges.every(exchange => exchange.returned)); }
  get legalReturns() {
    return this.pending?.exchanges.some(exchange => exchange.to === 0 && !exchange.returned)
      ? returnChoices(this.pending.hands[0], this.pending.level) : [];
  }
  play(seat, cards, declaration = null) {
    if (this.phase !== 'playing') return fail('BETWEEN_DEALS', '本副已结束，请先完成副间处理。');
    const result = this.table.play(seat, cards, declaration);
    if (result.ok) this.settle();
    return result;
  }
  pass(seat) {
    if (this.phase !== 'playing') return fail('BETWEEN_DEALS', '本副已结束，请先完成副间处理。');
    const result = this.table.pass(seat);
    if (result.ok) this.settle();
    return result;
  }
  settle() {
    if (this.phase !== 'playing' || !this.table.ended) return this.settlement;
    const summary = calculateSettlement(this.table.result, this.levels, this.playedLevel);
    const pending = summary.passedA ? null : prepareTribute(this.dealHands(), summary.result, summary.nextLevel);
    this.settlement = { ...summary, dealNumber: this.dealNumber, playedLevel: this.playedLevel, levelTeam: this.levelTeam };
    this.levels = [...summary.levels];
    this.pending = pending;
    this.phase = summary.passedA ? 'ended' : 'settlement';
    this.winner = summary.passedA ? summary.winner : null;
    this.history.push(this.settlement);
    return this.settlement;
  }
  returnTribute(cardId) {
    if (this.phase !== 'settlement') return fail('NOT_RETURN_PHASE', '当前不在还贡阶段。');
    const exchange = this.pending.exchanges.find(e => e.to === 0 && !e.returned);
    if (!exchange) return fail('NO_RETURN_PENDING', '当前没有需要你选择的还贡。');
    const hand = this.pending.hands[0], card = hand.find(c => c.id === cardId);
    if (!card) return fail('NOT_IN_HAND', '请选择你当前手牌中的一张实体牌还贡。');
    if (!this.legalReturns.some(c => c.id === card.id)) {
      const low = hand.some(c => naturalPower(c) >= 2 && naturalPower(c) <= 10);
      return fail('INVALID_RETURN', low ? '还贡只能选自然点数 2–10 的牌；J、Q、K、A 和王不能还。'
        : '全手牌自然点数都大于 10，只能还当前最小牌。');
    }
    completeReturn(this.pending, exchange, card, 'human');
    return { ok: true, card };
  }
  nextDeal() {
    if (this.phase !== 'settlement') return fail('NOT_SETTLED', this.phase === 'ended' ? '整场已经结束，请重新发牌。' : '请先打完本副。');
    if (!this.ready) return fail('RETURN_REQUIRED', '请先选择并确认还贡牌，再开始下一副。');
    const next = new Table({ hands: this.pending.hands, level: this.pending.level, leadSeat: this.pending.leadSeat });
    const { hands: _hands, ...details } = this.pending;
    this.settlement.tribute = details;
    this.table = next;
    this.levelTeam = this.settlement.winner;
    this.playedLevel = next.level;
    this.dealNumber += 1;
    this.phase = 'playing';
    this.pending = null;
    this.settlement = null;
    return { ok: true };
  }
}
