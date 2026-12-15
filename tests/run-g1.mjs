import assert from 'node:assert/strict';
import { createDeck, RANKS, SUITS, deal, power, naturalPower, identify, interpretationKey, compare, INCOMPARABLE, legalMoves, Table } from '../js/engine/index.js';
import { cards, hands } from './engine-fixtures.mjs';
import { runTests } from './test-runner.mjs';
import { exhaustiveInterpretations, oracleKey } from './wildcard-oracle.mjs';

const tests = [];
const test = (name, run) => tests.push([name, run]);
const plays = (spec, level = '2') => identify(cards(spec), level);
const find = (spec, type, level = '2') => { const p = plays(spec, level).find(p => p.type === type); assert.ok(p, `${type}: ${spec}`); return p; };
const tableOf = (...specs) => new Table({ hands: hands(...specs), level: '2', leadSeat: 0 });
const send = (table, seat, index = 0) => { const r = table.play(seat, [table.hands[seat][index]]); assert.equal(r.ok, true, r.message); return r; };

test('1.6.1 · 108 张：13 种点数各 8 张，大小王各 2 张，每个牌面两实体、id 唯一', () => {
  const deck = createDeck();
  assert.equal(deck.length, 108);
  assert.equal(new Set(deck.map(c => c.id)).size, 108);
  assert.equal(new Set(deck).size, 108);
  for (const rank of RANKS) {
    assert.equal(deck.filter(c => c.rank === rank).length, 8);
    for (const suit of SUITS) assert.equal(deck.filter(c => c.rank === rank && c.suit === suit).length, 2);
  }
  for (const rank of ['SJ', 'BJ']) assert.equal(deck.filter(c => c.rank === rank && c.suit === null).length, 2);
  for (const level of RANKS) {
    assert.equal(deck.filter(c => power(c, level) === 15).length, 8);
    for (const card of deck) {
      assert.equal(card.naturalPower, naturalPower(card));
      assert.equal(power(card, level), card.rank === 'BJ' ? 17 : card.rank === 'SJ' ? 16 : card.rank === level ? 15 : naturalPower(card));
    }
  }
  const distributed = deal(limit => limit - 1);
  assert.deepEqual(distributed.map(h => h.length), [27, 27, 27, 27]);
  assert.equal(new Set(distributed.flat().map(c => c.id)).size, 108);
  assert.deepEqual(deal().map(h => h.length), [27, 27, 27, 27]);
});

const cases = {
  single: { yes: ['3', 'BJ', 'S2'], no: ['', '3 3', '3 4'] },
  pair: { yes: ['4 4', 'K K', 'S2 D2'], no: ['3 4', 'SJ SJ', '3 3 3'] },
  triple: { yes: ['6 6 6', 'A A A', 'S2 D2 C2'], no: ['3 3 4', 'SJ SJ BJ', '3 3 3 3'] },
  triplePair: { yes: ['6 6 6 7 7', 'A A A K K', 'S2 D2 C2 3 3'], no: ['6 6 6 7 8', '6 6 6 6 7', '6 6 6 SJ SJ'] },
  tripleRun: { yes: ['3 3 4 4 5 5', 'Q Q K K A A', 'A A S2 D2 3 3'], no: ['3 3 4 4 6 6', '3 3 4 4 5 5 6 6', 'SJ SJ 4 4 5 5'] },
  tripleLadder: { yes: ['3 3 3 4 4 4', 'K K K A A A', 'A A A S2 D2 C2'], no: ['3 3 3 5 5 5', '3 3 3 4 4 4 5 5 5', 'SJ SJ BJ 4 4 4'] },
  straight: { yes: ['S4 D5 C6 H7 S8', 'S10 DJ CQ HK SA', 'SA D2 C3 H4 S5'], no: ['3 4 5 6', '3 4 5 6 7 8', 'K A S2 3 4', '3 4 5 6 SJ'] },
  straightFlush: { yes: ['S4 S5 S6 S7 S8', 'D10 DJ DQ DK DA', 'CA C2 C3 C4 C5'], no: ['S4 S5 S6 S7 D8', 'S3 S4 S5 S6 S7 S8', 'SK SA S2 S3 S4', 'S3 S4 S5 S6 SJ'] },
  bomb: { yes: ['7 7 7 7', 'A A A A A', 'S2 S2 D2 D2 C2 C2'], no: ['7 7 7 8', '7 7 7', 'SJ SJ BJ BJ'] },
  // Only one four-joker multiset exists in 108 cards; three input orders verify order invariance.
  jokerBomb: { yes: ['SJ SJ BJ BJ', 'BJ SJ BJ SJ', 'BJ BJ SJ SJ'], no: ['SJ SJ BJ', 'SJ SJ BJ H2', 'SJ SJ 3 3'] },
};
for (const [type, examples] of Object.entries(cases)) {
  examples.yes.forEach((spec, i) => test(`1.6.2 · ${type} 正例 ${i + 1}: ${spec}`, () => assert.ok(plays(spec).some(p => p.type === type))));
  examples.no.forEach((spec, i) => test(`1.6.2 · ${type} 反例 ${i + 1}: ${spec || '空手'}`, () => assert.ok(!plays(spec).some(p => p.type === type))));
}

test('1.6.3 · 单逢人配凑对子：四种花色替代全部保留', () => {
  const found = plays('S9 H2').filter(p => p.type === 'pair');
  assert.equal(found.length, 4);
  assert.deepEqual(new Set(found.map(p => p.wildUse[0].asSuit)), new Set(SUITS));
  assert.ok(found.every(p => p.power === 9 && p.wildUse[0].asRank === '9'));
});
test('1.6.3 · 单逢人配凑顺子，同时保留 34567 / 45678 两种点数', () => {
  const found = plays('S4 D5 C6 S7 H2').filter(p => p.type === 'straight');
  assert.equal(found.length, 8);
  assert.deepEqual(new Set(found.map(p => p.power)), new Set([7, 8]));
});
test('1.6.3 · 单逢人配凑四张炸弹', () => {
  const found = plays('6 6 6 H2').filter(p => p.type === 'bomb');
  assert.equal(found.length, 4);
  assert.ok(found.every(p => p.power === 6 && p.size === 4));
});
test('1.6.3 · 双逢人配凑同花顺：三个顶张 × 两张实体互换，共六种', () => {
  const found = plays('S4 S5 S6 H2 H2');
  assert.equal(found.filter(p => p.type === 'straightFlush').length, 6);
  assert.equal(found.filter(p => p.type === 'straight').length, 96);
  assert.deepEqual(new Set(found.filter(p => p.type === 'straightFlush').map(p => p.power)), new Set([6, 7, 8]));
});
test('1.6.3 · 双逢人配组成任意普通对子，不能组成王对', () => {
  const found = plays('H2 H2');
  assert.equal(found.length, 13 * 16);
  assert.ok(found.every(p => p.type === 'pair' && p.power <= 15));
  assert.ok(found.every(p => p.wildUse.every(w => !['SJ', 'BJ'].includes(w.asRank))));
});
test('1.6.3 · 逢人配不能补王对、王三张或四大天王', () => {
  for (const spec of ['SJ H2', 'BJ H2 H2', 'SJ SJ BJ H2', 'SJ BJ H2 H2']) assert.deepEqual(plays(spec), []);
});
test('1.6.3 · 未替代的红桃级牌仍可当级牌，级牌单张 power 15', () => {
  const found = plays('H2');
  assert.equal(found.length, 52);
  const native = found.find(p => p.wildUse.length === 0);
  assert.equal(native.power, 15);
  assert.equal(native.canonical[0].naturalPower, 2);
});
test('1.6.3 · 双逢人配三带对保留两个不同三张点数', () => {
  const found = plays('S6 D6 S7 H2 H2').filter(p => p.type === 'triplePair');
  assert.deepEqual(new Set(found.map(p => p.power)), new Set([6, 7]));
  assert.equal(found.length, 48);
});
test('1.6.3 · 单逢人配凑三连对、三同连张与三张', () => {
  assert.equal(find('S3 D3 S4 D4 S5 H2', 'tripleRun').power, 5);
  assert.equal(find('S3 D3 C3 S4 D4 H2', 'tripleLadder').power, 4);
  assert.equal(find('S9 D9 H2', 'triple').power, 9);
});
test('1.6.3 · 可识别超过八张的炸弹：八个 7 加两逢人配', () => {
  const p = find('7 7 7 7 7 7 7 7 H2 H2', 'bomb');
  assert.equal(p.size, 10);
  assert.equal(p.power, 7);
});

for (const [type, spec, top] of [
  ['straight', 'SA D2 C3 H4 S5', 5], ['straightFlush', 'SA S2 S3 S4 S5', 5],
  ['tripleRun', 'SA DA S2 D2 S3 D3', 3], ['tripleLadder', 'SA DA CA S2 D2 C2', 2],
]) test(`1.6.4–5 · ${type}：A 作 1，级牌按自然点插带，顶张 ${top}`, () => {
  const play = find(spec, type);
  assert.equal(play.power, top);
  assert.equal(play.canonical[0].rank, 'A');
});
test('连张顶张恰好是当前级牌时仍取自然点数；A 高端与低端不绕回', () => {
  for (const type of ['straight', 'straightFlush']) assert.equal(find('S3 S4 S5 S6 S7', type, '7').power, 7);
  assert.equal(find('S5 D5 S6 D6 S7 D7', 'tripleRun', '7').power, 7);
  assert.equal(find('S6 D6 C6 S7 D7 C7', 'tripleLadder', '7').power, 7);
  assert.equal(find('S10 S:J SQ SK SA', 'straightFlush', 'A').power, 14);
});

const bomb4 = () => find('A A A A', 'bomb');
const bomb5 = () => find('3 3 3 3 3', 'bomb');
const flush = () => find('S4 S5 S6 S7 S8', 'straightFlush');
const bomb6 = () => find('3 3 3 3 3 3', 'bomb');
const kings = () => find('SJ SJ BJ BJ', 'jokerBomb');
for (const [label, a, b, expected] of [
  ['同花顺 > 五张炸', flush, bomb5, 1], ['六张炸 > 同花顺', bomb6, flush, 1],
  ['666+77 == 666+KK', () => find('6 6 6 7 7', 'triplePair'), () => find('6 6 6 K K', 'triplePair'), 0],
  ['对子 vs 单张不可比', () => find('4 4', 'pair'), () => find('3', 'single'), INCOMPARABLE],
  ['四张炸 < 五张炸', bomb4, bomb5, -1],
  ['级牌炸 > A 炸', () => find('S2 D2 C2 S2', 'bomb'), bomb4, 1],
  ['四大天王 > 十张炸', kings, () => find('7 7 7 7 7 7 7 7 H2 H2', 'bomb'), 1],
]) test(`1.6.6 · ${label}`, () => {
  assert.equal(compare(a(), b(), '2'), expected);
  assert.equal(compare(b(), a(), '2'), expected === null ? null : expected === 0 ? 0 : -expected);
});
test('1.6.6 · 六档全序、相等、普通牌不同类型/张数不可比', () => {
  const tiers = [find('BJ', 'single'), bomb4(), bomb5(), flush(), bomb6(), kings()];
  for (let i = 0; i < tiers.length; i += 1) for (let j = 0; j < tiers.length; j += 1) assert.equal(compare(tiers[i], tiers[j], '2'), Math.sign(i - j));
  for (const a of Object.keys(cases).slice(0, 7)) for (const b of Object.keys(cases).slice(0, 7)) {
    if (a !== b) assert.equal(compare(find(cases[a].yes[0], a), find(cases[b].yes[0], b), '2'), null);
  }
  assert.equal(compare({ type: 'straight', size: 5, power: 8 }, { type: 'straight', size: 6, power: 9 }, '2'), null);
});

test('1.6.7 · 领出不能过牌；连续三人过牌结束并由最后出牌者领出', () => {
  const t = tableOf('3 9', '4 10', '5 J', '6 Q');
  assert.equal(t.pass(0).code, 'LEAD_CANNOT_PASS');
  send(t, 0);
  assert.equal(t.pass(1).roundEnded, false);
  assert.equal(t.pass(2).roundEnded, false);
  assert.equal(t.pass(3).roundEnded, true);
  assert.equal(t.leadSeat, 0); assert.equal(t.turnSeat, 0);
  assert.equal(t.trick.maximum, null); assert.deepEqual(t.trick.passed, []);
  assert.deepEqual(t.trick.records, []);
  assert.equal(t.history[0].records.length, 4);
});
test('1.6.7 · 后续压牌重置连续过牌计数；已过牌者在下一次轮到时可再压', () => {
  const t = tableOf('3 9', '4 10', '5 J', '6 Q');
  send(t, 0); t.pass(1); send(t, 2);
  assert.deepEqual(t.trick.passed, []);
  t.pass(3); t.pass(0); send(t, 1, 1);
  t.pass(2); t.pass(3); assert.equal(t.pass(0).roundEnded, true);
  assert.equal(t.leadSeat, 1);
});
test('1.6.7 · 出完者移出轮转，三家均不压后搭档接风', () => {
  const t = tableOf('3', '4 10', '5 J', '6 Q');
  send(t, 0); assert.deepEqual(t.finishOrder, [0]);
  t.pass(1); t.pass(2); const r = t.pass(3);
  assert.equal(r.wind, true); assert.equal(t.leadSeat, 2); assert.equal(t.turnSeat, 2);
  send(t, 2); assert.equal(t.turnSeat, 3);
  t.pass(3); assert.equal(t.turnSeat, 1);
  assert.equal(t.pass(1).roundEnded, true); assert.equal(t.leadSeat, 2);
});
test('1.6.7 · 三人出完即结束，返回上游/二游/三游/下游四席', () => {
  const t = tableOf('3', '4', '5', '6 Q');
  send(t, 0); send(t, 1); const r = send(t, 2);
  assert.equal(r.ended, true); assert.deepEqual(r.result, [0, 1, 2, 3]);
  assert.equal(t.turnSeat, null); assert.equal(t.pass(3).code, 'ENDED');
  assert.equal(t.play(3, t.hands[3]).code, 'ENDED');
});
test('原未决接风边界 · 已按 R-接风-1 裁决：搭档也出完，由出完者下家领出', () => {
  const t = tableOf('3', '4 10', '5', '6 Q');
  send(t, 0); t.pass(1); send(t, 2); t.pass(3);
  const finishedTrick = t.trick;
  const r = t.pass(1);
  assert.equal(r.roundEnded, true); assert.equal(r.wind, true); assert.equal(r.leadSeat, 3);
  assert.equal(t.unresolved, null); assert.equal(t.ended, false);
  assert.equal(t.leadSeat, 3); assert.equal(t.turnSeat, 3);
  assert.equal(t.history[0], finishedTrick); assert.equal(finishedTrick.records.length, 5);
  assert.equal(t.trick.maximum, null); assert.deepEqual(t.trick.records, []);
  send(t, 3); t.pass(1); const ended = send(t, 3);
  assert.equal(ended.ended, true); assert.deepEqual(ended.result, [0, 2, 3, 1]);
});

// Rotate actual play sequences through every seat; no fabricated finish/hand state.
const rotatedTable = (specs, first) => new Table({
  hands: hands(...Array.from({ length: 4 }, (_, seat) => specs[(seat - first + 4) % 4])),
  level: '2', leadSeat: first,
});
test('R-接风-1 · 双下四席轮换：剩余两家过牌后，出完者的逆时针下家接风并续打', () => {
  for (let first = 0; first < 4; first++) {
    const [a, b, c, d] = Array.from({ length: 4 }, (_, offset) => (first + offset) % 4);
    const t = rotatedTable(['3', '4 10', '5', '6 Q'], first);
    send(t, a); assert.equal(t.pass(b).ok, true); send(t, c);
    assert.deepEqual(t.finishOrder, [a, c]);
    assert.equal(t.pass(d).roundEnded, false);
    const r = t.pass(b);
    assert.equal(r.ok, true); assert.equal(r.wind, true); assert.equal(r.leadSeat, d);
    assert.equal(t.turnSeat, d); assert.equal(t.leadSeat, d); assert.equal(t.roundNumber, 2);
    assert.equal(t.ended, false); assert.equal(t.result, null); assert.equal(t.unresolved, null);
    assert.equal(t.trick.maximum, null); assert.deepEqual(t.trick.awaiting, []);
    assert.deepEqual(t.trick.passed, []); assert.deepEqual(t.trick.records, []);
    assert.equal(t.pass(d).code, 'LEAD_CANNOT_PASS');
    send(t, d); assert.equal(t.turnSeat, b); assert.equal(t.pass(b).roundEnded, true);
    const end = send(t, d);
    assert.equal(end.ended, true); assert.deepEqual(end.result, [a, c, d, b]);
  }
});
test('R-接风-1 · 搭档仍在局中优先接风：四席分别覆盖上游与二游出完', () => {
  for (let first = 0; first < 4; first++) {
    const [a, b, c, d] = Array.from({ length: 4 }, (_, offset) => (first + offset) % 4);
    const upper = rotatedTable(['3', '4 10', '5 J', '6 Q'], first);
    send(upper, a); upper.pass(b); upper.pass(c);
    assert.equal(upper.pass(d).leadSeat, c); // Partner c precedes active next seat b.
    assert.equal(upper.turnSeat, c); assert.equal(upper.unresolved, null);
    send(upper, c); assert.equal(upper.turnSeat, d);

    const second = rotatedTable(['3', '4', '5 J', '6 Q'], first);
    send(second, a); send(second, b); second.pass(c);
    const r = second.pass(d);
    assert.deepEqual(second.finishOrder, [a, b]);
    assert.equal(r.wind, true); assert.equal(r.leadSeat, d); // Partner d precedes active next seat c.
    assert.equal(second.turnSeat, d); assert.equal(second.unresolved, null); assert.equal(second.ended, false);
    send(second, d); assert.equal(second.turnSeat, c); // Skip both finished seats.
  }
});
test('R-接风-1 · 只剩一人有牌立即结束：四席结果完整，不再等待过牌或接风', () => {
  for (let first = 0; first < 4; first++) {
    const [a, b, c, d] = Array.from({ length: 4 }, (_, offset) => (first + offset) % 4);
    const t = rotatedTable(['3', '4', '5', '6 Q'], first);
    send(t, a); send(t, b); const r = send(t, c);
    assert.equal(r.ended, true); assert.equal(t.ended, true); assert.equal(t.unresolved, null);
    assert.deepEqual(t.activeSeats(), [d]); assert.equal(t.hands[d].length, 2);
    assert.deepEqual(t.finishOrder, [a, b, c]); assert.deepEqual(r.result, [a, b, c, d]);
    assert.deepEqual(t.result, r.result); assert.equal(t.turnSeat, null);
    assert.equal(t.roundNumber, 1); assert.equal(t.history.length, 1); assert.equal(t.history[0].records.length, 3);
    const before = JSON.stringify(t);
    assert.equal(t.pass(d).code, 'ENDED'); assert.equal(t.play(d, [t.hands[d][0]]).code, 'ENDED');
    assert.deepEqual(t.hints(d), []); assert.equal(JSON.stringify(t), before);
  }
});
test('出牌校验无副作用：轮次、归属、重复实体、牌型、不能压过与平手', () => {
  const t = tableOf('6 8', '6 7', '3 4', '5 9');
  const before = JSON.stringify(t);
  assert.equal(t.play(1, [t.hands[1][0]]).code, 'NOT_YOUR_TURN');
  assert.equal(t.play(0, [t.hands[1][0]]).code, 'NOT_IN_HAND');
  assert.equal(t.play(0, [t.hands[0][0], t.hands[0][0]]).code, 'NOT_IN_HAND');
  assert.equal(t.play(0, [{ ...t.hands[0][0], rank: 'BJ', suit: null }]).code, 'NOT_IN_HAND');
  assert.equal(t.play(0, t.hands[0]).code, 'INVALID_PATTERN');
  assert.equal(JSON.stringify(t), before);
  send(t, 0);
  const after = JSON.stringify(t);
  assert.equal(t.play(1, [t.hands[1][0]]).code, 'CANNOT_BEAT');
  assert.equal(JSON.stringify(t), after);
  send(t, 1, 1);
});
test('逢人配声明须由调用方选择，伪造声明被拒；单牌实体不会被替代牌面污染', () => {
  const t = tableOf('H2 8', '6 7', '3 4', '5 9');
  const wild = t.hands[0][0];
  const r = t.play(0, [wild]);
  assert.equal(r.code, 'CHOOSE_INTERPRETATION'); assert.equal(r.options.length, 52);
  const asAce = r.options.find(p => p.canonical[0].rank === 'A');
  assert.equal(t.play(0, [wild], { ...asAce, power: 99 }).code, 'INVALID_DECLARATION');
  assert.equal(t.play(0, [wild], { type: 'single' }).code, 'INVALID_DECLARATION');
  assert.equal(t.play(0, [wild], asAce).ok, true);
  assert.equal(t.trick.maximum.cards[0].rank, '2');
  assert.equal(t.trick.maximum.play.canonical[0].rank, 'A');
});
test('识别不改输入、顺序无关、canonical 保留实体、无重复解释', () => {
  const hand = cards('S4 S5 S6 H2 H2');
  const before = JSON.stringify(hand);
  const result = identify(hand, '2');
  assert.equal(JSON.stringify(hand), before);
  assert.deepEqual(identify([...hand].reverse(), '2'), result);
  assert.equal(new Set(result.map(interpretationKey)).size, result.length);
  for (const p of result) assert.deepEqual(new Set(p.canonical.map(c => c.id)), new Set(hand.map(c => c.id)));
  assert.deepEqual(identify([hand[0], hand[0]], '2'), []);
});
test('提示来自引擎：十种类型均可发现，全部建议可复核，能过滤不可压与平手', () => {
  for (const [type, examples] of Object.entries(cases)) {
    const hand = cards(examples.yes[0]);
    const moves = legalMoves(hand, '2');
    assert.ok(moves.some(m => m.play.type === type), type);
    for (const move of moves) assert.ok(identify(move.cards, '2').some(p => interpretationKey(p) === interpretationKey(move.play)));
  }
  const top = find('BJ', 'single');
  const hand = cards('3 3 3 3 4 H2 H2');
  const moves = legalMoves(hand, '2', top);
  assert.ok(moves.length > 0);
  assert.ok(moves.every(m => compare(m.play, top, '2') === 1));
  assert.deepEqual(legalMoves(hand, '2', kings()), []);
});

test('逢人配完整性：独立 52^w 穷举参考器核对九组全部解释，无遗漏与多报', () => {
  for (const [spec, level] of [
    ['H2', '2'], ['S9 H2', '2'], ['S4 S5 S6 H2 H2', '2'], ['S6 D6 S7 H2 H2', '2'],
    ['SA S2 S3 H2 H2', '2'], ['SA DA S2 D2 H2 H2', '2'], ['SJ SJ BJ H2', '2'],
    ['S7 D7 C7 S7 D7 C7 H2 H2', '2'], ['HQ HQ S10 S:J SQ', 'Q'],
  ]) {
    const physical = cards(spec);
    assert.deepEqual(new Set(identify(physical, level).map(oracleKey)), exhaustiveInterpretations(physical, level), spec);
  }
});

await runTests('g1', tests, { coverage: 'TASK §1.6；每牌型至少 3 正例与 3 反例；逢人配 10 组；A 作 1 四类型；比较与 Table 流程' });
