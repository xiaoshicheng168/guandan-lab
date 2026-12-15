import { legalMoves, identify, interpretationKey, compare, TYPE_NAMES } from './engine/index.js';
import { decide, observeTable, isBomb } from './ai.js';

export const APP_VERSION = '0.5.0';
export const RULE_VERSION = '江苏（淮安）主流竞技规则 / R-接风-1 / G4 裁决 2026-11-28';
export const HONESTY = [
  '偏离（deviation）是机械比较，不是棋力评判，不等于你打错了；多解局面需要结合全局。',
  '参考选择来自入门级启发式 AI，不代表最优解；与参考不同不代表打错。',
  '单场记录不足以判断水平，需要多场累积。',
];
export const clone = value => JSON.parse(JSON.stringify(value));
const cardCopy = card => ({ id: card.id, rank: card.rank, suit: card.suit });
export const snapshotPlay = (cards, play) => ({ type: play.type, power: play.power, size: play.size,
  cards: cards.map(cardCopy), canonical: play.canonical.map(cardCopy), wildUse: clone(play.wildUse) });
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};

// The policy receives a detached, frozen observation, including maximum.play.
// No Table, opponent hand, deal factory or random source is passed to it.
export function referenceFor(table, { policy = decide, aiOptions } = {}) {
  try {
    const before = JSON.stringify(table);
    const observation = freeze(clone(observeTable(table, 0)));
    const input = JSON.stringify(observation);
    const result = policy(observation, aiOptions);
    if (JSON.stringify(table) !== before || JSON.stringify(observation) !== input) throw new Error('参考调用改变状态');
    if (!result || typeof result.reason !== 'string' || !result.reason) return null;
    if (result.action === 'pass') return observation.maximum ? { action: 'pass', reason: result.reason } : null;
    if (result.action !== 'play' || !Array.isArray(result.cards) || !result.play) return null;
    if (result.cards.some(c => !observation.hand.some(h => h.id === c.id && h.rank === c.rank && h.suit === c.suit))) return null;
    if (!identify(result.cards, observation.level).some(p => interpretationKey(p) === interpretationKey(result.play))) return null;
    if (observation.maximum && compare(result.play, observation.maximum.play, observation.level) !== 1) return null;
    return { action: 'play', play: snapshotPlay(result.cards, result.play), reason: result.reason };
  } catch {
    // Missing/failed/malformed references must never block a valid human action.
    return null;
  }
}

export function classifyDeviation({ maximum, legalMoves: moves, chosen, reference }) {
  if (!reference) return { deviation: 'reference_unavailable', deviationDetail: '参考选择暂不可用；本手已记录，对局继续。' };
  if (chosen.action === 'play') {
    const used = chosen.play;
    if (maximum) {
      const smaller = moves.filter(p => p.type === used.type && p.size === used.size && p.power < used.power)
        .sort((a, b) => a.power - b.power)[0];
      if (smaller) return { deviation: 'suboptimal', deviationDetail: `同样能压，可用更小的${TYPE_NAMES[smaller.type]}（power ${smaller.power}），你用了${TYPE_NAMES[used.type]}（power ${used.power}）。`, alternative: smaller };
      const ordinary = moves.find(p => !isBomb(p));
      if (isBomb(used) && ordinary) return { deviation: 'suboptimal', deviationDetail: '有普通牌可压，你先用了炸弹。', alternative: ordinary };
    } else {
      const larger = [...moves].sort((a, b) => b.size - a.size)[0];
      if (larger?.size > used.size) return { deviation: 'costlier', deviationDetail: `可以一次出 ${larger.size} 张，你只出了 ${used.size} 张；仅作提示，留牌也可能合理。`, alternative: larger };
    }
  }
  return { deviation: 'none', deviationDetail: chosen.action === 'pass' ? '本手过牌，未触发机械偏离条件。' : '未触发机械偏离条件。' };
}

const playKey = play => JSON.stringify([play.type, play.power, play.size,
  play.cards.map(c => c.id).sort(), play.canonical.map(c => [c.id, c.rank, c.suit]).sort()]);

// legalMoves enumerates template witnesses, not every interchangeable physical
// subset. Include a Table-validated human variant, then retain the first 30 in
// documented order: chosen, mechanical witness, reference, engine order.
export function retainMoves(moves, chosen, reference, alternative) {
  const ordered = new Map();
  for (const play of [chosen.play, alternative, reference?.play, ...moves]) {
    if (play) ordered.set(playKey(play), play);
  }
  const all = [...ordered.values()];
  return { legalMoves: clone(all.slice(0, 30)), legalMovesTotal: all.length, legalMovesTruncated: all.length > 30 };
}

export function summarize(record) {
  const decisions = record.decisions, winner = record.winner;
  return { deals: record.deals.length, completedDeals: record.deals.filter(d => d.result).length,
    status: record.status, winner, passedA: record.status === 'ended',
    result: record.status === 'ended' ? `${winner === 0 ? '你方' : '对方'}过 A 获胜`
      : record.status === 'abandoned' ? '已重开，原场未完成' : record.status === 'settlement' ? '副间结算，整场未完成' : '进行中，尚未过 A',
    totalActions: record.deals.reduce((sum, d) => sum + d.actions.length, 0), yourActions: decisions.length,
    suboptimal: decisions.filter(d => d.deviation === 'suboptimal').length,
    costlier: decisions.filter(d => d.deviation === 'costlier').length,
    bombs: decisions.filter(d => d.chosen.action === 'play' && isBomb(d.chosen.play)).length,
    passes: decisions.filter(d => d.chosen.action === 'pass').length, levels: [...record.levels] };
}

const tributeCopy = pending => {
  if (!pending) return null;
  const { hands: _hands, ...details } = pending;
  return clone(details);
};
let sequence = 0;

// Records only accepted actions. The unfinished human turn is held privately,
// captured on entry, and becomes a decision only once play/pass succeeds.
export class MatchRecorder {
  constructor(match, { now = () => performance.now(), dateNow = () => new Date().toISOString(),
    referenceOptions, onChange = () => {} } = {}) {
    this.match = match;
    this.now = now; this.dateNow = dateNow; this.referenceOptions = referenceOptions; this.onChange = onChange;
    this.previousHumanEnd = now(); this.pending = null; this.step = 0;
    const startedAt = dateNow();
    this.data = { id: `match-${startedAt}-${++sequence}`, appVersion: APP_VERSION, ruleVersion: RULE_VERSION,
      startedAt, updatedAt: startedAt, endedAt: null, status: match.phase, winner: null,
      levels: [...match.levels], deals: [], decisions: [], summary: null };
    this.addDeal(null);
    this.sync(false);
  }
  addDeal(tribute) {
    const m = this.match;
    this.data.deals.push({ deal: m.dealNumber, level: m.playedLevel, leadSeat: m.table.leadSeat,
      levelsBefore: [...m.levels], tribute, nextTribute: null, result: null, upgrade: null, actions: [] });
  }
  beginTurn() {
    const m = this.match, t = m.table;
    if (this.pending || m.phase !== 'playing' || t.turnSeat !== 0 || t.ended || t.unresolved) return;
    this.pending = { deal: m.dealNumber, round: t.roundNumber, step: this.step + 1,
      dealStep: this.data.deals.at(-1).actions.length + 1, level: t.level,
      handBefore: t.hands[0].map(cardCopy), countsBefore: [1, 2, 3].map(seat => ({ seat, count: t.hands[seat].length })),
      maximum: t.trick.maximum ? { seat: t.trick.maximum.seat, ...snapshotPlay(t.trick.maximum.cards, t.trick.maximum.play) } : null,
      legalMoves: legalMoves(t.hands[0], t.level, t.trick.maximum?.play || null).map(m => snapshotPlay(m.cards, m.play)),
      reference: referenceFor(t, this.referenceOptions) };
  }
  sync(notify = true) {
    const before = JSON.stringify(this.data), m = this.match, d = this.data.deals.at(-1);
    if (m.settlement) {
      const s = m.settlement;
      d.result = [...s.result];
      d.upgrade = { winner: s.winner, steps: s.steps, beforeLevels: [...s.beforeLevels], levels: [...s.levels], passedA: s.passedA, aMessage: s.aMessage };
      d.nextTribute = tributeCopy(m.pending);
    }
    this.data.status = m.phase; this.data.winner = m.winner; this.data.levels = [...m.levels];
    if (m.phase === 'ended') this.data.endedAt ||= this.dateNow();
    this.data.summary = summarize(this.data);
    this.beginTurn();
    if (notify && JSON.stringify(this.data) !== before) this.publish();
  }
  publish() {
    this.data.updatedAt = this.dateNow(); this.data.summary = summarize(this.data);
    this.onChange(this.data);
  }
  act(seat, action, cards, declaration, reason) {
    this.beginTurn();
    const t = this.match.table, round = t.roundNumber, deal = this.match.dealNumber;
    const result = action === 'pass' ? this.match.pass(seat) : this.match.play(seat, cards, declaration);
    if (!result.ok) return result;
    const physical = action === 'play' ? cards.map(cardCopy) : [];
    this.step += 1;
    const chosen = action === 'pass' ? { action } : { action, play: snapshotPlay(physical, result.play) };
    const d = this.data.deals.at(-1);
    d.actions.push({ deal, round, step: this.step, dealStep: d.actions.length + 1, seat, action,
      type: chosen.play?.type || null, size: chosen.play?.size || 0, cards: physical, play: chosen.play || null,
      reason: seat === 0 ? null : reason || 'AI 未提供理由。' });
    if (seat === 0) {
      const p = this.pending;
      const { alternative = null, ...classification } = classifyDeviation({ ...p, chosen });
      this.data.decisions.push({ ...p, ...retainMoves(p.legalMoves, chosen, p.reference, alternative), chosen,
        ...classification, deviationAlternative: alternative ? clone(alternative) : null,
        elapsedMs: Math.max(0, Math.round(this.now() - this.previousHumanEnd)) });
      this.previousHumanEnd = this.now(); this.pending = null;
    }
    this.sync(false); this.publish();
    return result;
  }
  play(seat, cards, declaration = null, reason = null) { return this.act(seat, 'play', cards, declaration, reason); }
  pass(seat, reason = null) { return this.act(seat, 'pass', null, null, reason); }
  returnTribute(id) { const r = this.match.returnTribute(id); if (r.ok) this.sync(); return r; }
  nextDeal() {
    const tribute = tributeCopy(this.match.pending);
    const r = this.match.nextDeal();
    if (r.ok) { this.addDeal(tribute); this.sync(false); this.publish(); }
    return r;
  }
  abandon() {
    if (this.data.status === 'ended' || !this.data.summary.totalActions) return;
    this.data.status = 'abandoned'; this.data.endedAt = this.dateNow(); this.pending = null; this.publish();
  }
}
