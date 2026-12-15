import { assertLevel, cardsError, deal } from './cards.js';
import { identify, interpretationKey, invalidReason } from './identify.js';
import { compare } from './compare.js';
import { legalMoves } from './moves.js';

const fail = (code, message, extra = {}) => ({ ok: false, code, message, ...extra });
export const partnerOf = seat => (seat + 2) % 4;

export class Table {
  // Seats 0 → 1 → 2 → 3 are counterclockwise: bottom, right, top, left.
  // The caller explicitly selects the initial lead; there is no tribute logic.
  constructor({ hands = deal(), level = '2', leadSeat = 0 } = {}) {
    assertLevel(level);
    if (!Array.isArray(hands) || hands.length !== 4 || hands.some(h => !Array.isArray(h) || !h.length)) throw new Error('需要四家非空手牌。');
    const error = cardsError(hands.flat());
    if (error) throw new Error(error);
    if (!Number.isInteger(leadSeat) || leadSeat < 0 || leadSeat > 3) throw new Error('领出座位无效。');
    this.hands = hands.map(hand => hand.map(card => ({ ...card })));
    this.level = level;
    this.leadSeat = leadSeat;
    this.turnSeat = leadSeat;
    this.finishOrder = [];
    this.ended = false;
    this.result = null;
    this.unresolved = null;
    this.history = [];
    this.roundNumber = 1;
    this.trick = this.newTrick(leadSeat);
  }

  newTrick(leadSeat) { return { leadSeat, maximum: null, lastSeat: null, passed: [], awaiting: [], records: [] }; }
  activeSeats() { return [0, 1, 2, 3].filter(seat => this.hands[seat].length); }
  nextSeat(seat) {
    for (let step = 1; step <= 4; step += 1) if (this.hands[(seat + step) % 4].length) return (seat + step) % 4;
    return null;
  }
  checkTurn(seat) {
    if (this.ended) return fail('ENDED', '本副已结束。');
    if (this.unresolved) return fail('UNRESOLVED_RULE', this.unresolved);
    if (seat !== this.turnSeat) return fail('NOT_YOUR_TURN', '尚未轮到你出牌。');
    return null;
  }
  hints(seat) {
    return this.checkTurn(seat) ? [] : legalMoves(this.hands[seat], this.level, this.trick.maximum?.play || null);
  }

  play(seat, cards, declaration = null) {
    const turnError = this.checkTurn(seat);
    if (turnError) return turnError;
    if (!Array.isArray(cards) || !cards.length) return fail('INVALID_PATTERN', '牌型不成立：请选择至少一张牌。');
    const owned = this.hands[seat];
    if (new Set(cards.map(c => c?.id)).size !== cards.length || cards.some(c => !owned.some(h => h.id === c?.id && h.rank === c.rank && h.suit === c.suit))) {
      return fail('NOT_IN_HAND', '你手里没有这些牌：实体 id、牌面不匹配，或重复使用了同一张牌。');
    }
    const options = identify(cards, this.level);
    if (!options.length) return fail('INVALID_PATTERN', invalidReason(cards, this.level));
    let chosen;
    if (declaration) {
      let key;
      try { key = interpretationKey(declaration); } catch { /* Invalid declaration is reported below. */ }
      chosen = options.find(p => interpretationKey(p) === key);
      if (!chosen) return fail('INVALID_DECLARATION', '牌型不成立：所声明的逢人配替代方案不合法。');
    }
    const maximum = this.trick.maximum;
    const available = options.filter(p => !maximum || compare(p, maximum.play, this.level) === 1);
    if ((chosen && maximum && compare(chosen, maximum.play, this.level) !== 1) || !available.length) {
      return fail('CANNOT_BEAT', '不能压过当前牌：普通牌须同牌型同张数且更大；平手由先出者保留牌权，炸弹按层级比较。');
    }
    if (!chosen && available.length > 1) return fail('CHOOSE_INTERPRETATION', '有多种合法解释，请先选择牌型及逢人配替代方案。', { options: available });
    chosen ||= available[0];
    const ids = new Set(cards.map(c => c.id));
    const physical = owned.filter(c => ids.has(c.id));
    this.hands[seat] = owned.filter(c => !ids.has(c.id));
    const record = { action: 'play', seat, cards: physical, play: chosen };
    this.trick.records.push(record);
    this.trick.maximum = record;
    this.trick.lastSeat = seat;
    this.trick.passed = [];
    // Finished players are removed. Only still-active responders can pass.
    this.trick.awaiting = this.activeSeats().filter(s => s !== seat);
    if (!this.hands[seat].length) this.finishOrder.push(seat);
    // R-接风-1: with only one player holding cards, end immediately, before any wind/pass.
    if (this.finishOrder.length === 3) {
      this.ended = true;
      this.result = [...this.finishOrder, ...this.activeSeats()];
      this.turnSeat = null;
      this.history.push(this.trick);
      return { ok: true, ended: true, result: [...this.result], play: chosen };
    }
    this.turnSeat = this.nextSeat(seat);
    return { ok: true, play: chosen, roundEnded: false };
  }

  pass(seat) {
    const turnError = this.checkTurn(seat);
    if (turnError) return turnError;
    if (!this.trick.maximum) return fail('LEAD_CANNOT_PASS', '本圈由你领出，必须先出牌，不能过牌。');
    this.trick.records.push({ action: 'pass', seat });
    this.trick.passed.push(seat);
    this.trick.awaiting = this.trick.awaiting.filter(s => s !== seat);
    if (this.trick.awaiting.length) {
      this.turnSeat = this.nextSeat(seat);
      return { ok: true, roundEnded: false };
    }
    const last = this.trick.lastSeat;
    const partner = partnerOf(last);
    // R-接风-1: an active partner receives the wind first; otherwise use the
    // finisher's next active seat in counterclockwise order (including double-down).
    const nextLead = this.hands[last].length ? last
      : this.hands[partner].length ? partner : this.nextSeat(last);
    this.history.push(this.trick);
    this.leadSeat = nextLead;
    this.turnSeat = nextLead;
    this.roundNumber += 1;
    this.trick = this.newTrick(nextLead);
    return { ok: true, roundEnded: true, leadSeat: nextLead, wind: nextLead !== last };
  }
}
