import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { RANKS, Table, deal, identify, interpretationKey, compare, power, partnerOf } from '../js/engine/index.js';
import { Match, calculateUpgrade, upgradedLevel, tributeCard, returnChoices, prepareTribute, calculateSettlement } from '../js/match.js';
import { decide, observeTable } from '../js/ai.js';
import { createGameView } from '../js/game-view.js';
import { element } from '../js/content-renderer.js';
import { cards, hands } from './engine-fixtures.mjs';
import { installDocument, byId, tag } from './dom-fixture.mjs';
import { runTests } from './test-runner.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const save = (path, data) => writeFile(new URL(path, root), `${JSON.stringify(data, null, 2)}\n`);
const tests = [], regression = [], test = (name, run) => tests.push([name, run]);
const simulation = { seed: 0x47344c41, matches: 100, dealLimit: 30, actionLimit: 600,
  completed: 0, capped: 0, totalDeals: 0, actions: 0, maxActions: 0, illegal: [], results: [] };
const levelPairs = [['2', '2'], ['7', 'J'], ['K', 'Q']];
// Independent nine-row expectations; rotate all seats and both opponent orders.
const matrix = [
  [0, 2, 3, ['5', '5']], [0, 3, 2, ['4', '4']], [0, 4, 1, ['3', '3']],
  [1, 2, 3, ['10', 'A']], [1, 3, 2, ['9', 'K']], [1, 4, 1, ['8', 'Q']],
  [2, 2, 3, ['A', 'A']], [2, 3, 2, ['A', 'A']], [2, 4, 1, ['A', 'K']],
];
for (const [pairIndex, partnerPlace, steps, expected] of matrix) test(`§4.1 · 升级矩阵 ${levelPairs[pairIndex]}，搭档第 ${partnerPlace} 名 → +${steps}，输方不变（四席轮换）`, () => {
  for (let first = 0; first < 4; first++) for (const reverse of [false, true]) {
    const partner = partnerOf(first), rest = [0, 1, 2, 3].filter(s => s !== first && s !== partner);
    if (reverse) rest.reverse();
    const result = [first, ...rest]; result.splice(partnerPlace - 1, 0, partner);
    const levels = Object.freeze([...levelPairs[pairIndex]]), winner = first % 2;
    const actual = calculateUpgrade(Object.freeze(result), levels);
    assert.equal(actual.steps, steps); assert.equal(actual.partnerPlace, partnerPlace);
    assert.equal(actual.winner, winner); assert.equal(actual.levels[winner], expected[winner]);
    assert.equal(actual.levels[1 - winner], levels[1 - winner]);
    assert.deepEqual(actual.beforeLevels, levels); assert.deepEqual(actual.result, result);
  }
});
test('§4.2 · K +3 封顶 A，A 不再上升；逐级完整覆盖 2..10,J,Q,K,A', () => {
  assert.equal(upgradedLevel('K', 3), 'A');
  for (const steps of [1, 2, 3]) assert.equal(upgradedLevel('A', steps), 'A');
  for (let i = 0; i < RANKS.length - 1; i++) assert.equal(upgradedLevel(RANKS[i], 1), RANKS[i + 1]);
  assert.equal(calculateSettlement([0, 2, 1, 3], ['K', '2'], 'K', 0).passedA, false, '到 A 不能直接判胜');
});
for (const [spec, level, expected] of [
  ['3 K SJ BJ', '2', 'BJ'], ['H7 A K 10', '7', 'A'], ['H7 H7 Q 9', '7', 'Q'],
  ['H7 S7 A SJ', '7', 'SJ'], ['H7 D7 A K', '7', '7'],
]) test(`§4.4 · 进贡取牌 ${spec} / 打 ${level} → ${expected}`, () => {
  const hand = cards(spec), before = JSON.stringify(hand), selected = tributeCard(hand, level);
  assert.equal(selected.rank, expected); assert.ok(!(selected.rank === level && selected.suit === 'H'));
  assert.equal(JSON.stringify(hand), before, '选贡牌不得修改实体或顺序');
});

function quickTable(result = [0, 1, 2, 3], level = '2') {
  // A real three-play finish; fourth seat remains active. No fake finishOrder.
  const specs = ['3', '4', '5', '6 9'];
  const table = new Table({ hands: hands(...[0, 1, 2, 3].map(seat => specs[result.indexOf(seat)])), level, leadSeat: result[0] });
  while (!table.ended) {
    const seat = table.turnSeat, place = result.indexOf(seat);
    if (place === table.finishOrder.length) {
      const card = table.hands[seat][0], declaration = identify([card], level).find(p => p.wildUse.length === 0);
      assert.equal(table.play(seat, [card], declaration).ok, true);
    } else assert.equal(table.pass(seat).ok, true);
  }
  assert.deepEqual(table.result, result);
  return table;
}
function fixture(matchFactory = () => new Match()) {
  const root = installDocument(), host = element('section'); root.append(host);
  const queue = new Map(); let id = 0;
  const view = createGameView(host, { matchFactory,
    schedule(fn) { queue.set(++id, fn); return id; }, cancel(key) { queue.delete(key); } });
  return { view, host, queue, get: name => byId(host, `game-${name}`),
    clickReturn(rank) { const c = view.match.pending.hands[0].find(c => c.rank === rank);
      assert.ok(c, rank); tag(byId(host, 'game-return-hand'), 'button').find(b => b.getAttribute('data-card-id') === c.id).dispatch('click'); },
    step() { const [key, fn] = [...queue][0] || []; assert.ok(fn); queue.delete(key); fn(); } };
}

test('§4.3 · 级牌跟随连续赢家，副数递增，结束重复结算不重复升级', () => {
  const match = new Match({ tableFactory: () => quickTable(), dealHands: () => hands('3 8', '4 10', '5 J', '6 Q') });
  match.settle();
  assert.deepEqual(match.levels, ['4', '2']); assert.equal(match.pending.level, '4');
  const before = JSON.stringify(match); match.settle(); assert.equal(JSON.stringify(match), before);
  if (!match.ready) assert.equal(match.returnTribute(match.legalReturns[0].id).ok, true);
  assert.equal(match.nextDeal().ok, true); assert.equal(match.playedLevel, '4'); assert.equal(match.dealNumber, 2);
  assert.equal(match.levelTeam, 0); assert.equal(match.table.level, '4');
  const changed = calculateUpgrade([1, 0, 3, 2], match.levels);
  assert.deepEqual(changed.levels, ['4', '4']); assert.equal(changed.nextLevel, '4');
  const lowerWinner = calculateUpgrade([1, 0, 2, 3], ['K', '2']);
  assert.deepEqual(lowerWinner.levels, ['K', '3']); assert.equal(lowerWinner.nextLevel, '3');
});

test('§4.11 · 用户还贡必须选牌；拒绝 >10 并解释，无扣牌或推进；确认后可开始', () => {
  const v = fixture(() => new Match({ tableFactory: () => quickTable(), dealHands: () => hands('S3 S8 SK', 'D6 D9', 'D5 D10', 'S6 BJ') }));
  try {
    assert.equal(v.view.match.phase, 'settlement'); assert.equal(v.queue.size, 0);
    assert.equal(v.get('next').disabled, true); assert.equal(v.get('return-confirm').disabled, true);
    assert.equal(v.view.match.pending.exchanges[0].returned, null);
    assert.match(v.get('tribute').textContent, /左侧对手 → 你 进贡 大王/);
    const before = JSON.stringify(v.view.match);
    v.get('next').dispatch('click'); v.get('return-confirm').dispatch('click');
    assert.equal(JSON.stringify(v.view.match), before);
    v.clickReturn('K'); v.get('return-confirm').dispatch('click');
    assert.match(v.get('return-error').textContent, /自然点数.*2.*10|自然点数.*≤.*10/);
    assert.equal(JSON.stringify(v.view.match), before); assert.equal(v.queue.size, 0);
    assert.equal(v.view.match.returnTribute('not-in-hand').code, 'NOT_IN_HAND');
    v.clickReturn('8'); v.get('return-confirm').dispatch('click');
    assert.equal(v.view.match.pending.exchanges[0].returned.rank, '8');
    assert.equal(v.get('next').disabled, false); assert.equal(v.queue.size, 0);
    assert.match(v.get('tribute').textContent, /你 → 左侧对手 还贡 ♠8/);
    v.get('next').dispatch('click');
    assert.equal(v.view.match.dealNumber, 2); assert.equal(v.view.table.leadSeat, 3);
    assert.equal(v.queue.size, 1); assert.equal(v.get('tribute').hidden, true);
    assert.equal(v.get('result').hidden, true); assert.equal(v.get('next').hidden, true);
    assert.equal(v.view.table.hands[0].some(c => c.rank === 'BJ'), true);
    assert.equal(v.view.table.hands[3].some(c => c.rank === '8'), true);
    assert.match(v.get('match-meta').textContent, /第 2 副 · 当前级牌 4 · 你方等级 4 \/ 对方等级 2/);
  } finally { v.view.destroy(); }
});
test('§2.5 · 用户只有一张合法还牌时自动处理；AI 还贡自动完成且明细保留', () => {
  const v = fixture(() => new Match({ tableFactory: () => quickTable(), dealHands: () => hands('S8 SK', 'D6 D9', 'D5 D10', 'S6 BJ') }));
  try {
    assert.equal(v.view.match.ready, true); assert.equal(v.get('return-confirm'), undefined);
    assert.match(v.get('tribute').textContent, /还贡 ♠8.*唯一合法还牌，自动/);
    assert.equal(v.get('next').disabled, false);
  } finally { v.view.destroy(); }
  const ai = fixture(() => new Match({ tableFactory: () => quickTable([1, 2, 3, 0]), dealHands: () => hands('3 SJ', '4 8 K', '5 J', '6 Q') }));
  try {
    assert.equal(ai.view.match.ready, true); assert.match(ai.get('tribute').textContent, /你 → 右侧对手 进贡 小王/);
    assert.match(ai.get('tribute').textContent, /AI 自动/); assert.equal(ai.view.match.pending.leadSeat, 0);
    const before = JSON.stringify(ai.view.match); assert.equal(ai.view.match.returnTribute('fake').ok, false);
    assert.equal(JSON.stringify(ai.view.match), before);
  } finally { ai.view.destroy(); }
});

test('§3 · 重新发牌重开整场为 2:2，取消旧回调并保留思路开关，销毁不串局', () => {
  let created = 0;
  const v = fixture(() => ++created === 1
    ? new Match({ tableFactory: () => quickTable(), dealHands: () => hands('8 K', '6 9', '5 10', '6 BJ') })
    : new Match());
  v.get('ai-thoughts').checked = false; v.get('ai-thoughts').dispatch('change');
  v.get('next').dispatch('click'); const stale = [...v.queue.values()][0]; assert.ok(stale);
  v.get('restart').dispatch('click');
  assert.deepEqual(v.view.match.levels, ['2', '2']); assert.equal(v.view.match.playedLevel, '2');
  assert.equal(v.view.match.dealNumber, 1); assert.equal(v.view.match.settlement, null);
  assert.equal(v.view.match.pending, null); assert.equal(v.get('ai-thoughts').checked, false);
  assert.equal(v.get('result').hidden, true); assert.equal(v.get('tribute').hidden, true);
  assert.equal(v.queue.size, 0); const before = JSON.stringify(v.view.match); stale();
  assert.equal(JSON.stringify(v.view.match), before);
  v.view.destroy(); v.get('restart').dispatch('click'); assert.equal(JSON.stringify(v.view.match), before);
});

for (const [spec, level, expected] of [
  ['3 10 J Q K A SJ BJ', '7', ['3', '10']],
  ['S7 H7 10 K', '7', ['7', '7', '10']],
  ['Q K A SJ BJ', '2', ['Q']],
  ['S:J DJ Q Q K A', 'J', ['Q', 'Q']],
]) test(`§4.5 · 还贡限制 ${spec} / 打 ${level} → ${expected}`, () => {
  const hand = cards(spec), before = JSON.stringify(hand);
  assert.deepEqual(returnChoices(hand, level).map(c => c.rank), expected);
  assert.equal(JSON.stringify(hand), before);
});
test('§4.6 · 单下输方较差者领出：四席轮换，覆盖头游搭档三游及末游', () => {
  for (let head = 0; head < 4; head++) for (const partnerPlace of [3, 4]) {
    const partner = partnerOf(head), others = [0, 1, 2, 3].filter(s => s !== head && s !== partner);
    const result = [head, ...others]; result.splice(partnerPlace - 1, 0, partner);
    const input = hands('3 K', '4 Q', '5 J', '6 A'), before = JSON.stringify(input);
    const p = prepareTribute(input, result, '2');
    assert.equal(p.kind, 'single'); assert.equal(p.exchanges.length, 1); assert.equal(p.resisted, false);
    const donor = result[partnerPlace === 3 ? 3 : 2];
    assert.equal(p.exchanges[0].from, donor); assert.equal(p.exchanges[0].to, head);
    assert.equal(p.leadSeat, donor); assert.equal(JSON.stringify(input), before);
  }
});
test('§4.7 · 双贡较大给上游、较小给搭档；按对应方向还牌，贡给上游者领出', () => {
  const input = hands('3 8', '5 SJ', '4 9', '6 BJ'), before = JSON.stringify(input);
  const p = prepareTribute(input, [0, 2, 1, 3], '2');
  assert.equal(p.kind, 'double'); assert.equal(p.exchanges.length, 2); assert.equal(p.leadSeat, 3);
  assert.deepEqual(p.exchanges.map(e => [e.from, e.to, e.tribute.rank]), [[3, 0, 'BJ'], [1, 2, 'SJ']]);
  assert.equal(p.exchanges[0].returned, null); assert.equal(p.exchanges[1].returned.rank, '4');
  assert.ok(p.hands[1].some(c => c.rank === '4')); assert.ok(p.hands[2].some(c => c.rank === 'SJ'));
  assert.equal(new Set(p.hands.flat().map(c => c.id)).size, 8); assert.equal(JSON.stringify(input), before);
});
test('§4.7 · 双贡同点：从上游顺时针分配，四席旋转及三游/末游互换不影响方向', () => {
  for (let head = 0; head < 4; head++) for (const swapped of [false, true]) {
    const rotated = ['3 8', '5 K', '4 9', '6 K'];
    const input = hands(...[0, 1, 2, 3].map(s => rotated[(s - head + 4) % 4]));
    const donors = [(head + 1) % 4, (head + 3) % 4]; if (swapped) donors.reverse();
    const p = prepareTribute(input, [head, partnerOf(head), ...donors], '2');
    assert.equal(p.exchanges[0].from, (head + 3) % 4); assert.equal(p.exchanges[0].to, head);
    assert.equal(p.exchanges[1].from, (head + 1) % 4); assert.equal(p.exchanges[1].to, partnerOf(head));
    assert.equal(p.leadSeat, (head + 3) % 4);
  }
});
for (const [name, specs, result, resisted] of [
  ['单下两大王可抗', ['3 8', '4 9', '5 10', '6 BJ BJ'], [0, 1, 2, 3], true],
  ['单下只有一大王不可抗', ['3 8', '4 BJ', '5 10', '6 BJ'], [0, 1, 2, 3], false],
  ['双下每人一大王合计可抗', ['3 8', '4 BJ', '5 10', '6 BJ'], [0, 2, 1, 3], true],
  ['双下两大王在同一人也可抗', ['3 8', '4 BJ BJ', '5 10', '6 Q'], [0, 2, 1, 3], true],
  ['双下合计仅一大王不可抗', ['3 BJ', '4 BJ', '5 10', '6 Q'], [0, 2, 1, 3], false],
]) test(`§4.8 · 抗贡 ${name}`, () => {
  const input = hands(...specs), p = prepareTribute(input, result, '2');
  assert.equal(p.resisted, resisted);
  if (resisted) { assert.deepEqual(p.exchanges, []); assert.equal(p.leadSeat, result[0]); assert.deepEqual(p.hands, input); }
  else assert.ok(p.exchanges.length > 0);
});
for (const [name, result, levels, level, team, passed] of [
  ['打 A 头游搭档三游过 A', [0, 1, 2, 3], ['A', '5'], 'A', 0, true],
  ['打 A 头游搭档二游过 A', [0, 2, 1, 3], ['A', '5'], 'A', 0, true],
  ['打 A 头游搭档末游不过 A', [0, 1, 3, 2], ['A', '5'], 'A', 0, false],
  ['非 A 不触发且到 A 仍须再打', [0, 1, 2, 3], ['K', '5'], 'K', 0, false],
  ['打 A 另一队赢只正常升级', [1, 0, 3, 2], ['A', '5'], 'A', 0, false],
  ['双方均 A，非级牌所属队头游加三游也过 A', [1, 0, 3, 2], ['A', 'A'], 'A', 0, true],
]) test(`§4.9 · ${name}`, () => {
  const summary = calculateSettlement(result, levels, level, team);
  assert.equal(summary.passedA, passed);
  if (name.includes('末游')) { assert.equal(summary.nextLevel, 'A'); assert.match(summary.aMessage, /未过 A/); }
  if (name.includes('只正常升级')) assert.deepEqual(summary.levels, ['A', '7']);
});
test('§3 · 过 A 整场结果显示队伍与副数，停止发牌和 AI，不能再下一副', () => {
  const v = fixture(() => new Match({ tableFactory: () => quickTable([0, 1, 2, 3], 'A'), levels: ['A', '7'], levelTeam: 0,
    dealHands: () => { throw new Error('过 A 后不得再发牌'); } }));
  try {
    assert.equal(v.view.match.phase, 'ended'); assert.equal(v.view.match.winner, 0);
    assert.match(v.get('match-result').textContent, /你方过 A 获胜 · 共打 1 副/);
    assert.equal(v.get('next').hidden, true); assert.equal(v.get('tribute').hidden, true); assert.equal(v.queue.size, 0);
    const before = JSON.stringify(v.view.match); v.get('next').dispatch('click');
    assert.equal(JSON.stringify(v.view.match), before); assert.equal(v.view.match.nextDeal().ok, false);
  } finally { v.view.destroy(); }
});
test('§4.11 · 全大牌多人选最小：拒绝非最小牌，拒绝后仍须用户确认', () => {
  const v = fixture(() => new Match({ tableFactory: () => quickTable(), levels: ['8', '2'],
    dealHands: () => hands('S:J DJ Q K', '3 9', '5 10', '6 BJ') }));
  try {
    assert.equal(v.view.match.ready, false); assert.equal(v.view.match.legalReturns.length, 2);
    const before = JSON.stringify(v.view.match);
    v.clickReturn('Q'); v.get('return-confirm').dispatch('click');
    assert.match(v.get('return-error').textContent, /全手牌.*大于 10.*只能还.*最小/);
    assert.equal(JSON.stringify(v.view.match), before);
    v.clickReturn('J'); v.get('return-confirm').dispatch('click'); assert.equal(v.view.match.ready, true);
  } finally { v.view.destroy(); }
});
test('§4.11 · 多选时可主动还自然点数≤10的级牌；抗贡自动提示并禁止多余还牌', () => {
  const v = fixture(() => new Match({ tableFactory: () => quickTable(),
    dealHands: () => hands('H4 3 8 K', '6 9', '5 10', '6 BJ') }));
  try {
    assert.equal(v.get('return-confirm').disabled, true);
    v.clickReturn('4'); v.get('return-confirm').dispatch('click');
    assert.equal(v.view.match.pending.exchanges[0].returned.rank, '4');
    assert.equal(v.view.match.pending.exchanges[0].returned.suit, 'H');
  } finally { v.view.destroy(); }
  const resisted = fixture(() => new Match({ tableFactory: () => quickTable([1, 2, 3, 0]),
    dealHands: () => hands('3 BJ BJ', '4 9', '5 10', '6 Q') }));
  try {
    assert.match(resisted.get('tribute').textContent, /自动抗贡.*不进贡、不还贡/);
    assert.match(resisted.get('next-lead').textContent, /右侧对手领出/);
    assert.equal(resisted.get('return-confirm'), undefined); assert.equal(resisted.view.match.ready, true);
  } finally { resisted.view.destroy(); }
});
test('副间隔离 · 出牌/过牌/下一副乱序均拒绝，旧还贡控件不能跨重开生效', () => {
  const v = fixture(() => new Match({ tableFactory: () => quickTable(), dealHands: () => hands('3 8 K', '6 9', '5 10', '6 BJ') }));
  try {
    const oldButton = tag(v.get('return-hand'), 'button')[0], oldConfirm = v.get('return-confirm');
    oldButton.dispatch('click'); const before = JSON.stringify(v.view.match);
    assert.equal(v.view.match.play(0, []).code, 'BETWEEN_DEALS'); assert.equal(v.view.match.pass(0).code, 'BETWEEN_DEALS');
    assert.equal(v.view.match.nextDeal().code, 'RETURN_REQUIRED'); assert.equal(JSON.stringify(v.view.match), before);
    v.get('restart').dispatch('click'); const restarted = JSON.stringify(v.view.match);
    oldButton.dispatch('click'); oldConfirm.dispatch('click'); assert.equal(JSON.stringify(v.view.match), restarted);
  } finally { v.view.destroy(); }
});
test('双贡交互 · 你作为二游收到小贡仍自主选还，思路开关保留选择并归还给对应进贡者', () => {
  const v = fixture(() => new Match({ tableFactory: () => quickTable([2, 0, 1, 3]),
    dealHands: () => hands('3 8', '5 SJ', '4 9', '6 BJ') }));
  try {
    const exchanges = v.view.match.pending.exchanges;
    assert.deepEqual(exchanges.map(e => [e.from, e.to, e.tribute.rank]), [[3, 2, 'BJ'], [1, 0, 'SJ']]);
    assert.ok(exchanges[0].returned); assert.equal(exchanges[1].returned, null);
    assert.equal(v.queue.size, 0); v.clickReturn('8');
    const selected = v.get('return-selection').textContent, before = JSON.stringify(v.view.match);
    v.get('ai-thoughts').checked = false; v.get('ai-thoughts').dispatch('change');
    assert.equal(v.get('return-selection').textContent, selected); assert.equal(v.get('return-confirm').disabled, false);
    assert.equal(JSON.stringify(v.view.match), before);
    v.get('return-confirm').dispatch('click');
    assert.equal(exchanges[1].returned.rank, '8'); assert.equal(exchanges[1].returnMode, 'human');
    assert.ok(v.view.match.pending.hands[1].some(c => c.rank === '8'));
    assert.equal(v.view.match.pending.leadSeat, 3); assert.equal(v.view.match.ready, true);
  } finally { v.view.destroy(); }
});

// 业务方 G4 裁决：所有游数组合按四席旋转、输方两人互换独立构造。
function finishOrders(partnerPlace) {
  const results = [];
  for (let head = 0; head < 4; head++) for (const swapped of [false, true]) {
    const opponents = [(head + 1) % 4, (head + 3) % 4];
    if (swapped) opponents.reverse();
    const result = [head, ...opponents]; result.splice(partnerPlace - 1, 0, partnerOf(head));
    results.push(result);
  }
  return results;
}

for (let head = 0; head < 4; head++) test(`裁决 · 头游 ${head} + 末游同队：输方三游进贡及领出，头游搭档不参与贡还`, () => {
  for (const result of finishOrders(4).filter(r => r[0] === head)) {
    const input = hands('3 K', '4 Q', '5 J', '6 A'), before = JSON.stringify(input);
    const donor = result[2], partner = result[3], otherLoser = result[1];
    const match = new Match({ tableFactory: () => quickTable(result), dealHands: () => input });
    match.settle();
    const p = match.pending;
    assert.equal(match.settlement.steps, 1); assert.equal(p.kind, 'single'); assert.equal(p.resisted, false);
    assert.deepEqual(p.donors, [donor]); assert.notEqual(donor % 2, head % 2);
    assert.equal(p.exchanges.length, 1);
    const exchange = p.exchanges[0];
    assert.equal(exchange.from, donor); assert.equal(exchange.to, head); assert.equal(p.leadSeat, donor);
    assert.equal(p.exchanges.some(e => e.from === partner || e.to === partner), false);
    assert.deepEqual(p.hands[partner], input[partner], '头游搭档既不进贡，也不获得贡牌或还牌');
    assert.deepEqual(p.hands[otherLoser], input[otherLoser], '单下二游不参与贡还');
    assert.ok(input[donor].some(c => c.id === exchange.tribute.id));
    assert.ok(p.hands[head].some(c => c.id === exchange.tribute.id));
    if (!match.ready) assert.equal(match.returnTribute(match.legalReturns[0].id).ok, true);
    assert.deepEqual(p.hands[partner], input[partner]);
    assert.deepEqual(p.hands.map(h => h.length), [2, 2, 2, 2]);
    assert.deepEqual(p.hands.flat().map(c => c.id).sort(), input.flat().map(c => c.id).sort());
    assert.equal(match.nextDeal().ok, true);
    assert.equal(match.table.leadSeat, donor); assert.equal(match.table.turnSeat, donor);
    assert.deepEqual(match.table.hands[partner], input[partner]); assert.equal(JSON.stringify(input), before);
  }
});
test('裁决回归 · 头游 + 三游同队：四席轮换仍由输方下游单贡给头游并领出', () => {
  for (const result of finishOrders(3)) {
    const input = hands('3 K', '4 Q', '5 J', '6 A'), p = prepareTribute(input, result, '2');
    assert.equal(p.kind, 'single'); assert.equal(p.resisted, false);
    assert.deepEqual(p.donors, [result[3]]);
    assert.deepEqual(p.exchanges.map(e => [e.from, e.to]), [[result[3], result[0]]]);
    assert.equal(p.leadSeat, result[3]); assert.deepEqual(p.hands[result[2]], input[result[2]]);
  }
});
test('裁决回归 · 双下：四席轮换仍由输方三游、下游两人进贡，贡给头游者领出', () => {
  for (const result of finishOrders(2)) {
    const p = prepareTribute(hands('3 K', '4 Q', '5 J', '6 A'), result, '2');
    assert.equal(p.kind, 'double'); assert.equal(p.resisted, false);
    assert.deepEqual(p.donors, [result[2], result[3]]);
    assert.deepEqual(p.exchanges.map(e => e.from).sort(), [result[2], result[3]].sort());
    assert.deepEqual(p.exchanges.map(e => e.to), [result[0], result[1]]);
    assert.ok(p.exchanges.every(e => e.from % 2 !== result[0] % 2));
    assert.equal(p.leadSeat, p.exchanges.find(e => e.to === result[0]).from);
  }
});
for (const [name, rankedHands, resisted] of [
  ['三游持两大王可抗', ['3 K', '4 Q', '5 BJ BJ', '6 A'], true],
  ['头游搭档末游持两大王不可抗', ['3 K', '4 Q', '5 J', '6 BJ BJ'], false],
  ['三游与末游各一大王不可抗', ['3 K', '4 Q', '5 BJ', '6 BJ'], false],
  ['输方二游、三游各一大王不可合计抗贡', ['3 K', '4 BJ', '5 BJ', '6 A'], false],
  ['二游独持两大王也不可抗', ['3 K', '4 BJ BJ', '5 J', '6 A'], false],
]) test(`裁决 · 头游 + 末游同队抗贡：${name}（四席及输方换位）`, () => {
  for (const result of finishOrders(4)) {
    const input = hands(...[0, 1, 2, 3].map(seat => rankedHands[result.indexOf(seat)]));
    const p = prepareTribute(input, result, '2');
    assert.deepEqual(p.donors, [result[2]]); assert.equal(p.resisted, resisted);
    assert.deepEqual(p.hands[result[3]], input[result[3]], '赢方末游不参与贡还');
    if (resisted) {
      assert.deepEqual(p.exchanges, []); assert.deepEqual(p.hands, input); assert.equal(p.leadSeat, result[0]);
    } else {
      assert.deepEqual(p.exchanges.map(e => [e.from, e.to]), [[result[2], result[0]]]);
      assert.equal(p.leadSeat, result[2]);
    }
  }
});
for (const winner of [0, 1]) test(`裁决 · 双方均 A：队 ${winner} 头游 + 二/三游均过 A，与级牌来源队无关`, () => {
  for (const place of [2, 3]) for (const result of finishOrders(place).filter(r => r[0] % 2 === winner)) {
    for (const levelTeam of [0, 1]) {
      const match = new Match({ tableFactory: () => quickTable(result, 'A'), levels: ['A', 'A'], levelTeam,
        dealHands: () => { throw new Error('双方 A 过 A 后不得准备下一副'); } });
      const summary = match.settle();
      assert.equal(summary.passedA, true); assert.equal(summary.aMessage, '');
      assert.deepEqual(summary.beforeLevels, ['A', 'A']); assert.equal(match.phase, 'ended');
      assert.equal(match.winner, winner); assert.equal(match.pending, null); assert.equal(match.nextDeal().ok, false);
    }
  }
});
test('裁决 · 双方均 A：头游 + 末游仍不过 A（四席及两种级牌来源队）', () => {
  for (const result of finishOrders(4)) for (const levelTeam of [0, 1]) {
    const summary = calculateSettlement(result, ['A', 'A'], 'A', levelTeam);
    assert.equal(summary.passedA, false); assert.match(summary.aMessage, /未过 A/);
    assert.deepEqual(summary.levels, ['A', 'A']);
  }
});
for (const winner of [0, 1]) test(`裁决 · 打 A 获胜队 ${winner} 原为 Q/K：本副升到 A 仍只升级，不提前过 A`, () => {
  for (const initial of ['Q', 'K']) for (const place of [2, 3]) {
    for (const result of finishOrders(place).filter(r => r[0] % 2 === winner)) {
      const levels = ['A', 'A']; levels[winner] = initial;
      const match = new Match({ tableFactory: () => quickTable(result, 'A'), levels, levelTeam: 1 - winner,
        dealHands: () => hands('3 K', '4 Q', '5 J', '6 A') });
      const summary = match.settle();
      assert.equal(summary.passedA, false); assert.equal(summary.beforeLevels[winner], initial);
      assert.deepEqual(summary.levels, ['A', 'A']); assert.equal(summary.steps, 5 - place);
      assert.match(summary.aMessage, /本副开始前的等级不是 A.*正常规则升级/);
      assert.equal(match.phase, 'settlement'); assert.equal(match.winner, null); assert.ok(match.pending);
    }
  }
});

test('§4.10 · 100 场真实完整发牌及 G3 AI 连打，直到过 A 或 30 副，逐步校验且无死循环', async () => {
  let seed = simulation.seed;
  const randomIndex = limit => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % limit; };
  for (let game = 0; game < simulation.matches; game++) {
    const gameSeed = seed, records = [];
    const match = new Match({ dealHands: () => deal(randomIndex) });
    try {
      while (true) {
        const t = match.table, beforeLevels = [...match.levels], levelTeam = match.levelTeam;
        const previous = records.at(-1);
        assert.equal(match.playedLevel, previous ? previous.levels[previous.winner] : '2');
        assert.deepEqual(t.hands.map(h => h.length), [27, 27, 27, 27]);
        assert.equal(new Set(t.hands.flat().map(c => c.id)).size, 108);
        const used = new Set(); let steps = 0;
        for (; steps < simulation.actionLimit && !t.ended; steps++) {
          const observation = observeTable(t), decision = decide(observation);
          if (decision.action === 'play') {
            assert.ok(identify(decision.cards, t.level).some(p => interpretationKey(p) === interpretationKey(decision.play)));
            if (t.trick.maximum) assert.equal(compare(decision.play, t.trick.maximum.play, t.level), 1);
            for (const c of decision.cards) { assert.equal(used.has(c.id), false); used.add(c.id); }
          } else assert.ok(t.trick.maximum, '领出不能过');
          const r = decision.action === 'pass' ? match.pass(observation.seat) : match.play(observation.seat, decision.cards, decision.play);
          assert.equal(r.ok, true, r.message); assert.equal(t.unresolved, null);
          const remaining = t.hands.flat();
          assert.equal(remaining.length + used.size, 108);
          assert.equal(new Set([...used, ...remaining.map(c => c.id)]).size, 108, '实体全程守恒');
        }
        assert.equal(t.ended, true, `场 ${game} 副 ${match.dealNumber} 超 ${simulation.actionLimit} 步`);
        assert.deepEqual([...t.result].sort(), [0, 1, 2, 3]);
        assert.ok(t.result.slice(0, 3).every(seat => t.hands[seat].length === 0));
        assert.deepEqual(t.activeSeats(), [t.result[3]]);
        const summary = match.settlement, winner = t.result[0] % 2;
        const expectedSteps = 4 - t.result.indexOf(partnerOf(t.result[0]));
        assert.equal(summary.steps, expectedSteps); assert.equal(summary.winner, winner);
        assert.equal(match.levels[1 - winner], beforeLevels[1 - winner]);
        assert.equal(match.levels[winner], RANKS[Math.min(12, RANKS.indexOf(beforeLevels[winner]) + expectedSteps)]);
        assert.equal(summary.passedA, match.playedLevel === 'A' && beforeLevels[winner] === 'A' && expectedSteps > 1);
        if (!match.ready && match.phase === 'settlement') {
          assert.ok(match.legalReturns.length > 1, '唯一还牌应已自动处理');
          assert.equal(match.nextDeal().code, 'RETURN_REQUIRED');
          // Only the simulated human makes this decision; production never picks
          // for a human with multiple choices. AI policy itself remains unchanged.
          assert.equal(match.returnTribute(match.legalReturns[0].id).ok, true);
        }
        simulation.totalDeals++; simulation.actions += steps;
        simulation.maxActions = Math.max(simulation.maxActions, steps);
        const pending = match.pending;
        if (pending) {
          const expectedDonors = expectedSteps === 3 ? [t.result[2], t.result[3]]
            : [t.result[expectedSteps === 2 ? 3 : 2]];
          assert.deepEqual(pending.donors, expectedDonors);
          assert.ok(pending.donors.every(seat => seat % 2 !== winner));
          assert.equal(pending.leadSeat, pending.resisted ? t.result[0] : pending.exchanges[0].from);
          assert.deepEqual(pending.hands.map(h => h.length), [27, 27, 27, 27]);
          assert.equal(new Set(pending.hands.flat().map(c => c.id)).size, 108);
          for (const exchange of pending.exchanges) {
            assert.ok(exchange.returned); assert.ok(pending.hands[exchange.to].some(c => c.id === exchange.tribute.id)
              || exchange.returned.id === exchange.tribute.id);
            assert.ok(pending.hands[exchange.from].some(c => c.id === exchange.returned.id));
          }
        }
        records.push({ deal: match.dealNumber, playedLevel: match.playedLevel, levelTeam, steps,
          result: [...t.result], beforeLevels, levels: [...match.levels], winner, upgrade: summary.steps,
          passedA: summary.passedA, tribute: pending ? { kind: pending.kind, resisted: pending.resisted,
            leadSeat: pending.leadSeat, exchanges: pending.exchanges } : null });
        if (match.phase === 'ended') {
          assert.equal(match.playedLevel, 'A'); assert.ok(summary.partnerPlace < 4);
          assert.equal(match.nextDeal().ok, false); simulation.completed++; break;
        }
        if (match.dealNumber === simulation.dealLimit) { simulation.capped++; break; }
        const lead = pending.leadSeat;
        assert.equal(match.nextDeal().ok, true); assert.equal(match.table.leadSeat, lead);
        assert.equal(match.table.turnSeat, lead); assert.equal(match.phase, 'playing');
      }
      simulation.results.push({ game, seed: gameSeed, ending: match.phase === 'ended' ? 'passedA' : '30-deal-cap',
        winner: match.winner, deals: match.dealNumber, records });
    } catch (error) {
      simulation.illegal.push({ game, seed: gameSeed, deal: match.dealNumber, error: error.stack });
    }
    if ((game + 1) % 10 === 0) console.log(`G4 模拟 ${game + 1}/100 场 · 过 A ${simulation.completed} · 30 副上限 ${simulation.capped} · 异常 ${simulation.illegal.length}`);
  }
  await save('evidence/g4-simulation.json', simulation);
  assert.deepEqual(simulation.illegal, []);
  assert.equal(simulation.completed + simulation.capped, 100);
  assert.equal(simulation.results.length, 100); assert.ok(simulation.totalDeals > 100);
  assert.ok(simulation.results.every(r => r.ending === 'passedA' || r.deals === 30));
});

test('§4.12 · 硬边界：全部旧引擎及 ai.js、G0、app、progress 保持开工 SHA-256；零新依赖', async () => {
  const before = JSON.parse(await read('tests/evidence/g4-source-before.json'));
  // G5 adds review routing; the historical baseline and engine/AI checks remain.
  const allowed = new Set(['js/game-view.js', 'tests/run-g2.mjs', 'tests/run-g3.mjs', 'styles.css', 'index.html', 'package.json', 'README.md', 'RECEIPT.md', 'js/app.js']);
  const unchanged = [], changed = [];
  for (const [path, hash] of Object.entries(before)) {
    const after = createHash('sha256').update(await read(path)).digest('hex');
    (after === hash ? unchanged : changed).push(path);
    if (!allowed.has(path)) assert.equal(after, hash, path);
  }
  const pkg = JSON.parse(await read('package.json'));
  assert.deepEqual(pkg.dependencies || {}, {}); assert.deepEqual(pkg.devDependencies || {}, {});
  await save('tests/evidence/g4-scope-comparison.json', { allowed: [...allowed], unchanged, changed,
    engineUnmodified: true, aiUnmodified: true });
});
test('§4.12 · G0 55 / G1 99 / G2 23 / G3 55 回归全部通过', async () => {
  for (const [stage, count] of [['g0', 55], ['g1', 99], ['g2', 23], ['g3', 55]]) {
    const r = spawnSync(process.execPath, [`tests/run-${stage}.mjs`], { cwd: root, encoding: 'utf8', timeout: 180000 });
    const report = JSON.parse(await read(`evidence/${stage}-results.json`));
    regression.push({ stage, exitCode: r.status, passed: report.passed, total: report.total, passedCount: report.passedCount, completedAt: report.completedAt });
    assert.equal(r.status, 0, `${r.error || ''}\n${r.stdout}\n${r.stderr}`);
    assert.equal(report.total, count); assert.equal(report.passedCount, count); assert.equal(report.passed, true);
    console.log(`G4 回归 ${stage.toUpperCase()} ${count}/${count}`);
  }
});
test('§4.12 · Poker-Lab 全目录开工/收尾 SHA-256 一致（含隐藏项、目录、符号链接）', () => {
  const r = spawnSync('python3', ['-B', 'tests/snapshot-poker.py', '--compare', 'tests/evidence/g4-poker-before.json',
    '--after', 'tests/evidence/g4-poker-after.json', '--report', 'tests/evidence/g4-poker-comparison.json'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const report = JSON.parse(r.stdout); assert.equal(report.unchanged, true);
  assert.equal(report.beforeEntriesSha256, report.afterEntriesSha256);
});

await runTests('g4', tests, { coverage: 'TASK §4.1–12 与业务方 G4 裁决；原 46 项保留并修正两项错误预期；新增输方单贡、抗贡、双方 A 资格；真实用户还贡 DOM、100 场完整 AI 模拟、G0–G3 回归与全目录哈希', simulation, regression, aiModelCalls: 0 });
