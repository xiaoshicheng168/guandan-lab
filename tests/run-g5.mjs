import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Table, deal, createDeck, identify, legalMoves, interpretationKey, compare } from '../js/engine/index.js';
import { Match } from '../js/match.js';
import { decide, observeTable, isBomb } from '../js/ai.js';
import { MatchRecorder, referenceFor, snapshotPlay, classifyDeviation, summarize, clone, HONESTY } from '../js/recording.js';
import { MatchStore, MATCHES_KEY } from '../js/match-store.js';
import { exportJSON, exportMarkdown, coachReport, downloadReport, playText } from '../js/review-export.js';
import { createGameView } from '../js/game-view.js';
import { createReviewView } from '../js/review-view.js';
import { element } from '../js/content-renderer.js';
import { hands } from './engine-fixtures.mjs';
import { installDocument, memoryStorage, byId, tag, findAll } from './dom-fixture.mjs';
import { measureReviewLayout } from './review-layout.mjs';
import { runTests } from './test-runner.mjs';

const root = new URL('../', import.meta.url), tests = [], regression = [], layout = [], storageSize = {};
const test = (name, run) => tests.push([name, run]);
const read = path => readFile(new URL(path, root), 'utf8');
const save = (path, data) => writeFile(new URL(path, root), `${JSON.stringify(data, null, 2)}\n`);
const deterministic = { aiOptions: { now: () => 0 } };
const key = p => JSON.stringify([p.type, p.power, p.size, p.cards.map(c => c.id).sort(), p.canonical.map(c => [c.id, c.rank, c.suit]).sort()]);
let recorded, capRecord;
const simulation = { seed: 0x47354c41, deals: 0, actions: 0, decisions: 0 };

test('§5.1 · 完整 108 张多副模拟至过 A，每个用户决策及全部 AI 动作/结算字段齐全', async () => {
  let seed = simulation.seed, ticks = 0;
  const random = limit => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % limit; };
  const match = new Match({ dealHands: () => deal(random) });
  const r = new MatchRecorder(match, { now: () => ticks, referenceOptions: deterministic });
  let previousHumanEnd = 0, total = 0;
  while (match.phase !== 'ended' && match.dealNumber <= 30) {
    let step = 0;
    while (match.phase === 'playing' && step++ < 600) {
      const t = match.table, seat = t.turnSeat, before = clone(t);
      const d = decide(observeTable(t), { now: () => 0 });
      ticks += 137;
      const result = d.action === 'pass' ? r.pass(seat, d.reason) : r.play(seat, d.cards, d.play, d.reason);
      assert.equal(result.ok, true); total++;
      if (seat === 0) {
        const record = r.data.decisions.at(-1);
        const fields = ['deal', 'round', 'step', 'level', 'handBefore', 'countsBefore', 'maximum', 'legalMoves', 'chosen', 'reference', 'deviation', 'deviationDetail', 'elapsedMs'];
        for (const field of fields) { assert.ok(Object.hasOwn(record, field)); assert.notEqual(record[field], undefined, field); }
        function defined(v) { if (v && typeof v === 'object') for (const value of Object.values(v)) { assert.notEqual(value, undefined); defined(value); } }
        defined(record);
        assert.equal(record.deal, match.dealNumber); assert.equal(record.step, total); assert.equal(record.round, before.roundNumber);
        assert.deepEqual(record.handBefore, before.hands[0].map(({ id, rank, suit }) => ({ id, rank, suit })));
        assert.deepEqual(record.countsBefore, [1, 2, 3].map(seat => ({ seat, count: before.hands[seat].length })));
        assert.equal(record.maximum?.seat ?? null, before.trick.maximum?.seat ?? null);
        assert.equal(record.elapsedMs, ticks - previousHumanEnd); previousHumanEnd = ticks;
        assert.ok(record.reference); assert.ok(record.legalMoves.length <= 30);
      }
      const action = r.data.deals.at(-1).actions.at(-1);
      assert.equal(action.seat, seat); assert.equal(action.step, total); assert.equal(action.action, d.action);
      assert.equal(action.type, d.play?.type || null); assert.equal(action.size, d.play?.size || 0);
      if (seat !== 0) assert.equal(action.reason, d.reason);
    }
    assert.ok(match.table.ended, '每副 600 步内结束');
    assert.deepEqual(r.data.deals.at(-1).result, match.table.result);
    assert.deepEqual(r.data.deals.at(-1).upgrade.levels, match.levels);
    if (match.phase === 'ended') break;
    if (!match.ready) { ticks += 200; assert.equal(r.returnTribute(match.legalReturns[0].id).ok, true); }
    const p = match.pending;
    assert.deepEqual(r.data.deals.at(-1).nextTribute.exchanges, p.exchanges);
    assert.equal(r.data.deals.at(-1).nextTribute.resisted, p.resisted);
    const lead = p.leadSeat, tribute = clone(r.data.deals.at(-1).nextTribute);
    assert.equal(r.nextDeal().ok, true);
    assert.equal(r.data.deals.at(-1).leadSeat, lead); assert.deepEqual(r.data.deals.at(-1).tribute, tribute);
  }
  assert.equal(match.phase, 'ended'); assert.equal(r.data.winner, match.winner);
  assert.equal(r.data.summary.passedA, true); assert.equal(r.data.summary.totalActions, total);
  assert.equal(r.data.summary.deals, match.dealNumber); assert.equal(r.data.summary.yourActions, r.data.decisions.length);
  assert.ok(r.data.decisions.length >= 20); assert.equal(r.data.summary.completedDeals, match.dealNumber);
  recorded = clone(r.data);
  assert.ok(recorded.deals.length >= 11, '容量样本必须是至少 11 副、已过 A 的真实整场');
  Object.assign(simulation, { deals: match.dealNumber, actions: total, decisions: recorded.decisions.length, winner: match.winner, recordCharacters: JSON.stringify(recorded).length });
  await save('evidence/g5-simulation.json', { ...simulation, summary: recorded.summary,
    deals: recorded.deals.map(d => ({ ...d, actions: d.actions.length })) });
});

test('§5.2 · 分散抽查 20 决策，实际选择在 legalMoves 内或为 pass；所存出法逐一可识别/可压', () => {
  for (let i = 0; i < 20; i++) {
    const d = recorded.decisions[Math.floor(i * recorded.decisions.length / 20)];
    if (d.chosen.action !== 'pass') assert.ok(d.legalMoves.some(p => key(p) === key(d.chosen.play)));
    for (const p of d.legalMoves) {
      assert.ok(p.cards.every(c => d.handBefore.some(h => h.id === c.id && h.rank === c.rank && h.suit === c.suit)));
      assert.ok(identify(p.cards, d.level).some(x => interpretationKey(x) === interpretationKey(p)));
      if (d.maximum) assert.equal(compare(p, d.maximum, d.level), 1);
    }
  }
});

function context(spec, choose, lead = false, referenceOptions = deterministic) {
  const table = new Table({ hands: hands(spec, '4 9', '5 J', '6 6'), leadSeat: lead ? 0 : 3 });
  if (!lead) assert.equal(table.play(3, table.hands[3]).ok, true);
  const match = new Match({ tableFactory: () => table, dealHands: () => hands('3 8', '4 K', '5 Q', '6 A') });
  const r = new MatchRecorder(match, { referenceOptions });
  const moves = table.hints(0), selected = choose?.(moves);
  const result = selected ? r.play(0, selected.cards, selected.play) : r.pass(0);
  assert.equal(result.ok, true);
  return { record: r.data.decisions[0], data: r.data, r, match };
}
const scenarios = [];
for (const [name, spec, choose, lead, expected, text, options] of [
  ['同型更小可选未用', '7 7 A A 9', ms => ms.find(m => m.play.type === 'pair' && m.play.power === 14), false, 'suboptimal', /同样能压，可用更小的对子（power 7），你用了对子（power 14）/],
  ['有普通牌却用炸弹', '7 7 8 8 8 8 3', ms => ms.find(m => m.play.type === 'bomb'), false, 'suboptimal', /有普通牌可压，你先用了炸弹/],
  ['领出张数更少', '3 3 4 4 5 5 9', ms => ms.find(m => m.play.type === 'single'), true, 'costlier', /可以一次出 6 张，你只出了 1 张.*仅作提示/],
  ['一致/未触发', '7 7 9', ms => ms.find(m => m.play.type === 'pair'), false, 'none', /未触发机械偏离条件/],
  ['pass', '7 7 9', null, false, 'none', /本手过牌/],
  ['无参考', '7 7 9', ms => ms.find(m => m.play.type === 'pair'), false, 'reference_unavailable', /参考选择暂不可用.*对局继续/, { policy: () => { throw new Error('unavailable'); } }],
]) test(`§5.3 · ${name}：${expected} 及中文解释`, () => {
  const { record, match } = context(spec, choose, lead, options || deterministic);
  assert.equal(record.deviation, expected); assert.match(record.deviationDetail, text);
  if (expected === 'reference_unavailable') { assert.equal(record.reference, null); assert.notEqual(match.table.turnSeat, 0); }
  scenarios.push(record);
});

test('机械口径 · none 不要求与参考相同，四大天王/同花顺均算炸弹；无参考优先', () => {
  const p = scenarios[0];
  const chosen = { action: 'pass' };
  assert.equal(classifyDeviation({ ...p, chosen }).deviation, 'none');
  for (const type of ['straightFlush', 'jokerBomb']) {
    const c = { action: 'play', play: { type, power: 17, size: 5 } };
    assert.equal(classifyDeviation({ ...p, chosen: c }).deviation, 'suboptimal');
    assert.equal(classifyDeviation({ ...p, chosen: c, reference: null }).deviation, 'reference_unavailable');
  }
});
test('§5.2 · 超 30 条：完整总数、实际实体/解释、偏离依据均保留，判定不受截断影响', () => {
  const table = new Table({ hands: hands('H2 H2 S3 D3 C3 S4 D4 C4 S5 D5 C5 S6 D6 C6 S7 D7 C7 S8 D8 C8 S9 D9 C9 S10 D10 C10 A', 'J', 'Q', 'K') });
  const match = new Match({ tableFactory: () => table });
  const r = new MatchRecorder(match, { referenceOptions: deterministic });
  const all = table.hints(0); assert.ok(all.length > 30);
  const actual = all.at(-1); assert.ok(all.indexOf(actual) >= 30);
  assert.equal(r.play(0, actual.cards, actual.play).ok, true);
  const d = r.data.decisions[0];
  assert.equal(d.legalMoves.length, 30); assert.equal(d.legalMovesTruncated, true);
  const expectedTotal = new Set([...all.map(m => key(snapshotPlay(m.cards, m.play))), key(d.chosen.play), ...(d.reference?.play ? [key(d.reference.play)] : [])]).size;
  assert.equal(d.legalMovesTotal, expectedTotal); assert.equal(key(d.legalMoves[0]), key(d.chosen.play));
  assert.deepEqual(classifyDeviation({ ...d, legalMoves: all.map(m => snapshotPlay(m.cards, m.play)) }).deviation, d.deviation);
  capRecord = clone(r.data);
});
test('§5.2 · 手选等价的另一组实体，也必须出现于保存的合法出法', () => {
  const table = new Table({ hands: hands('S7 D7 C7 H7 9', '4 9', '5 J', '6 6'), leadSeat: 3 });
  table.play(3, table.hands[3]);
  const r = new MatchRecorder(new Match({ tableFactory: () => table }), { referenceOptions: deterministic });
  const selected = table.hands[0].filter(c => c.rank === '7').slice(-2);
  const play = identify(selected, '2')[0];
  assert.ok(!table.hints(0).some(m => key(snapshotPlay(m.cards, m.play)) === key(snapshotPlay(selected, play))));
  assert.equal(r.play(0, selected, play).ok, true);
  assert.ok(r.data.decisions[0].legalMoves.some(p => key(p) === key(r.data.decisions[0].chosen.play)));
});
test('§5.4 · 原 decide 的参考不改 Table、手牌、观察输入、随机源与注入洗牌种子', () => {
  let seed = 77;
  const table = new Table({ hands: deal(n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; }) });
  const before = JSON.stringify(table), handRef = table.hands[0], seedBefore = seed;
  const oldRandom = Math.random, oldCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  let randomCalls = 0, seen;
  Math.random = () => { randomCalls++; throw new Error('random access'); };
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {
    getRandomValues() { randomCalls++; throw new Error('crypto access'); }, randomUUID() { randomCalls++; throw new Error('UUID access'); },
  } });
  try {
    const reference = referenceFor(table, { ...deterministic, policy(observation, options) {
      seen = observation; assert.deepEqual(Object.keys(observation).sort(), ['counts', 'hand', 'level', 'maximum', 'seat']);
      assert.ok(Object.isFrozen(observation)); assert.ok(Object.isFrozen(observation.hand[0]));
      return decide(observation, options);
    } });
    assert.ok(reference); assert.equal(JSON.stringify(table), before); assert.equal(table.hands[0], handRef);
    assert.equal(seed, seedBefore); assert.equal(randomCalls, 0); assert.deepEqual(seen, observeTable(table, 0));
  } finally { Math.random = oldRandom; Object.defineProperty(globalThis, 'crypto', oldCrypto); }
  // The shared maximum.play in observeTable must also be detached and frozen.
  const t = new Table({ hands: hands('7 7 9', '3', '4', '6 6'), leadSeat: 3 }); t.play(3, t.hands[3]);
  const saved = JSON.stringify(t);
  assert.equal(referenceFor(t, { policy(o) { o.maximum.play.power = -1; } }), null);
  assert.equal(JSON.stringify(t), saved);
});
test('参考容错 · undefined/非法返回/领出过牌/异物牌均记录 unavailable，仍可继续下一步', () => {
  for (const policy of [() => undefined, () => ({ action: 'oops' }), () => ({ action: 'pass', reason: '非法领出过' }),
    () => ({ action: 'play', reason: '非法牌', cards: [{ id: 'fake', rank: 'A', suit: 'S' }], play: {} })]) {
    const { record } = context('3 4 9', ms => ms.find(m => m.play.type === 'single'), true, { policy });
    assert.equal(record.reference, null); assert.equal(record.deviation, 'reference_unavailable');
  }
});
test('记录隔离 · 选牌/失败不重复记，下一次轮到才重算；用时含 AI 等待', () => {
  let calls = 0, ticks = 0;
  const table = new Table({ hands: hands('3 9', '4 K', '5 Q', '6 A') });
  const r = new MatchRecorder(new Match({ tableFactory: () => table }), { now: () => ticks,
    referenceOptions: { policy(o) { calls++; return decide(o, { now: () => 0 }); } } });
  const before = JSON.stringify(r.data);
  r.sync(); r.sync(); assert.equal(calls, 1); assert.equal(r.pass(0).ok, false);
  assert.equal(r.play(0, []).ok, false); assert.equal(r.play(0, [null]).ok, false); assert.equal(JSON.stringify(r.data), before);
  ticks = 100; assert.equal(r.play(0, [table.hands[0][0]]).ok, true);
  for (const seat of [1, 2, 3]) { ticks += 400; assert.equal(r.pass(seat, '测试过牌理由').ok, true); }
  assert.equal(calls, 2); ticks += 200;
  assert.equal(r.play(0, table.hands[0]).ok, true);
  assert.deepEqual(r.data.decisions.map(d => d.elapsedMs), [100, 1400]);
  assert.deepEqual(r.data.decisions.map(d => d.step), [1, 5]);
});

test('§5.5 · JSON 格式/版本/教练说明齐全；Markdown 摘要/每副/逐点可读且不修改记录', () => {
  const before = JSON.stringify(recorded), date = '2026-11-28T12:00:00.000Z';
  const r = JSON.parse(exportJSON(recorded, date));
  assert.deepEqual(Object.keys(r), ['format', 'schemaVersion', 'appVersion', 'exportedAt', 'ruleVersion', 'coachBrief', 'summary', 'deals', 'decisions']);
  assert.equal(r.format, 'guandan-coach-report'); assert.equal(r.schemaVersion, 1); assert.equal(r.exportedAt, date);
  assert.match(r.coachBrief, /先看 suboptimal.*炸弹.*再看 costlier/);
  assert.match(r.coachBrief, /机械比较/); assert.match(r.coachBrief, /不要依据单场判断水平/);
  const md = exportMarkdown(recorded, date);
  assert.match(md, /## 场次摘要/); assert.match(md, /## 每副结果/); assert.match(md, /## 逐条决策点/);
  assert.match(md, /[♠♥♦♣](?:A|K|Q|J|10|[2-9])/); assert.match(md, /AI 动作：/);
  for (const d of recorded.decisions) assert.ok(md.includes(`第 ${d.deal} 副 · 第 ${d.round} 圈 · 第 ${d.step} 步`));
  assert.equal(JSON.stringify(recorded), before);
  const detached = coachReport(recorded, date); detached.decisions[0].handBefore.length = 0;
  assert.equal(JSON.stringify(recorded), before);
});
test('导出按钮的实际下载适配器生成正确 MIME/扩展名，释放 URL，不改内存', () => {
  const oldDoc = globalThis.document, create = URL.createObjectURL, revoke = URL.revokeObjectURL, timeout = globalThis.setTimeout;
  const captures = [], links = [];
  globalThis.document = { body: { append(node) { links.push(node); } }, createElement() { return { click() { this.clicked = true; }, remove() { this.removed = true; } }; } };
  URL.createObjectURL = blob => { captures.push(blob); return 'blob:fixture'; };
  URL.revokeObjectURL = url => assert.equal(url, 'blob:fixture'); globalThis.setTimeout = fn => { fn(); return 0; };
  try {
    const before = JSON.stringify(recorded); downloadReport(recorded, 'json'); downloadReport(recorded, 'markdown');
    assert.match(captures[0].type, /application\/json/); assert.match(captures[1].type, /text\/markdown/);
    assert.match(links[0].download, /\.json$/); assert.match(links[1].download, /\.md$/);
    assert.ok(links.every(l => l.clicked && l.removed)); assert.equal(JSON.stringify(recorded), before);
  } finally { globalThis.document = oldDoc; URL.createObjectURL = create; URL.revokeObjectURL = revoke; globalThis.setTimeout = timeout; }
});

test('§5.6 · 连存 7 场只留最近 5 场；乱序存入仍按开场时间淘汰，同场更新不重复', () => {
  const storage = memoryStorage(), store = new MatchStore(() => storage);
  storage.setItem('guandan-lab:progress', 'untouched');
  for (const i of [4, 0, 6, 2, 5, 1, 3]) store.save({ ...clone(capRecord), id: `fixture-${i}`, startedAt: `2026-11-28T10:00:0${i}.000Z` });
  const saved = new MatchStore(() => storage).list();
  assert.equal(saved.length, 5); assert.deepEqual(saved.map(r => r.id), [6, 5, 4, 3, 2].map(i => `fixture-${i}`));
  store.save({ ...saved[0], status: 'abandoned' }); assert.equal(store.list().length, 5);
  assert.equal(JSON.parse(storage.getItem(MATCHES_KEY)).matches.length, 5);
  const restored = new MatchStore(() => storage); assert.deepEqual(restored.list().map(r => r.id), store.list().map(r => r.id));
  assert.equal(storage.getItem('guandan-lab:progress'), 'untouched'); assert.equal(restored.current, null);
});
// The only intentional persistence loss is legalMoves[8..]; all other fields,
// including every physical/declared card and reconstructed count, must match.
function persisted(record) {
  const expected = clone(record);
  for (const d of expected.decisions) {
    d.legalMoves = d.legalMoves.slice(0, 8);
    d.legalTotal = d.legalMovesTotal;
    d.legalMovesTruncated = d.legalTotal > d.legalMoves.length;
  }
  return expected;
}
test('存储容量与恢复 · 完整样本连存 5 场，字符数 ≤ 1,000,000，逐项还原且独立', async () => {
  const storage = memoryStorage(), store = new MatchStore(() => storage);
  for (let i = 0; i < 5; i++) assert.equal(store.save({ ...clone(recorded), id: `full-${i}`, startedAt: `2026-11-28T11:00:0${i}.000Z` }), true);
  const chars = storage.getItem(MATCHES_KEY).length, bytes = (MATCHES_KEY.length + chars) * 2;
  assert.ok(chars <= 1_000_000, `${chars} chars`);
  assert.ok(bytes < 5 * 1024 * 1024, `${bytes} bytes`);
  const restored = new MatchStore(() => storage);
  assert.equal(restored.list().length, 5);
  assert.deepEqual(restored.list(), store.list().map(persisted));
  assert.equal(exportJSON(restored.list()[0], '2026-11-28T12:00:00Z'), exportJSON(persisted(store.list()[0]), '2026-11-28T12:00:00Z'));
  const before = store.list()[0].decisions[0].handBefore[0].rank;
  restored.list()[0].decisions[0].handBefore[0].rank = before === 'A' ? 'K' : 'A';
  assert.equal(store.list()[0].decisions[0].handBefore[0].rank, before);
  assert.equal(restored.list()[1].decisions[0].handBefore[0].rank, before);
  Object.assign(storageSize, { matches: 5, dealsPerMatch: recorded.summary.deals, decisionsPerMatch: recorded.decisions.length,
    storageVersion: 2, fiveChars: chars, fiveCharacterBudget: 1_000_000, fiveUTF16Bytes: chars * 2,
    estimatedUTF16BytesIncludingKey: bytes, retainedMovesPerDecision: 8, losslessExceptLegalMovesTail: true });
  await save('tests/evidence/g5-compact-storage-size.json', storageSize);
});
test('紧凑单场预算 · ≥ 11 副整场 ≤ 200,000 字符，牌为短字符串，不重复存可推导字段', async () => {
  assert.ok(recorded.deals.length >= 11); assert.equal(recorded.status, 'ended');
  const storage = memoryStorage(), store = new MatchStore(() => storage);
  assert.equal(store.save({ ...clone(recorded), id: 'full-0', startedAt: '2026-11-28T11:00:00.000Z' }), true);
  const raw = storage.getItem(MATCHES_KEY), packed = JSON.parse(raw);
  assert.equal(packed.storageVersion, 2); assert.ok(raw.length <= 200_000, `${raw.length} chars`);
  const r = packed.matches[0];
  assert.equal(Object.hasOwn(r, 'summary'), false);
  for (const d of r.decisions) {
    assert.ok(d.handBefore.every(c => typeof c === 'string'));
    assert.ok(d.legalMoves.length <= 8);
    for (const field of ['countsBefore', 'chosen', 'round', 'dealStep', 'level', 'legalMovesTruncated']) assert.equal(Object.hasOwn(d, field), false, field);
  }
  for (const p of r.plays) {
    assert.ok(p[2].every(c => typeof c === 'string'));
    assert.ok(p[3] === null || p[3].every(c => typeof c === 'string'));
  }
  assert.ok(r.deals.every(d => !Object.hasOwn(d, 'counts')), '标准整场不重复存起手 27 张');
  assert.equal(/"(?:rank|suit|countsBefore)":/.test(raw), false);
  const before = JSON.parse(await read('tests/evidence/g5-compact-before-size.json'));
  Object.assign(storageSize, { singleChars: raw.length, singleCharacterBudget: 200_000, singleUTF16Bytes: raw.length * 2,
    before, fiveCharacterReductionPercent: Number(((1 - storageSize.fiveChars / before.fiveChars) * 100).toFixed(2)) });
  await save('tests/evidence/g5-compact-storage-size.json', storageSize);
});
test('紧凑还原 · 108 实体/10/大小王/逢人配声明、前 8 条、原总数及三家张数逐项一致', () => {
  const storage = memoryStorage(), store = new MatchStore(() => storage);
  assert.equal(store.save(recorded), true);
  const restored = new MatchStore(() => storage).list()[0];
  assert.deepEqual(restored, persisted(recorded));
  for (let i = 0; i < restored.decisions.length; i++) {
    const actual = restored.decisions[i], original = recorded.decisions[i];
    assert.ok(actual.legalMoves.length <= 8);
    assert.equal(actual.legalTotal, original.legalMovesTotal);
    assert.deepEqual(actual.legalMoves, original.legalMoves.slice(0, 8));
    assert.deepEqual(actual.countsBefore, original.countsBefore);
  }
  const cards = new Map(restored.deals.flatMap(d => d.actions.flatMap(a => a.cards)).map(c => [c.id, c]));
  assert.equal(cards.size, 108);
  for (const { id, rank, suit } of createDeck()) assert.deepEqual(cards.get(id), { id, rank, suit });
  assert.ok(recorded.decisions.some(d => d.legalMoves.length > 8));
  assert.ok(restored.decisions.some(d => d.legalMoves.some(p => p.wildUse.length > 0)));
  // Small fixtures must restore their actual initial counts, not assume 27.
  assert.equal(store.save(capRecord), true);
  const capped = new MatchStore(() => storage).list().find(r => r.id === capRecord.id);
  assert.deepEqual(capped, persisted(capRecord));
  assert.equal(capped.decisions[0].legalMoves.length, 8);
  assert.ok(capped.decisions[0].legalTotal > 30);
});
test('导出隔离 · 保存 5 场前后内存、JSON/Markdown 逐字不变，仍含全部 30 条与完整牌对象', () => {
  const storage = memoryStorage(), store = new MatchStore(() => storage), date = '2026-11-28T12:00:00.000Z';
  const records = Array.from({ length: 5 }, (_, i) => ({ ...clone(i === 0 ? capRecord : recorded), id: `export-${i}` }));
  const snapshots = records.map(r => ({ memory: JSON.stringify(r), json: exportJSON(r, date), md: exportMarkdown(r, date) }));
  for (const r of records) assert.equal(store.save(r), true);
  for (let i = 0; i < records.length; i++) {
    const r = store.list().find(r => r.id === records[i].id), before = snapshots[i];
    assert.equal(JSON.stringify(records[i]), before.memory); assert.equal(JSON.stringify(r), before.memory);
    assert.equal(exportJSON(r, date), before.json); assert.equal(exportMarkdown(r, date), before.md);
    assert.deepEqual(JSON.parse(before.json).decisions, records[i].decisions);
    for (const d of r.decisions) for (const p of d.legalMoves) assert.ok(before.md.includes(`  - ${playText(p)}`));
  }
  assert.equal(JSON.parse(snapshots[0].json).decisions[0].legalMoves.length, 30);
  assert.match(snapshots[0].md, /保存 30 条/);
  const historical = new MatchStore(() => storage).list().find(r => r.id === records[0].id);
  assert.equal(historical.decisions[0].legalMoves.length, 8);
  assert.equal(store.list().find(r => r.id === records[0].id).decisions[0].legalMoves.length, 30);
});
test('旧格式兼容 · 原始 JSON/v1 牌与出法字典可读，再保存迁移 v2，重复写入总数不缩水', () => {
  const legacy = clone(capRecord), card = legacy.decisions[0].handBefore[0], play = legacy.decisions[0].chosen.play;
  legacy.decisions[0].handBefore[0] = { $c: 0 }; legacy.decisions[0].chosen.play = { $p: 0 };
  for (const input of [[capRecord], { storageVersion: 1, cards: [card], plays: [play], matches: [legacy] }]) {
    const storage = memoryStorage(); storage.setItem(MATCHES_KEY, JSON.stringify(input));
    const store = new MatchStore(() => storage); assert.deepEqual(store.list(), [capRecord]);
    assert.equal(store.save(store.list()[0]), true); assert.equal(JSON.parse(storage.getItem(MATCHES_KEY)).storageVersion, 2);
    const restored = new MatchStore(() => storage); assert.deepEqual(restored.list(), [persisted(capRecord)]);
    assert.equal(restored.save(restored.list()[0]), true);
    assert.deepEqual(new MatchStore(() => storage).list(), [persisted(capRecord)]);
  }
});
test('紧凑存储容错 · 坏牌码/字典引用/总数拒绝读取，超额不报已保存且完整内存仍可导出', () => {
  const storage = memoryStorage(), store = new MatchStore(() => storage);
  assert.equal(store.save(capRecord), true); const valid = storage.getItem(MATCHES_KEY);
  for (const corrupt of [
    r => { r.decisions[0].handBefore[0] = 'bad-card'; },
    r => { r.decisions[0].legalMoves[0] = r.plays.length; },
    r => { r.decisions[0].legalMoves.push(r.decisions[0].legalMoves[0]); },
    r => { r.decisions[0].legalTotal = 0; },
    r => { r.decisions[0].step = -1; },
    r => { r.decisions[0].deviationDetail = -1; },
  ]) {
    const data = JSON.parse(valid); corrupt(data.matches[0]); storage.setItem(MATCHES_KEY, JSON.stringify(data));
    const broken = new MatchStore(() => storage); assert.deepEqual(broken.list(), []); assert.match(broken.status, /无法读取/);
  }
  storage.setItem(MATCHES_KEY, valid);
  const limited = new MatchStore(() => ({ getItem: key => storage.getItem(key), setItem(key, value) {
    if (value.length > valid.length) throw new Error('quota'); storage.setItem(key, value);
  } }));
  const before = exportJSON(recorded, '2026-11-28T12:00:00Z');
  assert.equal(limited.save(recorded), false); assert.equal(limited.current, recorded);
  assert.equal(limited.status, '复盘未能写入浏览器存储，当前页面记录仍在，请及时导出。');
  assert.equal(storage.getItem(MATCHES_KEY), valid); assert.equal(exportJSON(limited.current, '2026-11-28T12:00:00Z'), before);
});
test('存储容错 · 不可用、坏 JSON、错误形状、配额不足均不丢内存也不中断对局', () => {
  for (const factory of [() => { throw new Error('blocked'); }, () => ({ getItem: () => '{' }),
    () => ({ getItem: () => '[{}]' }), () => ({ getItem: () => null, setItem() { throw new Error('quota'); } })]) {
    const store = new MatchStore(factory); assert.deepEqual(store.list(), []);
    assert.equal(store.save(capRecord), false); assert.equal(store.current, capRecord); assert.equal(store.list().length, 1);
    assert.match(store.status, /当前页面记录仍在/);
  }
});

function uiFixture() {
  const rootNode = installDocument(), host = element('section', { id: 'review-view', class: 'review-view' }); rootNode.append(host);
  const store = new MatchStore(() => memoryStorage()), downloads = [];
  const r = clone(capRecord); r.decisions = [...scenarios.map(clone), r.decisions[0]];
  r.decisions.forEach((d, i) => { d.step = i + 1; d.deal = i % 2 + 1; });
  r.deals.push({ ...clone(r.deals[0]), deal: 2 }); r.summary = summarize(r);
  store.save(r);
  const view = createReviewView(host, store, { download: (record, format) => downloads.push({ id: record.id, format }) });
  return { host, store, r, view, downloads, get: id => byId(host, `review-${id}`),
    decisions: () => findAll(host, n => n.className === 'review-decision') };
}
test('§5.7 · DOM 摘要数字、按副分组、展开信息、偏离/炸弹筛选与导出按钮', () => {
  const v = uiFixture(), before = JSON.stringify(v.r);
  for (const k of ['deals', 'yourActions', 'suboptimal', 'costlier', 'bombs', 'passes']) assert.equal(v.get(`count-${k}`).textContent, String(v.r.summary[k]));
  assert.equal(v.decisions().length, v.r.decisions.length);
  assert.equal(findAll(v.host, n => n.className === 'review-deal panel').length, 2);
  assert.match(v.host.textContent, /出牌前手牌.*当前最大牌.*合法出法.*你的选择.*参考选择/s);
  for (const text of HONESTY) assert.ok(v.host.textContent.includes(text));
  v.get('filter-deviation').dispatch('click'); assert.equal(v.decisions().length, 3);
  assert.ok(v.decisions().every(d => ['suboptimal', 'costlier'].includes(d.getAttribute('data-deviation'))));
  v.get('filter-bomb').dispatch('click');
  assert.equal(v.decisions().length, v.r.decisions.filter(d => d.chosen.play && isBomb(d.chosen.play)).length);
  v.get('filter-all').dispatch('click'); assert.equal(v.decisions().length, v.r.decisions.length);
  v.get('export-json').dispatch('click'); v.get('export-markdown').dispatch('click');
  assert.deepEqual(v.downloads.map(d => d.format), ['json', 'markdown']); assert.equal(JSON.stringify(v.r), before);
  const old = { ...clone(v.r), id: 'older', startedAt: '2026-01-01T00:00:00.000Z' }; v.store.save(old); v.view.refresh();
  v.get('match').value = 'older'; v.get('match').dispatch('change'); v.get('export-json').dispatch('click');
  assert.equal(v.downloads.at(-1).id, 'older');
});
test('§5.7 · 实际 DOM + index/CSS 离线排版：320/375px 全部展开无横向溢出，桌面并排', async () => {
  const v = uiFixture();
  const measured = await measureReviewLayout(await read('index.html'), await read('styles.css'), v.host);
  layout.push(...measured); await save('tests/evidence/g5-review-layout.json', { method: '离线 Chrome、本地文件、实际 DOM fixture/index/CSS；所有决策展开；无 HTTP 服务', measurements: measured });
  for (const m of measured) {
    assert.equal(m.innerWidth, m.viewport); assert.ok(m.pageScrollWidth <= m.pageClientWidth, JSON.stringify(m));
    assert.equal(m.decisionCount, v.r.decisions.length);
    for (const b of m.boxes) { assert.ok(b.left >= -1 && b.right <= m.pageClientWidth + 1, JSON.stringify(b)); assert.ok(b.scrollWidth <= b.clientWidth + 1, JSON.stringify(b)); }
    assert.equal(m.columns.split(' ').length, m.viewport <= 375 ? 1 : 2);
  }
});

function gameFixture() {
  const rootNode = installDocument(), host = element('section'); rootNode.append(host);
  const store = new MatchStore(() => memoryStorage()), queue = new Map(); let id = 0;
  const view = createGameView(host, { recordStore: store, recorderOptions: { referenceOptions: deterministic },
    tableFactory: () => { const t = new Table({ hands: hands('7 7 A A 9', '4 9', '5 J', '6 6'), leadSeat: 3 }); t.play(3, t.hands[3]); return t; },
    schedule(fn) { queue.set(++id, fn); return id; }, cancel(key) { queue.delete(key); } });
  return { host, view, store, queue, get: name => byId(host, `game-${name}`),
    playA() { for (const c of view.table.hands[0].filter(c => c.rank === 'A')) tag(byId(host, 'game-hand'), 'button').find(b => b.getAttribute('data-card-id') === c.id).dispatch('click'); byId(host, 'game-play').dispatch('click'); } };
}
test('对局提示 · 思路开启才显示 suboptimal 中性提示，不弹窗、不打断，AI 理由保留', () => {
  const v = gameFixture();
  try {
    assert.equal(v.get('deviation').hidden, true); v.playA();
    assert.equal(v.view.record.decisions.length, 1); assert.equal(v.get('deviation').hidden, false);
    assert.match(v.get('deviation').textContent, /可选出法提示.*power 7.*不判对错/); assert.equal(v.queue.size, 1);
    v.get('ai-thoughts').checked = false; v.get('ai-thoughts').dispatch('change'); assert.equal(v.get('deviation').hidden, true);
    const [id, fn] = [...v.queue][0]; v.queue.delete(id); fn();
    const action = v.view.record.deals[0].actions.at(-1); assert.equal(action.seat, 1); assert.ok(action.reason);
    assert.equal(v.store.list()[0].summary.totalActions, 2);
  } finally { v.view.destroy(); }
});
test('重开与暂停 · 旧场保留为未完成、当前新场隔离、取消过时 AI，返回可继续', () => {
  const v = gameFixture();
  try {
    v.playA(); const oldId = v.view.record.id, stale = [...v.queue.values()][0];
    v.view.pause(); assert.equal(v.queue.size, 0); const before = JSON.stringify(v.view.record); stale(); assert.equal(JSON.stringify(v.view.record), before);
    v.view.resume(); assert.equal(v.queue.size, 1);
    v.get('restart').dispatch('click'); assert.notEqual(v.view.record.id, oldId);
    assert.equal(v.view.record.decisions.length, 0); assert.equal(v.store.list().find(r => r.id === oldId).status, 'abandoned');
    const reset = JSON.stringify(v.view.record); stale(); assert.equal(JSON.stringify(v.view.record), reset);
  } finally { v.view.destroy(); }
});
test('实际 app 路由 · 无记录复盘禁用/直达回退，有记录开放；切换保留游戏与 G0 进度', async () => {
  const rootNode = installDocument();
  for (const id of ['rules-view', 'game-view', 'review-view', 'rules-entry', 'play-entry', 'review-entry', 'view-name']) rootNode.append(element('div', { id }));
  const storage = memoryStorage(), listeners = new Map();
  const previous = { localStorage: globalThis.localStorage, location: globalThis.location, window: globalThis.window, history: globalThis.history };
  globalThis.localStorage = storage; globalThis.location = { hash: '#review' };
  globalThis.window = { addEventListener: (type, fn) => listeners.set(type, fn) };
  globalThis.history = { replaceState: (_, __, hash) => { location.hash = hash; } };
  const navigate = hash => { location.hash = hash; listeners.get('hashchange')(); };
  try {
    await import('../js/app.js');
    assert.equal(byId(rootNode, 'review-entry').getAttribute('aria-disabled'), 'true'); assert.equal(location.hash, '#lesson-1');
    navigate('#play'); const card = tag(byId(rootNode, 'game-hand'), 'button')[0]; card.dispatch('click');
    byId(rootNode, 'game-play').dispatch('click');
    assert.equal(byId(rootNode, 'review-entry').getAttribute('href'), '#review');
    navigate('#review'); assert.equal(byId(rootNode, 'review-view').hidden, false); assert.equal(byId(rootNode, 'game-view').hidden, true);
    assert.equal(byId(rootNode, 'review-count-yourActions').textContent, '1');
    navigate('#play'); assert.equal(byId(rootNode, 'review-view').hidden, true);
    navigate('#lesson-1'); assert.equal(byId(rootNode, 'rules-view').hidden, false);
    assert.equal(storage.getItem('guandan-lab:progress'), null); assert.ok(storage.getItem(MATCHES_KEY));
  } finally { navigate('#lesson-1'); Object.assign(globalThis, previous); }
});

test('§5.8 · 硬边界：全部 engine/ai/match/G0 不变、无依赖，旧范围只放行 G5 接入', async () => {
  const before = JSON.parse(await read('tests/evidence/g5-source-before.json'));
  const allowed = ['js/game-view.js', 'js/app.js', 'styles.css', 'index.html', 'package.json', 'tests/run-g3.mjs', 'tests/run-g4.mjs', 'README.md', 'RECEIPT.md'];
  const changed = [], unchanged = [], protectedFiles = [];
  for (const [path, hash] of Object.entries(before)) {
    const after = createHash('sha256').update(await readFile(new URL(path, root))).digest('hex');
    (after === hash ? unchanged : changed).push(path);
    if (!allowed.includes(path)) assert.equal(after, hash, path);
    if (path.startsWith('js/engine/') || path === 'js/ai.js') protectedFiles.push({ path, before: hash, after, unchanged: hash === after });
  }
  const files = [];
  async function scan(dir) { for (const e of await readdir(new URL(dir, root), { withFileTypes: true })) {
    const path = `${dir}${e.name}`; if (e.isDirectory()) { if (!['evidence', '.git'].includes(e.name)) await scan(`${path}/`); } else files.push(path);
  } }
  await scan('');
  await save('tests/evidence/g5-scope-comparison.json', { allowed, changed, unchanged, added: files.filter(p => !Object.hasOwn(before, p)), protectedFiles });
  const pkg = JSON.parse(await read('package.json'));
  assert.equal(pkg.version, '0.5.0'); assert.deepEqual(pkg.dependencies || {}, {}); assert.deepEqual(pkg.devDependencies || {}, {});
});
test('§5.8 · 实际运行 G0 55 / G1 99 / G2 23 / G3 55 / G4 62，全部回归通过', async () => {
  for (const [stage, count] of [['g0', 55], ['g1', 99], ['g2', 23], ['g3', 55], ['g4', 62]]) {
    const r = spawnSync(process.execPath, [`tests/run-${stage}.mjs`], { cwd: root, encoding: 'utf8', timeout: 900000, maxBuffer: 16 * 1024 * 1024 });
    await writeFile(new URL(`tests/evidence/g5-${stage}.log`, root), `${r.stdout || ''}\n${r.stderr || ''}`);
    const report = JSON.parse(await read(`evidence/${stage}-results.json`));
    regression.push({ stage, exitCode: r.status, total: report.total, passedCount: report.passedCount, completedAt: report.completedAt });
    assert.equal(r.status, 0, `${r.error || ''}\n${r.stdout}\n${r.stderr}`);
    assert.equal(report.total, count); assert.equal(report.passedCount, count); assert.equal(report.passed, true);
    console.log(`G5 回归 ${stage.toUpperCase()} ${count}/${count}`);
  }
});
test('§5.8 · Poker-Lab 全目录 SHA-256 与本轮开工一致，含隐藏项/目录/符号链接', () => {
  const r = spawnSync('python3', ['-B', 'tests/snapshot-poker.py', '--compare', 'tests/evidence/g5-poker-before.json',
    '--after', 'tests/evidence/g5-poker-after.json', '--report', 'tests/evidence/g5-poker-comparison.json'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const report = JSON.parse(r.stdout); assert.equal(report.unchanged, true);
  assert.equal(report.beforeEntriesSha256, report.afterEntriesSha256);
});
test('存储收窄硬边界 · 仅 codec/store/G5测试/README/RECEIPT，Poker-Lab 与本轮新基线一致', async () => {
  const before = JSON.parse(await read('tests/evidence/g5-compact-source-before.json'));
  const allowed = ['js/match-store.js', 'tests/run-g5.mjs', 'README.md', 'RECEIPT.md'];
  const changed = [], unchanged = [], protectedFiles = [];
  for (const [path, hash] of Object.entries(before)) {
    const after = createHash('sha256').update(await readFile(new URL(path, root))).digest('hex');
    (hash === after ? unchanged : changed).push(path);
    if (!allowed.includes(path)) assert.equal(after, hash, path);
    if (path.startsWith('js/engine/') || path === 'js/ai.js') protectedFiles.push({ path, before: hash, after, unchanged: hash === after });
  }
  const files = [];
  async function scan(dir) { for (const e of await readdir(new URL(dir, root), { withFileTypes: true })) {
    const path = `${dir}${e.name}`; if (e.isDirectory()) { if (!['evidence', '.git'].includes(e.name)) await scan(`${path}/`); } else files.push(path);
  } }
  await scan('');
  const added = files.filter(p => !Object.hasOwn(before, p));
  assert.deepEqual(added, ['js/match-codec.js']);
  await save('tests/evidence/g5-compact-scope-comparison.json', { allowed, changed, unchanged, added, protectedFiles });
  const r = spawnSync('python3', ['-B', 'tests/snapshot-poker.py', '--compare', 'tests/evidence/g5-compact-poker-before.json',
    '--after', 'tests/evidence/g5-compact-poker-after.json', '--report', 'tests/evidence/g5-compact-poker-comparison.json'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).unchanged, true);
});

await runTests('g5', tests, { coverage: '原27项及存储收窄：11副/5场字符预算、8条和原总数、完整内存导出、旧格式迁移、全部回归/哈希', simulation, regression, layout, storageSize, aiModelCalls: 0 });
