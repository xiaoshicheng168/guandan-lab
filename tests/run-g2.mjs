import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createGameView, playLabel } from '../js/game-view.js';
import { element } from '../js/content-renderer.js';
import { Table, deal, identify, interpretationKey } from '../js/engine/index.js';
import { ProgressStore, PROGRESS_KEY } from '../js/progress.js';
import { installDocument, memoryStorage, findAll, byId, tag } from './dom-fixture.mjs';
import { hands } from './engine-fixtures.mjs';
import { checkMobileGeometry } from './css-geometry.mjs';
import { measureCardLayout } from './card-layout.mjs';
import { runTests } from './test-runner.mjs';

const tests = [];
const geometry = [];
const cardLayout = [];
const test = (name, run) => tests.push([name, run]);
const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
function fakeClock() {
  const queue = new Map(); let nextId = 0;
  return {
    schedule(fn) { queue.set(++nextId, fn); return nextId; }, cancel(id) { queue.delete(id); },
    step() { const [id, fn] = [...queue][0] || []; if (!fn) return false; queue.delete(id); fn(); return true; },
    flush() { let count = 0; while (this.step()) { count += 1; assert.ok(count < 10, 'No auto-pass loop'); } return count; },
    get size() { return queue.size; },
  };
}
function setup(tableFactory = () => new Table({ hands: deal(limit => limit - 1) })) {
  const root = installDocument();
  const host = element('section', { id: 'game-view' }); root.append(host);
  const clock = fakeClock();
  const view = createGameView(host, { tableFactory, schedule: fn => clock.schedule(fn), cancel: id => clock.cancel(id) });
  const id = name => byId(host, `game-${name}`);
  const buttons = () => tag(id('hand'), 'button');
  const clickCard = card => buttons().find(n => n.getAttribute('data-card-id') === card.id).dispatch('click');
  return { root, host, view, clock, id, buttons, clickCard };
}

const layoutRanks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
function layoutFixtures() {
  return [['S', '2'], ['H', '2'], ['D', '2'], ['C', '2'], ['H', '10']].map(([suit, level]) => {
    // 27 physical cards: every rank, both jokers, and both wildcard copies.
    const spec = layoutRanks.flatMap(rank => {
      const token = suit === 'S' && rank === 'J' ? 'S:J' : `${suit}${rank}`;
      return rank === 'A' ? [token] : [token, token];
    }).concat('SJ', 'BJ');
    const game = setup(() => new Table({ level, hands: hands(spec, 'BJ', 'SJ', 'A') }));
    const panel = findAll(game.host, node => node.className.split(' ').includes('game-hand-panel'))[0];
    return { name: `${suit} / level ${level}`, panel, ...game };
  });
}
let measuredCards;
const measurements = () => measuredCards ??= read('styles.css').then(css => measureCardLayout(css, layoutFixtures(), [320, 375, 1098]));

test('手牌排版 · 全点数完整牌面与 aria-label；10 与逢人配保留完整可读文本', () => {
  const symbols = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const suitNames = { S: '黑桃', H: '红桃', D: '方块', C: '梅花' };
  for (const fixture of layoutFixtures()) {
    const cards = new Map(fixture.view.table.hands[0].map(card => [card.id, card]));
    assert.equal(fixture.buttons().length, 27);
    assert.deepEqual(new Set([...cards.values()].map(card => card.rank)), new Set([...layoutRanks, 'SJ', 'BJ']));
    fixture.buttons().forEach((button, index) => {
      const card = cards.get(button.getAttribute('data-card-id'));
      const joker = card.rank === 'SJ' ? '小王' : card.rank === 'BJ' ? '大王' : null;
      const wild = card.suit === 'H' && card.rank === fixture.view.table.level;
      const copy = card.id.startsWith('0-') ? '①' : '②';
      assert.equal(tag(button, 'strong')[0].textContent, joker || `${symbols[card.suit]}${card.rank}`);
      assert.equal(button.getAttribute('aria-label'), `${joker || `${suitNames[card.suit]}${card.rank}`}${wild ? `，逢人配${copy}` : ''}，手牌第 ${index + 1} 张`);
      assert.equal(tag(button, 'small')[0].textContent, wild ? `配${copy}` : card.rank === fixture.view.table.level ? '级牌' : '');
    });
  }
  const { buttons } = setup(() => new Table({ hands: hands('3 3 4 4 5 5 6 6 7 7 8 8 9 S10', 'J', 'Q', 'K') }));
  const ten = buttons().find(button => tag(button, 'strong')[0].textContent === '♠10');
  assert.equal(ten.getAttribute('aria-label'), '黑桃10，手牌第 14 张');
  ten.dispatch('click');
  assert.equal(ten.getAttribute('aria-label'), '黑桃10，手牌第 14 张');
});

for (const viewport of [320, 375, 1098]) test(`手牌排版 · ${viewport}px 全点数单行、scrollWidth ≤ clientWidth、配角标不遮挡`, async () => {
  const result = (await measurements()).find(item => item.viewport === viewport);
  assert.equal(result.innerWidth, viewport);
  assert.ok(result.pageScrollWidth <= result.pageClientWidth, '手牌不得使页面横向溢出');
  const allCards = result.panels.flatMap(panel => panel.cards);
  for (const panel of result.panels) {
    assert.equal(panel.cards.length, 27);
    if (viewport <= 375) {
      assert.equal(new Set(panel.cards.map(card => card.box.top)).size, 2, '手机手牌仍为两行');
      assert.ok(panel.hand.scrollWidth > panel.hand.clientWidth, '只在手牌容器内滚动');
    }
    for (const card of panel.cards) {
      const label = `${panel.name} ${card.text}`;
      assert.equal(card.face.whiteSpace, 'nowrap', label);
      assert.equal(card.face.lines, 1, label);
      assert.ok(Math.abs(card.face.height - card.face.lineHeight) < 0.1, `${label}: 单行高度`);
      assert.ok(card.scrollWidth <= card.clientWidth, `${label}: ${card.scrollWidth} > ${card.clientWidth}`);
      assert.equal(card.box.width, 52, label); assert.equal(card.box.height, 76, label);
      assert.ok(card.overflow.every(value => value !== 'hidden' && value !== 'clip'), `${label}: 不得裁切内容`);
      for (const child of [card.face, card.badge]) {
        assert.ok(child.left >= card.content.left - 0.02 && child.right <= card.content.right + 0.02, `${label}: 必须放入内容宽度`);
        assert.ok(child.top >= card.content.top - 0.02 && child.bottom <= card.content.bottom + 0.02, `${label}: 必须放入内容高度`);
      }
      if (card.badge.text) {
        assert.ok(card.badge.height > 0 && card.badge.width > 0, `${label}: 角标有可见尺寸`);
        assert.notEqual(card.badge.display, 'none'); assert.equal(card.badge.visibility, 'visible');
        assert.ok(card.face.bottom <= card.badge.top, `${label}: 角标不遮挡点数`);
      }
    }
  }
  const wildcards = allCards.filter(card => card.badge.text.startsWith('配'));
  assert.equal(wildcards.length, 4, '夹具必须包含两张红桃2、两张红桃10逢人配');
  assert.deepEqual(new Set(wildcards.map(card => card.text)), new Set(['♥2', '♥10']));
  cardLayout.push({ viewport, cards: allCards.length, lines: 1, cardWidth: 52, cardHeight: 76,
    contentWidth: allCards[0].content.right - allCards[0].content.left,
    maxFaceWidth: Math.max(...allCards.map(card => card.face.width)),
    maxTenWidth: Math.max(...allCards.filter(card => card.text.endsWith('10')).map(card => card.face.width)),
    maxCardScrollWidth: Math.max(...allCards.map(card => card.scrollWidth)),
    minCardClientWidth: Math.min(...allCards.map(card => card.clientWidth)),
    wildcardBadges: wildcards.length, minimumBadgeGap: Math.min(...wildcards.map(card => card.badge.top - card.face.bottom)),
    pageOverflow: result.pageScrollWidth - result.pageClientWidth,
    method: 'Offline headless Chrome; actual game-view DOM + production CSS in file-based iframes; no HTTP server' });
});

test('2.4 · 视图渲染：27 张独立手牌、四家剩牌、队友、级牌、领出、最大牌与 AI 提示', () => {
  const { id, buttons } = setup();
  assert.equal(buttons().length, 27);
  assert.equal(new Set(buttons().map(n => n.getAttribute('data-card-id'))).size, 27);
  assert.match(id('meta').textContent, /当前级牌：2.*本圈领出：你/);
  assert.match(id('seat-2').textContent, /队友/);
  for (let i = 0; i < 4; i += 1) assert.match(id(`seat-${i}`).textContent, /剩余 27 张/);
  assert.equal(id('limit').textContent, '当前为入门级 AI，会跟牌与保留结构，但不会算牌');
  assert.match(id('center').textContent, /本圈最大牌.*暂无出牌/);
  assert.equal(id('play').disabled, true);
  assert.equal(id('hand-scroll').getAttribute('tabindex'), '0');
  assert.equal(id('status').getAttribute('aria-live'), 'polite');
});
test('2.4 · 点选、取消、清空；不重建手牌 DOM，保留键盘焦点与滚动位置', () => {
  const { id, buttons } = setup();
  const first = buttons()[0];
  id('hand-scroll').scrollLeft = 144; first.focus();
  first.dispatch('click');
  assert.equal(first.getAttribute('aria-pressed'), 'true');
  assert.equal(id('play').disabled, false);
  assert.match(id('selection').textContent, /已选 1 张/);
  assert.equal(buttons()[0], first); assert.equal(first.focused, true);
  assert.equal(id('hand-scroll').scrollLeft, 144);
  first.dispatch('click');
  assert.equal(first.getAttribute('aria-pressed'), 'false');
  assert.equal(id('play').disabled, true);
  first.dispatch('click'); buttons()[1].dispatch('click'); id('clear').dispatch('click');
  assert.ok(buttons().every(n => n.getAttribute('aria-pressed') === 'false'));
});
test('2.4 · 同花同点两张实体可分别选中、分别取消', () => {
  const { buttons, id } = setup(() => new Table({ hands: hands('S3 S3 9', '4', '5', '6') }));
  buttons()[0].dispatch('click'); buttons()[1].dispatch('click');
  assert.match(id('selection').textContent, /已选 2 张/);
  buttons()[0].dispatch('click');
  assert.equal(buttons()[1].getAttribute('aria-pressed'), 'true');
  assert.match(id('selection').textContent, /已选 1 张/);
});
test('2.4 · 非法出牌给出牌型、固定张数原因，失败不扣牌', () => {
  const { buttons, id, view } = setup(() => new Table({ hands: hands('3 4 9', '5', '6', '7') }));
  buttons()[0].dispatch('click'); buttons()[1].dispatch('click');
  assert.equal(id('play').disabled, false);
  id('play').dispatch('click');
  assert.match(id('status').textContent, /牌型不成立.*顺子／同花顺固定 5 张/);
  assert.equal(view.table.hands[0].length, 3);
  assert.equal(view.table.trick.maximum, null);
});
test('2.4 · 两小王不能成对，显示王的限制而非泛化错误', () => {
  const { view, id, clickCard } = setup(() => new Table({ hands: hands('SJ SJ 9', '5', '6', '7') }));
  view.table.hands[0].filter(c => c.rank === 'SJ').forEach(clickCard);
  id('play').dispatch('click');
  assert.match(id('status').textContent, /王只能单出.*不能成对子/);
});
test('2.4 · 不能压过当前牌的具体原因；跟牌时过牌可用', () => {
  const { id, buttons, view } = setup(() => {
    const t = new Table({ hands: hands('3 4', '5 6', '7 8', '9 10'), leadSeat: 3 });
    assert.equal(t.play(3, [t.hands[3][0]]).ok, true); return t;
  });
  assert.equal(id('pass').disabled, false);
  assert.match(id('pass-reason').textContent, /可以过牌/);
  buttons()[0].dispatch('click'); id('play').dispatch('click');
  assert.match(id('status').textContent, /不能压过当前牌.*平手由先出者保留牌权/);
  assert.equal(view.table.hands[0].length, 2);
  id('pass').dispatch('click');
  assert.equal(view.table.turnSeat, 1);
});
test('2.4 · 失效实体由真实 Table 校验并显示“你手里没有这些牌”', () => {
  class StaleTable extends Table {
    play(seat, selected, declaration) {
      // Simulate a stale selected snapshot at the boundary, without mocking the error.
      this.hands[seat] = this.hands[seat].filter(c => c.id !== selected[0].id);
      return super.play(seat, selected, declaration);
    }
  }
  const { buttons, id } = setup(() => new StaleTable({ hands: hands('3 9', '5', '6', '7') }));
  buttons()[0].dispatch('click'); id('play').dispatch('click');
  assert.match(id('status').textContent, /你手里没有这些牌.*实体 id/);
});
test('2.4 · 领出过牌禁用且说明原因，强制派发 click 也不会改变状态', () => {
  const { id, view } = setup();
  const before = JSON.stringify(view.table);
  assert.equal(id('pass').disabled, true);
  assert.match(id('pass-reason').textContent, /本圈由你领出.*不能过牌/);
  assert.equal(id('pass').getAttribute('aria-describedby'), 'game-pass-reason');
  id('pass').dispatch('click'); assert.equal(JSON.stringify(view.table), before);
});
test('2.4 · 三家无法压牌时逐个自动过牌，本圈结束清场并再次由你领出；对手不扣牌', () => {
  const { clickCard, id, clock, view } = setup(() => new Table({ hands: hands('BJ BJ 3', '5 6', '7 8', '9 10') }));
  clickCard(view.table.hands[0].find(c => c.rank === 'BJ')); id('play').dispatch('click');
  assert.equal(view.table.hands[0].length, 2);
  assert.ok(id('played-cards'));
  assert.match(id('center').textContent, /你 · 单张/);
  assert.equal(id('play').disabled, true);
  assert.equal(clock.size, 1);
  clock.step(); assert.deepEqual(view.table.trick.passed, [1]);
  clock.step(); assert.deepEqual(view.table.trick.passed, [1, 2]);
  clock.step();
  assert.equal(clock.size, 0);
  assert.equal(view.table.turnSeat, 0); assert.equal(view.table.roundNumber, 2);
  assert.equal(view.table.trick.maximum, null); assert.equal(id('played-cards'), undefined);
  assert.ok(id('empty-trick')); assert.match(id('status').textContent, /本圈结束.*已清理/);
  assert.deepEqual(view.table.hands.map(h => h.length), [2, 2, 2, 2]);
  clickCard(view.table.hands[0].find(c => c.rank === 'BJ')); id('play').dispatch('click');
  assert.equal(clock.flush(), 3); assert.equal(view.table.roundNumber, 3);
});
test('2.4 · 提示牌型来自 Table.hints，点击建议选中真实牌和合法声明', () => {
  const { view, id, buttons } = setup(() => new Table({ hands: hands('3 3 3 3 S4 D5 C6 S7 S8 H2 H2 SJ SJ BJ BJ', '9', '10', 'K') }));
  const expected = new Map();
  for (const move of view.table.hints(0)) if (!expected.has(move.play.type)) expected.set(move.play.type, move);
  id('hint').dispatch('click');
  const suggestions = tag(id('hints'), 'button');
  assert.equal(suggestions.length, expected.size);
  [...expected.values()].forEach((move, i) => assert.ok(suggestions[i].textContent.includes(playLabel(move.play, view.table.level))));
  suggestions.at(-1).dispatch('click');
  const selectedIds = buttons().filter(n => n.getAttribute('aria-pressed') === 'true').map(n => n.getAttribute('data-card-id'));
  const move = [...expected.values()].at(-1);
  assert.deepEqual(new Set(selectedIds), new Set(move.cards.map(c => c.id)));
  id('play').dispatch('click');
  assert.equal(interpretationKey(view.table.trick.maximum.play), interpretationKey(move.play));
});
test('2.4 · 逢人配的多种解释可明确切换，按所选声明出牌', () => {
  const { view, id, clickCard } = setup(() => new Table({ hands: hands('H2 H2 9', '5', '6', '7') }));
  const wilds = view.table.hands[0].filter(c => c.rank === '2'); wilds.forEach(clickCard);
  const options = identify(wilds, '2');
  assert.equal(tag(id('declaration'), 'option').length, 208);
  const selected = options.findIndex(p => p.power === 14);
  id('declaration').value = String(selected); id('declaration').dispatch('change');
  id('play').dispatch('click');
  assert.equal(view.table.trick.maximum.play.power, 14);
  assert.equal(view.table.trick.maximum.play.type, 'pair');
  assert.equal(view.table.trick.maximum.cards[0].rank, '2');
});
test('2.4 · 重新发牌取消旧 AI 任务，恢复27张且不会串局', () => {
  const { buttons, id, clock, view } = setup();
  buttons()[0].dispatch('click'); id('play').dispatch('click');
  assert.equal(clock.size, 1); id('restart').dispatch('click');
  assert.equal(clock.size, 0); clock.flush();
  assert.equal(buttons().length, 27); assert.equal(view.table.roundNumber, 1);
  assert.equal(view.table.turnSeat, 0); assert.equal(view.table.trick.maximum, null);
});
test('2.4 · 你出完后 AI 继续合法出牌，三人出完后才显示完整游数', () => {
  const { buttons, id, clock, view } = setup(() => new Table({ hands: hands('3', '5', '6', '7') }));
  buttons()[0].dispatch('click'); id('play').dispatch('click');
  assert.equal(view.table.ended, false);
  assert.equal(clock.flush(), 2);
  assert.equal(view.table.ended, true);
  assert.deepEqual(view.table.finishOrder, [0, 1, 2]); assert.equal(clock.size, 0);
  assert.deepEqual(view.table.result, [0, 1, 2, 3]);
  assert.match(id('status').textContent, /上游 你.*二游 右侧对手.*三游 对家.*下游 左侧对手.*你方升 2 级/);
  assert.match(id('result').textContent, /你方升 2 级：2 → 4/);
  assert.doesNotMatch(id('result').textContent, /将在下一版本加入/);
});

for (const width of [320, 375]) test(`2.4 · ${width}px CSS 静态几何：两行手牌可滚动、页面无横向溢出`, async () => {
  const { buttons } = setup();
  geometry.push(checkMobileGeometry(await read('styles.css'), width, buttons().length));
});

test('2.3 · app 实际路由切换：G0/G2独立视图、题目/演示/手牌状态保留、小测进度零额外写入', async () => {
  const root = installDocument();
  for (const id of ['rules-view', 'game-view', 'rules-entry', 'play-entry', 'view-name']) root.append(element('div', { id }));
  const storage = memoryStorage();
  const progress = new ProgressStore(() => storage);
  progress.selectLesson(4); progress.selectAnswer('l4q1', '同花顺'); progress.checkAnswer('l4q1');
  const before = storage.getItem(PROGRESS_KEY), writes = storage.writes.length;
  globalThis.localStorage = storage;
  globalThis.location = { hash: '#lesson-4' };
  const listeners = new Map();
  globalThis.window = { addEventListener: (type, fn) => listeners.set(type, fn) };
  globalThis.history = { replaceState: (_, __, hash) => { location.hash = hash; } };
  await import('../js/app.js');
  const lesson = byId(root, 'lesson');
  const reveal = tag(lesson, 'button').find(n => n.textContent === '查看结果与原因');
  reveal.dispatch('click');
  const originalTitle = byId(root, 'lesson-title');
  const navigate = hash => { location.hash = hash; listeners.get('hashchange')(); };
  navigate('#play');
  assert.equal(byId(root, 'rules-view').hidden, true);
  assert.equal(byId(root, 'game-view').hidden, false);
  assert.equal(byId(root, 'play-entry').getAttribute('aria-current'), 'page');
  const first = tag(byId(root, 'game-hand'), 'button')[0]; first.dispatch('click');
  navigate('#main'); assert.equal(byId(root, 'game-view').hidden, false);
  navigate('#lesson-4');
  assert.equal(byId(root, 'game-view').hidden, true);
  assert.equal(byId(root, 'rules-view').hidden, false);
  assert.equal(byId(root, 'lesson-title'), originalTitle);
  assert.equal(byId(root, 'compare-result').hidden, false);
  assert.match(byId(root, 'l4q1-feedback').textContent, /回答正确/);
  navigate('#play');
  assert.equal(tag(byId(root, 'game-hand'), 'button')[0], first);
  assert.equal(first.getAttribute('aria-pressed'), 'true');
  assert.equal(storage.getItem(PROGRESS_KEY), before);
  assert.equal(storage.writes.length, writes);
  assert.deepEqual([...storage.values.keys()], [PROGRESS_KEY]);
});
test('G0 内容/演示/进度模块、原55项测试与服务代码保持原始哈希', async () => {
  const baseline = JSON.parse(await read('tests/evidence/g0-source-before.json'));
  for (const [path, digest] of Object.entries(baseline)) assert.equal(createHash('sha256').update(await read(path)).digest('hex'), digest, path);
});
test('只用本地原生模块，递归检查引擎语法、无远程/模型/数据库/依赖安装', async () => {
  const html = await read('index.html');
  assert.ok(html.indexOf('id="rules-entry"') < html.indexOf('id="play-entry"'));
  assert.match(html, /id="play-entry" href="#play"/);
  assert.match(html, /id="game-view"[^>]*hidden/);
  async function check(directory) {
    for (const entry of await readdir(new URL(`../${directory}`, import.meta.url), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) await check(path);
      else if (entry.name.endsWith('.js')) {
        const source = await read(path);
        assert.doesNotMatch(source, /indexeddb|\bfetch\s*\(|XMLHttpRequest|https?:\/\/(?!baike\.baidu)|sessionStorage|\.innerHTML\s*=/i, path);
        const result = spawnSync(process.execPath, ['--check', new URL(`../${path}`, import.meta.url).pathname], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        for (const match of source.matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)) assert.ok(match[1].startsWith('./'), path);
        if (path.includes('/engine/') || path.endsWith('game-view.js')) assert.doesNotMatch(source, /localStorage|ProgressStore/);
      }
    }
  }
  await check('js');
  const pkg = JSON.parse(await read('package.json'));
  assert.deepEqual(pkg.dependencies ?? {}, {}); assert.deepEqual(pkg.devDependencies ?? {}, {});
});
test('收尾边界：Poker-Lab 全目录与 G1/G2 开工前快照一致', () => {
  const check = spawnSync('python3', ['-B', new URL('./check-g1g2-boundary.py', import.meta.url).pathname], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stdout + check.stderr);
  const result = JSON.parse(check.stdout);
  assert.equal(result.unchanged, true);
  assert.equal(result.beforeSha256, result.afterSha256);
});

await runTests('g2', tests, { geometry, cardLayout, coverage: 'TASK §2.4 DOM fixture 与 320/375px 静态几何；320/375/1098px 离线真实排版夹具覆盖全部点数、宽度、aria-label 和配角标；路由、存储隔离与 G0 源码指纹；页面交互由发起方浏览器复验' });
