import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { decide, decomposeHand, moveCost, observeTable, isBomb, AI_DELAY_MS } from '../js/ai.js';
import { Table, RANKS, TYPE_NAMES, power, deal, legalMoves, identify, compare, interpretationKey } from '../js/engine/index.js';
import { createGameView, cardsForDisplay } from '../js/game-view.js';
import { element } from '../js/content-renderer.js';
import { hands, cards } from './engine-fixtures.mjs';
import { installDocument, byId, tag } from './dom-fixture.mjs';
import { measureCardLayout } from './card-layout.mjs';
import { runTests } from './test-runner.mjs';

const tests = [], regression = [];
const test = (name, run) => tests.push([name, run]);
const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const save = (path, data) => writeFile(new URL(path, root), `${JSON.stringify(data, null, 2)}\n`);
const simulation = { seed: 0x4755414e, deals: 200, stepLimit: 600, completed: 0, unresolved: [],
  illegal: [], overStepLimit: [], steps: [], results: [], windFallbacks: [],
  decisions: 0, plays: 0, passes: 0, reasons: 0, timeouts: 0, durations: [] };
const metrics = {}, displayLayout = [];

function scenario(spec, current = '', { seat = 0, lastSeat = 3, count = 8, level = '2', type = null } = {}) {
  const [hand, top] = hands(spec, current);
  const counts = [8, 8, 8, 8]; counts[seat] = hand.length; counts[lastSeat] = count;
  return { hand, level, seat, counts, maximum: current ? { seat: lastSeat,
    play: identify(top, level).find(p => !type || p.type === type) } : null };
}
function checkDecision(observation, decision = decide(observation)) {
  assert.match(decision.reason, /[\u4e00-\u9fff]/);
  assert.ok(decision.reason.trim().length > 5);
  if (decision.action === 'pass') assert.ok(observation.maximum, '领出不能过牌');
  else {
    assert.equal(decision.action, 'play');
    assert.ok(decision.cards.length > 0);
    assert.equal(new Set(decision.cards.map(c => c.id)).size, decision.cards.length);
    for (const c of decision.cards) assert.ok(observation.hand.some(h => h.id === c.id && h.rank === c.rank && h.suit === c.suit));
    assert.ok(identify(decision.cards, observation.level).some(p => interpretationKey(p) === interpretationKey(decision.play)));
    if (observation.maximum) assert.equal(compare(decision.play, observation.maximum.play, observation.level), 1);
  }
  return decision;
}

test('§4.3 · 四席均认识对家；队友剩 >5 且自己超过两手时过牌', () => {
  for (let seat = 0; seat < 4; seat++) {
    const s = scenario('4 6 8 10 Q A SJ', '3', { seat, lastSeat: (seat + 2) % 4, count: 8 });
    const d = checkDecision(s); assert.equal(d.action, 'pass'); assert.match(d.reason, /队友/);
  }
});
test('§2.1 · 队友在出牌，但自己能直接出完或已只剩两组时可跟', () => {
  for (const spec of ['8 8', '8 8 10 10']) {
    const s = scenario(spec, '6 6', { lastSeat: 2 });
    const d = checkDecision(s); assert.equal(d.action, 'play'); assert.equal(d.play.type, 'pair');
    assert.equal(d.play.power, 8); assert.match(d.reason, /出完|接近出完/);
  }
});
test('§4.4 · 对手剩 2 张，普通牌能压时必须压；只有炸弹也要拦截', () => {
  for (const [spec, top, type] of [['6 6 9 J A', '5 5', 'pair'], ['4 4 4 4 7 9 J', 'BJ', 'bomb']]) {
    const d = checkDecision(scenario(spec, top, { count: 2 }));
    assert.equal(d.action, 'play'); assert.equal(d.play.type, type); assert.match(d.reason, /只剩 2 张/);
  }
});
test('§2.1 · 对手即将走完但没有任何能压的牌，只能合法过牌', () => {
  const d = checkDecision(scenario('3 9', 'SJ SJ BJ BJ', { count: 2 }));
  assert.equal(d.action, 'pass'); assert.match(d.reason, /没有能压过/);
});
test('§4.5 · 对手剩 6 张普通牌：四张炸/同花顺/四王均不滥用', () => {
  for (const [spec, top] of [['4 4 4 4 7 9 J', 'BJ'], ['S4 S5 S6 S7 S8 10 Q A', 'BJ'], ['SJ SJ BJ BJ 5 9 K', '8 8']]) {
    const d = checkDecision(scenario(spec, top, { count: 6 }));
    assert.ok(d.action === 'pass' || !isBomb(d.play));
    if (d.action === 'pass') assert.match(d.reason, /保留炸弹/);
  }
});
test('§2.3 · 对手剩 5 张且只有炸弹能压时允许拦截；6 张不触发', () => {
  const d = checkDecision(scenario('4 4 4 4 7 9 J', 'BJ', { count: 5 }));
  assert.equal(d.play.type, 'bomb'); assert.match(d.reason, /只剩 5 张/);
  assert.equal(checkDecision(scenario('4 4 4 4 7 9 J', 'BJ', { count: 6 })).action, 'pass');
});
test('§2.3 · 炸后余牌能一手走才触发冲刺例外；普通牌可压则优先普通牌', () => {
  const d = checkDecision(scenario('4 4 4 4 7 7', 'BJ', { count: 9 }));
  assert.equal(d.play.type, 'bomb'); assert.match(d.reason, /剩余手牌能再一手出完/);
  const normal = checkDecision(scenario('4 4 4 4 7 9 J', '3', { count: 2 }));
  assert.equal(normal.play.type, 'single');
});
test('§4.6 · 领出优先低点三连对/三同连张/顺子而非单张', () => {
  for (const [spec, type, top] of [
    ['3 3 4 4 5 5 9 Q SJ', 'tripleRun', 5], ['3 3 3 4 4 4 8 Q BJ', 'tripleLadder', 4],
    ['S3 D4 C5 H6 S7 9 Q BJ', 'straight', 7],
    ['3 3 4 4 5 5 9 9 10 10 J J Q', 'tripleRun', 5],
  ]) {
    const d = checkDecision(scenario(spec));
    assert.equal(d.play.type, type); assert.equal(d.play.power, top); assert.match(d.reason, /领出.*一次出 [56] 张/);
  }
});
test('§2.1/2.2 · 拆结构代价优先于点数，保留三同张、级牌与王', () => {
  for (const top of ['', '3']) {
    const d = checkDecision(scenario('4 4 4 7 9 J S2 SJ BJ', top));
    if (top) { assert.equal(d.play.type, 'single'); assert.equal(d.play.power, 7); }
    else { assert.equal(d.play.type, 'triple'); assert.equal(d.play.power, 4); }
  }
  const s = scenario('3 8 S2 SJ BJ');
  const d = checkDecision(s); assert.equal(d.play.type, 'single'); assert.equal(d.play.power, 3);
});
test('§2.2 · 只有完整炸弹分组时领出整组，不主动拆炸弹成单张', () => {
  const d = checkDecision(scenario('3 3 3 3 7 7 7 7'));
  assert.equal(d.play.type, 'bomb'); assert.equal(d.play.power, 3); assert.equal(d.cards.length, 4);
});
test('§4.7 · 领出和跟牌时，所有能整手出完的类型直接出完（含逢人配和炸弹）', () => {
  for (const [spec, current] of [
    ['8', '7'], ['8 8', '7 7'], ['8 8 8', '7 7 7'], ['8 8 8 9 9', '7 7 7 6 6'],
    ['8 8 9 9 10 10', '3 3 4 4 5 5'], ['8 8 8 9 9 9', '3 3 3 4 4 4'],
    ['S6 D7 C8 H9 S10', 'S3 D4 C5 H6 S7'], ['S6 S7 S8 S9 S10', 'BJ'],
    ['6 6 6 6', 'BJ'], ['SJ SJ BJ BJ', 'S2'], ['S8 H2', '7 7'],
  ]) for (const top of ['', current]) {
    const s = scenario(spec, top); const d = checkDecision(s);
    assert.equal(d.action, 'play'); assert.equal(d.cards.length, s.hand.length); assert.match(d.reason, /出完/);
  }
});
test('§2.4 · 分解覆盖每一实体且互不重叠；逢人配分组稳定、不改变输入', () => {
  for (const spec of ['3 3 4 4 5 H2 9 Q', 'S4 S5 S6 H2 H2 9 9 J SJ', '3 3 3 3 7 7 7 7']) {
    const hand = cards(spec), before = JSON.stringify(hand), groups = decomposeHand(hand, '2');
    assert.equal(new Set(groups.flatMap(g => g.cards.map(c => c.id))).size, hand.length);
    assert.equal(groups.reduce((n, g) => n + g.cards.length, 0), hand.length);
    for (const group of groups) checkDecision({ hand, level: '2', maximum: null }, { action: 'play', reason: '验证合法分组。', ...group });
    assert.deepEqual(decomposeHand([...hand].reverse(), '2'), groups);
    assert.equal(JSON.stringify(hand), before);
  }
  assert.equal(decomposeHand(cards('3 3 4 4 5 H2'), '2').length, 1);
});
test('§2.1 · 代价关系：完整多张 < 完整单张，小点 < 大点，拆组惩罚最大，炸弹极高', () => {
  const hand = cards('3 3 3 7 9 K 4 4 4 4'), groups = decomposeHand(hand, '2');
  const moves = legalMoves(hand, '2');
  const cost = (type, point) => moveCost(moves.find(m => m.play.type === type && m.play.power === point), groups, '2').cost;
  assert.ok(cost('triple', 3) < cost('single', 7));
  assert.ok(cost('single', 7) < cost('single', 9));
  assert.ok(cost('single', 13) < cost('single', 3));
  assert.ok(cost('single', 3) < cost('bomb', 4));
});
test('§2.6 · 时间预算触发后跟牌过牌、领出最小合法单张，均附原因', () => {
  for (const afterEnumeration of [false, true]) for (const top of ['', '3']) {
    const s = scenario('4 6 8 H2', top); let tick = 0;
    const d = checkDecision(s, decide(s, { now: () => afterEnumeration ? (tick++ < 3 ? 0 : 110) : tick++ * 110 }));
    assert.equal(d.timedOut, true); assert.match(d.reason, /时间预算.*退化/);
    if (top) assert.equal(d.action, 'pass');
    else { assert.equal(d.play.type, 'single'); assert.equal(d.play.power, 3); }
  }
});
test('信息边界 · 仅有自己手牌和公开信息；重复输入确定性、不读其他手牌内容', () => {
  const t = new Table({ hands: hands('3 3 4 4 5 5 9', '6 10', '8 K', 'Q A') });
  const s = observeTable(t), before = JSON.stringify(t);
  assert.deepEqual(Object.keys(s).sort(), ['counts', 'hand', 'level', 'maximum', 'seat']);
  const a = decide(s), b = decide({ ...s, hand: [...s.hand].reverse() });
  assert.equal(interpretationKey(a.play), interpretationKey(b.play)); assert.equal(a.reason, b.reason);
  assert.equal(JSON.stringify(t), before);
});

function viewFixture(factory) {
  const root = installDocument(), host = element('section'); root.append(host);
  const queue = new Map(), delays = []; let id = 0;
  const view = createGameView(host, { tableFactory: factory,
    schedule(fn, delay) { delays.push(delay); queue.set(++id, fn); return id; }, cancel(key) { queue.delete(key); } });
  return { host, view, queue, delays, get: name => byId(host, `game-${name}`),
    step() { const [key, fn] = [...queue][0] || []; assert.ok(fn, '应有一个待执行的 AI 动作'); queue.delete(key); fn(); } };
}

// Expected faces are independent of the display sorter and engine canonical order.
const displayCases = [
  { type: 'single', spec: 'HK', expected: 'K' },
  { type: 'pair', spec: 'D10 S10', expected: '10 10' },
  { type: 'triple', spec: 'D8 S8 H8', expected: '8 8 8' },
  { type: 'triplePair', spec: 'D3 SK S3 HK CK', expected: 'K K K 3 3' },
  { type: 'straight', spec: 'HK CQ S10 CJ DA', expected: '10 J Q K A' },
  { type: 'straightFlush', spec: 'SK SQ S10 S:J SA', expected: '10 J Q K A' },
  { type: 'tripleRun', spec: 'S10 S:J S:J SQ H10 DQ', expected: '10 10 J J Q Q' },
  { type: 'tripleLadder', spec: 'HQ SK DQ CK SQ HK', expected: 'Q Q Q K K K' },
  { type: 'bomb', spec: 'C10 D10 S10 H10', expected: '10 10 10 10' },
  { type: 'jokerBomb', spec: 'BJ SJ BJ SJ', expected: '小王 小王 大王 大王' },
  { type: 'straight', spec: 'S5 DA C3 S2 D4', expected: 'A 2 3 4 5', lowAce: true },
  { type: 'straightFlush', spec: 'S5 SA S3 S2 S4', expected: 'A 2 3 4 5', lowAce: true },
  { type: 'tripleRun', spec: 'S3 HA S2 D3 SA D2', expected: 'A A 2 2 3 3', lowAce: true },
  { type: 'tripleLadder', spec: 'S2 DA D2 SA C2 CA', expected: 'A A A 2 2 2', lowAce: true },
  { type: 'tripleRun', spec: 'S6 H4 D5 S4 D6 H5', expected: '4 4 5 5 6 6' },
  { type: 'tripleRun', spec: 'SA HK DQ DA SK SQ', expected: 'Q Q K K A A' },
  { type: 'triplePair', spec: 'DQ S3 CQ H3 D3', expected: '3 3 3 Q Q' },
  { type: 'straightFlush', spec: 'S5 H2 S3 SA S2', expected: 'A 2 3 4 5', lowAce: true,
    substitutions: ['S4'] },
  { type: 'tripleRun', spec: 'SQ H2 S10 S:J H10 H2', expected: '10 10 J J Q Q',
    substitutions: ['HJ', 'DQ'] },
  { type: 'triplePair', spec: 'D3 SK H2 S3 CK', expected: 'K K K 3 3', substitutions: ['HK'] },
];
const visibleRanks = faces => faces.map(face => face.replace(/^[♠♥♦♣]/, ''));
const rowFaces = row => tag(row, 'span').map(node => node.textContent);
const rowIds = row => tag(row, 'span').map(node => node.getAttribute('data-card-id'));
function chooseDisplayPlay(physical, fixture, level = '2') {
  const play = identify(physical, level).find(p => p.type === fixture.type &&
    (!fixture.substitutions || p.wildUse.map(w => `${w.asSuit}${w.asRank}`).sort().join(' ') === [...fixture.substitutions].sort().join(' ')));
  assert.ok(play, `夹具应合法：${fixture.spec}`);
  return play;
}
function assertDisplayRow(row, fixture, physical, play) {
  assert.ok(row, '应渲染出牌牌面');
  const faces = rowFaces(row), ids = rowIds(row), ranks = visibleRanks(faces);
  assert.deepEqual(ranks, fixture.expected.split(' '));
  assert.deepEqual([...ids].sort(), physical.map(c => c.id).sort(), '每张实体 id 保留且只出现一次');
  if (fixture.lowAce) assert.equal(ranks[0], 'A', 'A 作 1 时首张必须为 A');
  if (fixture.type === 'tripleRun') for (let group = 0; group < 3; group++) {
    assert.equal(ranks[group * 2], ranks[group * 2 + 1], `第 ${group + 1} 对必须相邻`);
  }
  const symbols = { S: '♠', H: '♥', D: '♦', C: '♣' };
  for (const wild of play.wildUse) {
    assert.equal(faces[ids.indexOf(wild.wildId)], `${symbols[wild.asSuit]}${wild.asRank}`, '配牌仍显示声明的替代牌面');
  }
}

for (const fixture of displayCases) test(`出牌显示 · ${TYPE_NAMES[fixture.type]} ${fixture.expected}${fixture.substitutions ? '（逢人配）' : ''}：选牌/最大牌/最近动作同序、状态无副作用`, () => {
  const t = new Table({ hands: hands(`${fixture.spec} S6`, 'C7', 'C8', 'C9') });
  const physical = t.hands[0].slice(0, -1), sourceIds = physical.map(c => c.id);
  const play = chooseDisplayPlay(physical, fixture);
  const control = new Table({ hands: t.hands }), before = JSON.stringify(t);
  const v = viewFixture(() => t);
  try {
    const handIds = () => tag(v.get('hand'), 'button').map(n => n.getAttribute('data-card-id'));
    const expectedHandIds = [...t.hands[0]].sort((a, b) => power(a, t.level) - power(b, t.level) || a.id.localeCompare(b.id)).map(c => c.id);
    assert.deepEqual(handIds(), expectedHandIds, '手牌沿用 power/id 排序');
    for (const card of [...physical].reverse()) tag(v.get('hand'), 'button').find(n => n.getAttribute('data-card-id') === card.id).dispatch('click');
    const index = identify(physical, t.level).findIndex(p => interpretationKey(p) === interpretationKey(play));
    v.get('declaration').value = String(index); v.get('declaration').dispatch('change');
    assert.deepEqual(visibleRanks(v.get('selection').textContent.split('：')[1].split(' ')), fixture.expected.split(' '));
    assert.deepEqual(handIds(), expectedHandIds, '声明或选牌不得重排手牌按钮');
    assert.equal(JSON.stringify(t), before, '出牌前渲染/选牌/切换声明不修改 Table');
    assert.equal(control.play(0, physical, play).ok, true);
    v.get('play').dispatch('click');
    assert.deepEqual(t, control, 'UI 出牌的完整状态必须与未经渲染的 Table.play 完全一致');
    assert.deepEqual(t.trick.maximum.cards.map(c => c.id), sourceIds, '出牌记录保持原始手牌 id 序列');
    assert.deepEqual(physical.map(c => c.id), sourceIds, '不改变调用方数组');
    for (const name of ['played-cards', 'action-cards-0']) assertDisplayRow(v.get(name), fixture, physical, play);
    assert.deepEqual(rowFaces(v.get('played-cards')), rowFaces(v.get('action-cards-0')));
    const afterPlay = JSON.stringify(t);
    for (const checked of [false, true]) {
      v.get('ai-thoughts').checked = checked; v.get('ai-thoughts').dispatch('change');
      assert.equal(JSON.stringify(t), afterPlay, '出牌后重复渲染不修改 Table、声明或牌的 id 序列');
    }
  } finally { v.view.destroy(); }
});

test('出牌显示 · 冻结源数组/实体/声明仍可排序；返回值修改不影响源对象', () => {
  function freeze(value) {
    if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
    return value;
  }
  for (const fixture of displayCases) {
    const physical = cards(fixture.spec), play = chooseDisplayPlay(physical, fixture);
    const before = JSON.stringify({ physical, play }); freeze(physical); freeze(play);
    const display = cardsForDisplay(physical, play);
    assert.deepEqual(visibleRanks(display.map(c => c.rank === 'SJ' ? '小王' : c.rank === 'BJ' ? '大王' : c.rank)), fixture.expected.split(' '));
    display.reverse(); display[0].rank = 'changed'; display[0].id = 'changed';
    assert.equal(JSON.stringify({ physical, play }), before);
  }
  const invalid = freeze(cards('D8 S3'));
  assert.deepEqual(cardsForDisplay(invalid, null), invalid, '无合法声明时保持原始选牌顺序');
});

test('出牌显示 · 切换配牌声明立即刷新替代点数，实体手牌仍为原牌面', () => {
  const v = viewFixture(() => new Table({ hands: hands('H2 H2 S6', 'C7', 'C8', 'C9') }));
  try {
    const wilds = v.view.table.hands[0].slice(0, 2), before = JSON.stringify(v.view.table);
    for (const card of wilds) tag(v.get('hand'), 'button').find(n => n.getAttribute('data-card-id') === card.id).dispatch('click');
    const options = identify(wilds, '2');
    for (const [rank, point] of [['A', 14], ['3', 3]]) {
      v.get('declaration').value = String(options.findIndex(p => p.power === point));
      v.get('declaration').dispatch('change');
      assert.deepEqual(visibleRanks(v.get('selection').textContent.split('：')[1].split(' ')), [rank, rank]);
      for (const card of wilds) assert.equal(tag(tag(v.get('hand'), 'button').find(n => n.getAttribute('data-card-id') === card.id), 'strong')[0].textContent, '♥2');
      assert.equal(JSON.stringify(v.view.table), before);
    }
  } finally { v.view.destroy(); }
});

test('出牌显示 · 手牌提示按牌型排序，点击后选中原实体与原声明', () => {
  const fixture = displayCases[6];
  const v = viewFixture(() => new Table({ hands: hands(`${fixture.spec} S6`, 'C7', 'C8', 'C9') }));
  try {
    const before = JSON.stringify(v.view.table);
    v.get('hint').dispatch('click');
    const suggestion = tag(v.get('hints'), 'button').find(n => n.textContent.startsWith('三连对'));
    assert.ok(suggestion);
    assert.deepEqual(visibleRanks(suggestion.textContent.split('：')[1].split(' ')), fixture.expected.split(' '));
    suggestion.dispatch('click');
    assert.deepEqual(visibleRanks(v.get('selection').textContent.split('：')[1].split(' ')), fixture.expected.split(' '));
    assert.equal(JSON.stringify(v.view.table), before);
    v.get('play').dispatch('click');
    assertDisplayRow(v.get('played-cards'), fixture, v.view.table.trick.maximum.cards, v.view.table.trick.maximum.play);
  } finally { v.view.destroy(); }
});

test('出牌显示 · 三个 AI 座位的实时最近动作均分组排序，过牌后移除旧牌面', () => {
  const fixture = displayCases[6];
  for (const seat of [1, 2, 3]) {
    const specs = ['C7', 'C8', 'C9', 'D6']; specs[seat] = fixture.spec;
    const v = viewFixture(() => new Table({ hands: hands(...specs), leadSeat: seat }));
    try {
      const physical = [...v.view.table.hands[seat]];
      v.step();
      assert.equal(v.view.table.trick.maximum.play.type, fixture.type);
      for (const name of ['played-cards', `action-cards-${seat}`]) assertDisplayRow(v.get(name), fixture, physical, v.view.table.trick.maximum.play);
    } finally { v.view.destroy(); }
  }
  const v = viewFixture(() => {
    const t = new Table({ hands: hands('SK', 'D3 C9', 'S4 D4', 'BJ S6'), leadSeat: 1 });
    assert.equal(t.play(1, [t.hands[1][0]]).ok, true);
    assert.equal(t.pass(2).ok, true); assert.equal(t.play(3, [t.hands[3][0]]).ok, true);
    return t;
  });
  try {
    assert.ok(v.get('action-cards-1'));
    v.get('pass').dispatch('click'); v.step();
    assert.match(v.get('action-1').textContent, /过牌/); assert.equal(v.get('action-cards-1'), undefined);
  } finally { v.view.destroy(); }
});

test('出牌显示 · 四席历史最近出牌跨圈保留排序，清圈/重开正确清理', () => {
  const fixture = displayCases[6];
  for (const seat of [0, 1, 2, 3]) {
    const specs = ['C7', 'C8', 'C9', 'D6']; specs[seat] = `${fixture.spec} S6`;
    const t = new Table({ hands: hands(...specs), leadSeat: seat });
    const physical = t.hands[seat].slice(0, -1), play = chooseDisplayPlay(physical, fixture);
    assert.equal(t.play(seat, physical, play).ok, true);
    for (let offset = 1; offset <= 3; offset++) assert.equal(t.pass((seat + offset) % 4).ok, true);
    const before = JSON.stringify(t), v = viewFixture(() => t);
    try {
      assert.equal(v.get('played-cards'), undefined);
      assertDisplayRow(v.get(`action-cards-${seat}`), fixture, physical, play);
      assert.equal(JSON.stringify(t), before, '从历史重建展示也不修改状态');
      v.get('restart').dispatch('click');
      assert.equal(v.get(`action-cards-${seat}`), undefined);
    } finally { v.view.destroy(); }
  }
});

test('出牌显示 · 320/375/1098px 六张牌仍按原 flex-wrap 换行，最大牌与四席均无横向溢出', async () => {
  const fixture = displayCases[6], views = [];
  try {
    for (const seat of [0, 1, 2, 3]) {
      const specs = ['C7', 'C8', 'C9', 'D6']; specs[seat] = `${fixture.spec} S6`;
      const t = new Table({ hands: hands(...specs), leadSeat: seat });
      const physical = t.hands[seat].slice(0, -1), play = chooseDisplayPlay(physical, fixture);
      assert.equal(t.play(seat, physical, play).ok, true);
      views.push(viewFixture(() => t));
    }
    const measured = await measureCardLayout(await read('styles.css'), views.map((v, seat) => ({ name: `seat-${seat}`, panel: v.host })), [320, 375, 1098]);
    for (const result of measured) {
      assert.ok(result.pageScrollWidth <= result.pageClientWidth, `${result.viewport}px 页面不得横向溢出`);
      assert.equal(result.plays.length, 8, '四席最近动作与四组本圈最大牌');
      for (const row of result.plays) {
        assert.equal(row.flexWrap, 'wrap'); assert.equal(row.cards.length, 6);
        assert.ok(row.scrollWidth <= row.clientWidth, `${row.id} 不能横向溢出`);
        assert.deepEqual(visibleRanks(row.cards.map(c => c.text)), fixture.expected.split(' '));
        for (const card of row.cards) assert.ok(card.box.left >= row.box.left - .02 && card.box.right <= row.box.right + .02, '每张牌留在容器内');
      }
      if (result.viewport <= 375) for (const row of result.plays.filter(r => /action-cards-[123]$/.test(r.id))) {
        assert.ok(new Set(row.cards.map(c => c.box.top)).size > 1, '手机侧席的六张牌实际换行');
      }
      displayLayout.push({ viewport: result.viewport, rows: result.plays.length, cards: result.plays.reduce((n, r) => n + r.cards.length, 0),
        pageOverflow: result.pageScrollWidth - result.pageClientWidth, flexWrap: 'wrap',
        method: 'Offline Chrome; full game-view DOM and unchanged CSS; no HTTP server' });
    }
  } finally { views.forEach(v => v.view.destroy()); }
});

test('§2.5/§3 · 思路默认开，每步 400ms、真实出牌和剩牌数/最近动作；开关不改变对局', () => {
  const v = viewFixture(() => new Table({ hands: hands('9 K', '3 3 4 4 5 5 8', '10 Q', 'J A'), leadSeat: 1 }));
  assert.equal(v.get('ai-thoughts').checked, true); assert.equal(v.get('thought-1').hidden, false);
  assert.match(v.get('limit').textContent, /当前为入门级 AI/);
  assert.match(v.host.textContent, /不记牌、不推断对手手牌、不做概率计算、不做深度搜索/);
  assert.doesNotMatch(v.host.textContent, /尚未接入|只会过牌/);
  v.step(); assert.match(v.get('action-1').textContent, /出牌 · 三连对 · 6 张/);
  assert.match(v.get('seat-1').textContent, /剩余 1 张/); assert.match(v.get('thought-1').textContent, /领出/);
  const before = JSON.stringify(v.view.table); v.get('ai-thoughts').checked = false; v.get('ai-thoughts').dispatch('change');
  for (const seat of [1, 2, 3]) assert.equal(v.get(`thought-${seat}`).hidden, true);
  assert.equal(JSON.stringify(v.view.table), before);
  v.step(); assert.equal(v.get('thought-2').hidden, true); assert.match(v.get('action-2').textContent, /过牌/);
  v.get('ai-thoughts').checked = true; v.get('ai-thoughts').dispatch('change');
  assert.match(v.get('thought-2').textContent, /过牌/); assert.equal(v.get('thought-2').hidden, false);
  assert.ok(v.delays.every(ms => ms >= 300 && ms <= 500)); assert.equal(AI_DELAY_MS, 400);
  v.view.destroy();
});
test('§3 · 人类出完后正常接风，AI 继续领出；最近动作跨圈仍保留', () => {
  const v = viewFixture(() => {
    const t = new Table({ hands: hands('BJ', '5 9', '6 6 8', '7 10') });
    assert.equal(t.play(0, t.hands[0]).ok, true); return t;
  });
  v.step(); v.step(); v.step();
  assert.equal(v.view.table.leadSeat, 2); assert.equal(v.view.table.trick.maximum, null);
  for (const seat of [1, 2, 3]) assert.match(v.get(`action-${seat}`).textContent, /过牌/);
  v.step(); assert.equal(v.view.table.trick.maximum.seat, 2);
  assert.equal(v.view.table.trick.maximum.play.type, 'pair'); v.view.destroy();
});
test('§3/G4 · 三人出完显示双方游数及升级结算，不再安排 AI；重开清空结果', () => {
  const v = viewFixture(() => {
    const t = new Table({ hands: hands('3', '4', '5', '6 9') }); t.play(0, t.hands[0]); return t;
  });
  v.step(); assert.equal(v.get('result').hidden, true); v.step();
  assert.equal(v.view.table.ended, true); assert.equal(v.queue.size, 0); assert.equal(v.get('result').hidden, false);
  assert.match(v.get('result').textContent, /你与队友.*你：上游.*对家（队友）：三游.*对方.*右侧对手：二游.*左侧对手：下游.*你方升 2 级：2 → 4/);
  assert.doesNotMatch(v.get('result').textContent, /将在下一版本加入/);
  assert.match(v.get('seat-3').textContent, /下游/);
  v.get('restart').dispatch('click'); assert.equal(v.get('result').hidden, true); assert.equal(v.get('result').textContent, '');
  v.view.destroy();
});
test('§3 · 重新发牌/销毁取消旧回调，迟到回调也不得串局，思路偏好保持', () => {
  const v = viewFixture(() => new Table({ hands: hands('9 K', '3 5', '8 Q', 'J A'), leadSeat: 1 }));
  const stale = [...v.queue.values()][0];
  v.get('ai-thoughts').checked = false; v.get('ai-thoughts').dispatch('change');
  v.get('restart').dispatch('click'); const before = JSON.stringify(v.view.table);
  assert.equal(v.queue.size, 1); stale(); assert.equal(JSON.stringify(v.view.table), before);
  assert.equal(v.get('ai-thoughts').checked, false);
  const late = [...v.queue.values()][0]; v.view.destroy(); assert.equal(v.queue.size, 0);
  late(); assert.equal(JSON.stringify(v.view.table), before);
});
test('原未决边界 · 已按 R-接风-1 裁决：同队均出完后下家接风，AI 调度继续至完整终局', () => {
  const v = viewFixture(() => {
    const t = new Table({ hands: hands('3', '4 10', 'BJ', '6 Q') });
    t.play(0, t.hands[0]); t.pass(1); t.play(2, t.hands[2]); return t;
  });
  v.step(); v.step(); assert.equal(v.view.table.unresolved, null); assert.equal(v.view.table.ended, false);
  assert.equal(v.view.table.turnSeat, 3); assert.equal(v.view.table.leadSeat, 3);
  assert.equal(v.view.table.trick.maximum, null); assert.equal(v.queue.size, 1);
  assert.doesNotMatch(v.get('status').textContent, /规则待确认/);
  v.step(); assert.equal(v.view.table.trick.maximum.seat, 3);
  for (let step = 0; step < 20 && !v.view.table.ended; step++) v.step();
  assert.equal(v.view.table.ended, true); assert.deepEqual(v.view.table.result, [0, 2, 3, 1]);
  assert.equal(v.queue.size, 0); assert.equal(v.get('result').hidden, false); v.view.destroy();
});

test('§4.1 · 200 副完整随机发牌，逐步经 identify/compare/Table 校验：零非法牌', async () => {
  let seed = simulation.seed;
  for (let game = 0; game < simulation.deals; game++) {
    const dealSeed = seed;
    const hand = deal(limit => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % limit; });
    const t = new Table({ hands: hand, level: RANKS[game % RANKS.length], leadSeat: game % 4 });
    const used = new Set(); let step = 0;
    for (; step < simulation.stepLimit && !t.ended && !t.unresolved; step++) {
      const s = observeTable(t), started = performance.now(), d = decide(s);
      const elapsed = performance.now() - started;
      simulation.durations.push(elapsed); simulation.decisions++; simulation.timeouts += Number(d.timedOut);
      try {
        checkDecision(s, d); simulation.reasons++;
        const last = t.trick.lastSeat;
        const r = d.action === 'pass' ? t.pass(s.seat) : t.play(s.seat, d.cards, d.play);
        assert.equal(r.ok, true, r.message);
        if (r.wind && t.hands[(last + 2) % 4].length === 0) {
          simulation.windFallbacks.push({ game, step, lastSeat: last, leadSeat: r.leadSeat });
        }
        if (d.action === 'play') {
          simulation.plays++;
          for (const c of d.cards) { assert.equal(used.has(c.id), false); used.add(c.id); }
        } else simulation.passes++;
        assert.equal(used.size + t.hands.flat().length, 108);
      } catch (error) { simulation.illegal.push({ game, step, dealSeed, error: error.message, decision: d }); break; }
    }
    simulation.steps.push(step);
    if (t.ended) {
      assert.equal(t.finishOrder.length, 3); assert.equal(t.result.length, 4);
      assert.deepEqual([...t.result].sort(), [0, 1, 2, 3], '四席须全部出现，无空缺、无重复');
      assert.deepEqual(t.result.slice(0, 3), t.finishOrder);
      assert.ok(t.finishOrder.every(seat => t.hands[seat].length === 0));
      assert.deepEqual(t.activeSeats(), [t.result[3]]); assert.equal(t.turnSeat, null);
      simulation.results.push({ game, dealSeed, level: t.level, steps: step,
        result: [...t.result], finishOrder: [...t.finishOrder], remaining: t.hands.map(h => h.length) });
      simulation.completed++;
    } else if (t.unresolved) simulation.unresolved.push({ game, dealSeed, level: t.level, step,
      finishOrder: t.finishOrder, remaining: t.hands.map(h => h.length), message: t.unresolved,
      lastTrick: t.trick.records });
    else if (step >= simulation.stepLimit) simulation.overStepLimit.push(game);
    if ((game + 1) % 50 === 0) console.log(`模拟 ${game + 1}/200 · 正常结束 ${simulation.completed} · 规则未决 ${simulation.unresolved.length}`);
  }
  const sorted = [...simulation.durations].sort((a, b) => a - b);
  Object.assign(metrics, { samples: sorted.length, meanMs: sorted.reduce((a, b) => a + b, 0) / sorted.length,
    p50Ms: sorted[Math.floor(sorted.length * .5)], p95Ms: sorted[Math.floor(sorted.length * .95)],
    p99Ms: sorted[Math.floor(sorted.length * .99)], maxMs: sorted.at(-1), over200Ms: sorted.filter(ms => ms > 200).length,
    timeoutFallbacks: simulation.timeouts, maxSteps: Math.max(...simulation.steps) });
  const { durations, ...summary } = simulation;
  await save('evidence/g3-simulation.json', { ...summary, metrics, engineUnmodified: true,
    engineChanges: [], ruleAdjudication: 'R-接风-1（此前业务方核定，本轮原样保留）' });
  assert.equal(simulation.illegal.length, 0, JSON.stringify(simulation.illegal[0]));
});
test('§4.2 · R-接风-1 后 200 副均在 600 步内三人出完，四席结果完整且无未决', () => {
  assert.equal(simulation.overStepLimit.length, 0);
  assert.equal(simulation.unresolved.length, 0, JSON.stringify(simulation.unresolved[0]));
  assert.equal(simulation.completed, 200,
    `${simulation.completed}/200 正常结束，详见 evidence/g3-simulation.json`);
  assert.equal(simulation.results.length, 200); assert.equal(new Set(simulation.results.map(r => r.game)).size, 200);
});
test('R-接风-1 · 原 50 副未决局以相同发牌种子重跑，均经下家接风正常结束', async () => {
  const prior = JSON.parse(await read('tests/evidence/r-jiefeng-1-before-g3-simulation.json'));
  assert.equal(simulation.seed, prior.seed); assert.equal(simulation.deals, prior.deals);
  assert.equal(prior.unresolved.length, 50);
  for (const old of prior.unresolved) {
    const result = simulation.results.find(r => r.game === old.game);
    assert.ok(result, `原未决局 ${old.game} 须正常结束`);
    assert.equal(result.dealSeed, old.dealSeed); assert.equal(result.level, old.level);
    assert.ok(simulation.windFallbacks.some(r => r.game === old.game));
  }
});
test('§4.8 · 所有随机局决策（出牌/过牌）理由均为非空中文', () => {
  assert.ok(simulation.plays > 0 && simulation.passes > 0);
  assert.equal(simulation.reasons, simulation.decisions);
});
test('§4.9 · 每一步实测耗时 ≤200ms（含枚举/分解，不含400ms刻意延迟）', () => {
  assert.ok(metrics.samples > 10000); assert.equal(metrics.over200Ms, 0, JSON.stringify(metrics));
});
test('硬边界 · 保留 R-接风-1 裁决；其余引擎、AI 与 TASK 未改，本轮仅放行显示层', async () => {
  const baseline = JSON.parse(await read('tests/evidence/g3-source-before.json'));
  for (const path of Object.keys(baseline).filter(p => p.startsWith('js/engine/') && p !== 'js/engine/table.js')) {
    assert.equal(createHash('sha256').update(await read(path)).digest('hex'), baseline[path], path);
  }
  const before = JSON.parse(await read('tests/evidence/r-jiefeng-1-source-before.json'));
  for (const path of Object.keys(before.files).filter(p => p.startsWith('js/') && !['js/engine/table.js', 'js/game-view.js', 'js/app.js'].includes(p))) {
    assert.equal(createHash('sha256').update(await read(path)).digest('hex'), before.files[path], path);
  }
  assert.equal(createHash('sha256').update(await read(`../${before.task.path}`)).digest('hex'), before.task.sha256);
});
test('出牌显示边界 / G4 · 全部引擎和 AI 哈希不变，仅放行多副界面、样式、文档及旧占位测试', async () => {
  const before = JSON.parse(await read('tests/evidence/display-sort-source-before.json'));
  // G4 explicitly replaces the old next-version notice and adds match UI/styles.
  // G5 adds the review route in app.js; all engine/AI checks remain intact.
  // Keep the historical baseline; never regenerate it to conceal source changes.
  const allowed = new Set(['js/game-view.js', 'tests/run-g3.mjs', 'tests/card-layout.mjs', 'RECEIPT.md',
    'tests/run-g2.mjs', 'styles.css', 'index.html', 'package.json', 'README.md', 'js/app.js']);
  const unchanged = [], changed = [];
  for (const [path, hash] of Object.entries(before)) {
    const after = createHash('sha256').update(await read(path)).digest('hex');
    (after === hash ? unchanged : changed).push(path);
    if (!allowed.has(path)) assert.equal(after, hash, path);
  }
  await save('tests/evidence/g4-legacy-scope-comparison.json', { allowed: [...allowed], unchanged, changed,
    engineUnmodified: true, aiUnmodified: true, cssUnmodified: !changed.includes('styles.css') });
});
test('§4.10 · 指定 Node 重跑 G0 55 / G1 99 / G2 23 项，全部通过', async () => {
  for (const [stage, total] of [['g0', 55], ['g1', 99], ['g2', 23]]) {
    const r = spawnSync(process.execPath, [`tests/run-${stage}.mjs`], { cwd: root, encoding: 'utf8', timeout: 120000 });
    const report = JSON.parse(await read(`evidence/${stage}-results.json`));
    regression.push({ stage, exitCode: r.status, passed: report.passed, total: report.total, passedCount: report.passedCount,
      completedAt: report.completedAt });
    assert.equal(r.status, 0, `${r.error || ''}\n${r.stdout}\n${r.stderr}`);
    assert.equal(report.passed, true); assert.equal(report.total, total); assert.equal(report.passedCount, total);
    console.log(`回归 ${stage.toUpperCase()} ${report.passedCount}/${report.total}`);
  }
});
test('§4.10 · Poker-Lab 全目录与出牌显示修复开工前逐文件哈希一致', () => {
  const r = spawnSync('python3', ['-B', 'tests/snapshot-poker.py', '--compare', 'tests/evidence/display-sort-poker-before.json',
    '--after', 'tests/evidence/display-sort-poker-after.json', '--report', 'tests/evidence/display-sort-poker-comparison.json'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const report = JSON.parse(r.stdout); assert.equal(report.unchanged, true);
  assert.equal(report.beforeEntriesSha256, report.afterEntriesSha256);
});

await runTests('g3', tests, { coverage: 'TASK 第四节 1–10；十种牌型显示排序、A 低端/级牌/配牌、三连对分组、原数组和 Table 不变、四席与换行；实际 Table 200 副、R-接风-1 与原 50 副重放、回归与全目录哈希',
  metrics, regression, displayLayout, aiModelCalls: 0 });
