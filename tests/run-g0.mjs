import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LESSONS, HIERARCHY, SOURCES, VARIANT, QUESTION_COUNT } from '../js/rules-content.js';
import { choicesFor, gradeAnswer, ProgressStore, PROGRESS_KEY, sanitizeProgress } from '../js/progress.js';
import { renderMarkdown } from '../js/content-renderer.js';
import { COMPARISONS, WILDCARD, renderComparisonDemo, renderWildcardDemo } from '../js/demos.js';
import { renderNavigation, renderLesson, renderSources } from '../js/rules-view.js';
import { installDocument, memoryStorage, findAll, tag, byId } from './dom-fixture.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const taskPath = resolve(root, '../Guandan-Lab-handoff/G0-规则入门/TASK.md');
const tests = [];
const results = [];
const test = (name, run) => tests.push({ name, run });
const read = path => readFile(resolve(root, path), 'utf8');
const unbold = text => text.replaceAll('**', '');
let serverReport;
let task;
let expectedSections;
let sourceQuestions;

// 业务方补充的逐题选项，首项为核定正确答案；独立于应用数据核验文字。
const approvedOptions = {
  l1q1: ['2 副，108 张', '1 副，54 张', '2 副，104 张'],
  l1q2: ['对家（你对面那位）', '上家', '下家'],
  l1q3: ['连续三人过牌时', '四人都出过一次牌后', '有人主动喊停时'],
  l2q1: ['2', '3', '4'],
  l2q2: ['按 2 的位置，不能当最大', '按最大的位置', '这手不算顺子'],
  l2q3: ['8 张', '4 张', '2 张'],
  l3q1: ['5 张', '3 张起即可', '6 张'],
  l3q2: ['三连对', '三同连张', '顺子'],
  l3q3: ['三带对', '三同连张', '三同张'],
  l4q1: ['同花顺', '五张炸弹', '一样大'],
  l4q2: ['六张炸弹', '同花顺', '一样大'],
  l4q3: ['一样大（只比三张）', '666+KK 大', '666+77 大'],
  l4q4: ['不能，不同牌型不能互压', '能，对子比单张大', '能，只看牌点大小'],
  l5q1: ['红桃级牌', '任意一种级牌', '大王'],
  l5q2: ['不能，大小王除外', '能，可以当任何牌', '只能当小王'],
  l5q3: ['2 张（两张红桃 7）', '1 张', '8 张'],
  l6q1: ['2 级', '1 级', '3 级'],
  l6q2: ['不进贡（红桃级牌除外）', '必须进贡', '只有双下时才进贡'],
  l6q3: ['进贡前抓到两个大王', '进贡前抓到两个小王', '手牌全是级牌'],
  l6q4: ['不算，搭档不能是下游', '算，只要有人头游就行', '算，下一局再看'],
};

function command(executable, args) {
  const result = spawnSync(executable, args, { cwd: root, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, `${executable} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
  return result.stdout.trim();
}

function pokerSnapshot(save = false) {
  const args = ['-B', 'tests/snapshot-poker.py', '--compare', 'evidence/poker-lab.before.json'];
  if (save) args.push('--after', 'evidence/poker-lab.after.json', '--report', 'evidence/poker-lab-comparison.json');
  const result = JSON.parse(command('python3', args));
  assert.equal(result.unchanged, true);
  assert.equal(result.beforeEntriesSha256, result.afterEntriesSha256);
  return result;
}

function setupView() {
  const documentRoot = installDocument();
  renderNavigation(byId(documentRoot, 'chapter-nav'));
  const storage = memoryStorage();
  const store = new ProgressStore(() => storage);
  return { documentRoot, store, storage, host: byId(documentRoot, 'lesson') };
}

// Independent projection from the task's literal lines to visible text.
function expectedRuleText(markdown) {
  return markdown.split('\n').filter(line => line !== '' && !/^\|[-|: ]+\|$/.test(line)).map(line => {
    if (line.startsWith('|')) return unbold(line.slice(1, -1).split('|').map(cell => cell.trim()).join(''));
    return unbold(line.replace(/^(?:\s*- |\> )/, ''));
  }).join('');
}

test('开测前：Poker-Lab 全目录与施工前快照一致', () => pokerSnapshot());

test('原任务书指纹、六节及题量：3+3+3+4+3+4=20', async () => {
  task = await readFile(taskPath, 'utf8');
  const provenance = JSON.parse(await read('evidence/task-source.json'));
  assert.equal(createHash('sha256').update(task).digest('hex'), provenance.sha256);
  const starts = [...task.matchAll(/^### 第 [1-6] 节 · .+$/gm)];
  expectedSections = starts.map((match, index) => task.slice(match.index, starts[index + 1]?.index ?? task.indexOf('\n## 五、')).trimEnd());
  sourceQuestions = [...task.matchAll(/^(\d+)\. (.+?) → \*\*(.+?)\*\*$/gm)].map(match => ({ question: match[2], answer: match[3] }));
  assert.equal(expectedSections.length, 6);
  assert.deepEqual(LESSONS.map(lesson => lesson.questions.length), [3, 3, 3, 4, 3, 4]);
  assert.equal(QUESTION_COUNT, 20);
  assert.equal(sourceQuestions.length, QUESTION_COUNT);
  assert.equal(new Set(LESSONS.flatMap(lesson => lesson.questions.map(question => question.id))).size, QUESTION_COUNT);
  assert.deepEqual(Object.keys(approvedOptions), LESSONS.flatMap(lesson => lesson.questions.map(question => question.id)));
});

for (const lesson of LESSONS) {
  test(`${lesson.title}：全部文字、表格、顺序及题目逐字一致`, () => {
    const rebuilt = `### ${lesson.title}\n\n${lesson.ruleMarkdown}\n\n${lesson.quizLabel}\n${lesson.questions.map((question, index) => `${index + 1}. ${question.question} → **${question.answer}**`).join('\n')}`;
    assert.equal(rebuilt, expectedSections[lesson.id - 1]);
  });
}

LESSONS.flatMap(lesson => lesson.questions).forEach((question, index) => {
  test(`小测 ${index + 1}/20：${question.question}（逐字选项、去重、数量及判分）`, () => {
    assert.equal(question.question, sourceQuestions[index].question);
    assert.equal(question.answer, sourceQuestions[index].answer);
    const expected = approvedOptions[question.id];
    assert.equal(question.answer, expected[0]);
    assert.ok(question.options.length >= 3);
    assert.equal(new Set(question.options).size, question.options.length);
    assert.deepEqual(new Set(question.options), new Set(expected));
    assert.ok(question.options.includes(question.answer));
    assert.equal(gradeAnswer(question.id, sourceQuestions[index].answer), true);
    const lesson = LESSONS.find(item => item.questions.some(item => item.id === question.id));
    const options = choicesFor(lesson, lesson.questions.indexOf(question));
    assert.ok(options.length >= 3);
    assert.equal(new Set(options).size, options.length);
    assert.deepEqual(new Set(options), new Set(expected));
    assert.equal(options.filter(value => value === question.answer).length, 1);
    for (const value of options.filter(value => value !== question.answer)) assert.equal(gradeAnswer(question.id, value), false);
  });
});

test('逐题选项独立，按题目 id 稳定排序，重复调用与重新加载结果一致', () => {
  const before = JSON.stringify(LESSONS);
  assert.equal(new Set(LESSONS.flatMap(lesson => lesson.questions.map(question => question.options))).size, QUESTION_COUNT);
  const orders = LESSONS.flatMap(lesson => lesson.questions.map((question, index) => {
    const options = choicesFor(lesson, index);
    assert.deepEqual(choicesFor(lesson, index), options);
    const isolated = { questions: [Object.freeze({ ...question, options: Object.freeze([...question.options]) })] };
    assert.deepEqual(choicesFor(isolated, 0), options);
    // 改动调用结果不得污染题库或后续显示。
    choicesFor(lesson, index).reverse().pop();
    assert.deepEqual(choicesFor(lesson, index), options);
    return options;
  }));
  assert.equal(JSON.stringify(LESSONS), before);
  const reloaded = JSON.parse(command(process.execPath, ['--input-type=module', '-e', `
    import { LESSONS } from './js/rules-content.js';
    import { choicesFor } from './js/progress.js';
    console.log(JSON.stringify(LESSONS.flatMap(lesson => lesson.questions.map((_, index) => choicesFor(lesson, index)))));
  `]));
  assert.deepEqual(reloaded, orders);
});

test('20题正确答案覆盖三个位置，首位占比小于一半', () => {
  const positions = LESSONS.flatMap(lesson => lesson.questions.map((question, index) => choicesFor(lesson, index).indexOf(question.answer)));
  assert.deepEqual(new Set(positions), new Set([0, 1, 2]));
  assert.ok(positions.filter(position => position === 0).length < QUESTION_COUNT / 2);
});

test('Q1-2仅显示搭档选项，不含牌数或过牌等跨题答案', () => {
  const { host, store } = setupView();
  renderLesson(host, 1, store);
  const form = tag(host, 'form')[1];
  const values = tag(form, 'input').map(input => input.getAttribute('value'));
  assert.deepEqual(new Set(values), new Set(['对家（你对面那位）', '上家', '下家']));
  for (const value of ['2 副，108 张', '连续三人过牌时']) {
    assert.equal(values.includes(value), false);
    assert.equal(store.selectAnswer('l1q2', value), false);
  }
});

test('进度接收每题全部核定选项；恢复时剔除旧答案池值、保留合法进度', () => {
  const storage = memoryStorage();
  const store = new ProgressStore(() => storage);
  for (const [id, options] of Object.entries(approvedOptions)) {
    for (const value of options) {
      assert.equal(store.selectAnswer(id, value), true);
      assert.equal(store.checkAnswer(id), true);
      assert.deepEqual(new ProgressStore(() => storage).data.answers[id], { value, checked: true });
    }
  }
  const answers = Object.fromEntries(LESSONS.flatMap(lesson => lesson.questions.map(question => [question.id, { value: question.answer, checked: true }])));
  const expected = { ...answers };
  delete expected.l1q2;
  for (const leaked of ['2 副，108 张', '连续三人过牌时']) {
    storage.setItem(PROGRESS_KEY, JSON.stringify({ version: 1, lesson: 6, answers: { ...answers, l1q2: { value: leaked, checked: true } } }));
    const restored = new ProgressStore(() => storage);
    assert.deepEqual(restored.data, { version: 1, lesson: 6, answers: expected });
    assert.equal(restored.summary().correct, QUESTION_COUNT - 1);
    assert.equal(restored.summary().checked, QUESTION_COUNT - 1);
  }
});

test('十种牌型和六档大小层级，严格维持任务书顺序', () => {
  assert.deepEqual(HIERARCHY, ['四大天王', '超过五张数的炸弹', '同花顺', '五张数炸弹', '四张数炸弹', '七种普通牌型']);
  const quote = expectedSections[3].match(/^> \*\*(.+)\*\*$/m)[1];
  assert.equal(HIERARCHY.join(' > '), quote);
  const names = [...expectedSections[2].matchAll(/^\| \d+ \| (.+?) \|/gm)].map(match => match[1]);
  assert.deepEqual(names, ['单张', '对子', '三同张', '三带对', '三连对', '三同连张', '顺子', '同花顺', '炸弹', '四大天王']);
});

for (const lesson of LESSONS) {
  test(`${lesson.title}：渲染出的正文和小测保留全部核定文字`, () => {
    const { host, store, documentRoot } = setupView();
    store.selectLesson(lesson.id);
    renderLesson(host, lesson.id, store);
    assert.equal(byId(documentRoot, 'lesson-title').textContent, lesson.title);
    const copy = findAll(host, node => node.className === 'rule-copy')[0];
    const approvedRules = expectedSections[lesson.id - 1].split('\n\n').slice(1).join('\n\n').split('\n\n小测')[0];
    assert.equal(copy.textContent, expectedRuleText(approvedRules));
    assert.equal(tag(host, 'form').length, lesson.questions.length);
    assert.deepEqual(tag(host, 'legend').map(node => node.textContent), lesson.questions.map((question, index) => `${index + 1}. ${question.question}`));
    tag(host, 'form').forEach((form, index) => {
      const question = lesson.questions[index];
      const values = tag(form, 'input').map(input => input.getAttribute('value'));
      assert.deepEqual(values, choicesFor(lesson, index));
      assert.equal(values.length, approvedOptions[question.id].length);
      assert.deepEqual(new Set(values), new Set(approvedOptions[question.id]));
      assert.deepEqual(tag(form, 'label').map(label => label.textContent), values);
    });
    assert.equal(byId(documentRoot, `chapter-${lesson.id}`).getAttribute('aria-current'), 'step');
    assert.equal(host.getAttribute('aria-busy'), 'false');
    if (lesson.id === 3) {
      assert.equal(tag(copy, 'tr').length, 11);
      assert.equal(tag(copy, 'th').length, 4);
    }
  });
}

test('规则来源、参考链接及变体提示与任务书逐字一致并显示于底部', () => {
  const sources = task.match(/## 五、[^\n]+\n\n([\s\S]*?)\n## 六、/)[1].trim().split('\n').map(line => line.slice(2));
  const variant = task.match(/## 六、[^\n]+\n\n> ([\s\S]*?)\n\n## 七、/)[1];
  assert.deepEqual(SOURCES, sources);
  assert.equal(VARIANT, variant);
  const { documentRoot } = setupView();
  const footer = byId(documentRoot, 'sources');
  renderSources(footer);
  assert.deepEqual(tag(footer, 'li').map(node => node.textContent), sources);
  assert.equal(tag(footer, 'blockquote')[0].textContent, unbold(variant));
  assert.equal(tag(footer, 'a')[0].getAttribute('href'), 'https://baike.baidu.com/item/掼蛋');
  assert.equal(tag(footer, 'textarea').length, 1);
});

test('五组固定对压案例含全部必选案例及正确结论', () => {
  assert.equal(COMPARISONS.length, 5);
  assert.deepEqual(COMPARISONS.map(item => [item.title, item.result, item.winner]), [
    ['同花顺 vs 五张炸弹', '同花顺', 'left'],
    ['六张炸弹 vs 同花顺', '六张炸弹', 'left'],
    ['666+77 vs 666+KK', '一样大（只比三张）', 'equal'],
    ['对子 vs 单张', '不能，不同牌型不能互压', 'incomparable'],
    ['四大天王 vs 六张炸弹', '四大天王', 'left'],
  ]);
  assert.deepEqual(COMPARISONS.map(item => [item.left.cards.length, item.right.cards.length]), [[5, 5], [6, 5], [5, 5], [2, 1], [4, 6]]);
  for (const item of COMPARISONS) assert.ok(LESSONS[3].ruleMarkdown.includes(item.reason));
});

for (const comparison of COMPARISONS) {
  test(`演示事件：${comparison.title}，点击显示结果和原文原因`, () => {
    installDocument();
    const view = renderComparisonDemo();
    const button = tag(view, 'button').find(node => node.textContent === comparison.title);
    button.dispatch('click');
    const result = byId(view, 'compare-result');
    assert.equal(result.hidden, true);
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(byId(view, 'compare-stage').getAttribute('aria-label'), comparison.title);
    const reveal = tag(view, 'button').find(node => node.textContent === '查看结果与原因');
    reveal.dispatch('click');
    assert.equal(result.hidden, false);
    assert.equal(result.textContent, `结果：${comparison.result}${unbold(comparison.reason)}`);
    assert.equal(reveal.getAttribute('aria-expanded'), 'true');
    tag(view, 'button')[0].dispatch('click');
    assert.equal(result.hidden, true);
    assert.equal(result.textContent, '');
  });
}

test('逢人配：红桃7放入黑桃6位置，组成同花顺，可还原', () => {
  assert.deepEqual(WILDCARD.wild, { rank: '7', suit: '♥' });
  assert.deepEqual(WILDCARD.target, { rank: '6', suit: '♠' });
  assert.equal(WILDCARD.level, '7');
  assert.deepEqual(WILDCARD.hand[WILDCARD.targetIndex], WILDCARD.target);
  assert.ok(LESSONS[4].ruleMarkdown.includes(WILDCARD.explanation));
  installDocument();
  const view = renderWildcardDemo();
  const toggle = tag(view, 'button')[0];
  const cards = byId(view, 'wildcard-hand');
  const images = () => findAll(cards, node => node.getAttribute('role') === 'img');
  assert.equal(images().length, 5);
  assert.equal(images()[2].getAttribute('aria-label'), '空位：黑桃6');
  toggle.dispatch('click');
  assert.equal(images()[2].getAttribute('aria-label'), '红桃7');
  assert.equal(toggle.getAttribute('aria-pressed'), 'true');
  assert.equal(byId(view, 'wildcard-result').textContent, `同花顺 · ♠45678${unbold(WILDCARD.explanation)}`);
  toggle.dispatch('click');
  assert.equal(images()[2].getAttribute('aria-label'), '空位：黑桃6');
  assert.equal(byId(view, 'wildcard-result').hidden, true);
});

test('小测事件：错答判错、修改取消旧判分、正确答案可刷新恢复', () => {
  const { host, store, storage, documentRoot } = setupView();
  const lesson = LESSONS[0];
  renderLesson(host, 1, store);
  const form = tag(host, 'form')[0];
  const question = lesson.questions[0];
  const inputs = tag(form, 'input');
  const wrong = inputs.find(node => node.getAttribute('value') !== question.answer);
  const right = inputs.find(node => node.getAttribute('value') === question.answer);
  wrong.dispatch('change');
  assert.equal(store.summary().checked, 0);
  assert.equal(form.dispatch('submit').defaultPrevented, true);
  assert.equal(store.summary().checked, 1);
  assert.equal(store.summary().correct, 0);
  assert.ok(byId(documentRoot, `${question.id}-feedback`).textContent.startsWith('回答不正确。'));
  right.dispatch('change');
  assert.equal(store.summary().checked, 0);
  form.dispatch('submit');
  assert.equal(store.summary().correct, 1);
  const reloaded = new ProgressStore(() => storage);
  renderLesson(host, 1, reloaded);
  const restored = tag(host, 'input').find(node => node.getAttribute('name') === question.id && node.getAttribute('value') === question.answer);
  assert.equal(restored.checked, true);
  assert.equal(byId(documentRoot, `${question.id}-feedback`).textContent, `回答正确。正确答案：${question.answer}`);
  assert.equal(byId(documentRoot, 'quiz-progress').value, 1);
});

test('全部20题与当前章节只写指定本地键并恢复，计数不重复', () => {
  const storage = memoryStorage();
  const store = new ProgressStore(() => storage);
  for (const question of LESSONS.flatMap(lesson => lesson.questions)) {
    assert.equal(store.selectAnswer(question.id, question.answer), true);
    assert.equal(store.checkAnswer(question.id), true);
    store.checkAnswer(question.id);
  }
  store.selectLesson(6);
  const restored = new ProgressStore(() => storage);
  assert.equal(restored.data.lesson, 6);
  assert.equal(restored.summary().correct, 20);
  assert.equal(restored.summary().checked, 20);
  assert.equal(restored.summary().total, 20);
  assert.deepEqual([...storage.values.keys()], ['guandan-lab:progress']);
  assert.ok(storage.writes.every(entry => entry.key === PROGRESS_KEY));
  assert.equal(restored.selectLesson(7), false);
  assert.equal(restored.selectAnswer('unknown', '2'), false);
  assert.equal(restored.checkAnswer('unknown'), false);
});

test('本地数据损坏、错误版本与非法答案可恢复，不信任旧判分', () => {
  assert.deepEqual(sanitizeProgress({ version: 9, lesson: 3 }), { version: 1, lesson: 1, answers: {} });
  const clean = sanitizeProgress({ version: 1, lesson: -1, answers: { unknown: { value: '2' }, l1q1: { value: 'invalid', checked: true }, l2q1: { value: '2', checked: 'true' } } });
  assert.deepEqual(clean, { version: 1, lesson: 1, answers: { l2q1: { value: '2', checked: false } } });
  const storage = memoryStorage();
  storage.values.set(PROGRESS_KEY, '{broken');
  const store = new ProgressStore(() => storage);
  assert.equal(store.summary().checked, 0);
  assert.ok(store.status.includes('旧进度无法读取'));
  store.selectAnswer('l2q1', '2');
  store.checkAnswer('l2q1');
  assert.equal(new ProgressStore(() => storage).summary().correct, 1);
});

test('存储被禁或配额耗尽仍可判分，明确提示保存状态', () => {
  const blocked = new ProgressStore(() => { throw new Error('disabled'); });
  blocked.selectAnswer('l2q1', '2');
  blocked.checkAnswer('l2q1');
  assert.equal(blocked.summary().correct, 1);
  assert.ok(blocked.status.includes('存储不可用'));
  const full = new ProgressStore(() => ({ getItem: () => null, setItem: () => { throw new Error('quota'); } }));
  full.selectAnswer('l2q1', '2');
  full.checkAnswer('l2q1');
  assert.equal(full.summary().correct, 1);
  assert.ok(full.status.includes('未能保存'));
});

test('HTML、导航、表单、焦点及窄屏布局具备所需静态约束', async () => {
  const html = await read('index.html');
  const css = await read('styles.css');
  const pokerCss = await readFile(resolve(root, '../Poker-Lab/styles.css'), 'utf8');
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1"/);
  assert.match(html, /class="skip-link" href="#main"/);
  assert.match(html, /<main id="main" tabindex="-1"/);
  assert.match(html, /<footer id="sources"/);
  assert.match(html, /<script type="module" src="\.\/js\/app\.js"/);
  for (const token of ['ink', 'muted', 'green', 'pale', 'line', 'paper', 'gold', 'red', 'amber', 'radius']) {
    const pattern = new RegExp(`--${token}\\s*:\\s*([^;]+)`);
    assert.equal(css.match(pattern)[1].trim(), pokerCss.match(pattern)[1].trim());
  }
  assert.equal(css.match(/font-family:\s*([^;]+);/)[1].replaceAll(/\s/g, ''), pokerCss.match(/font-family:\s*([^;]+);/)[1].replaceAll(/\s/g, ''));
  assert.match(css, /:focus-visible/);
  assert.match(css, /outline:\s*3px solid #d1a750/);
  assert.match(css, /\.skip-link:focus/);
  assert.match(css, /@media\s*\(max-width:\s*400px\)/);
  assert.match(css, /grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /table-layout:\s*fixed/);
  assert.match(css, /overflow-wrap:\s*anywhere/);
  assert.doesNotMatch(css, /overflow-x:\s*hidden/);
  const { host, store, documentRoot } = setupView();
  renderLesson(host, 1, store);
  assert.equal(tag(byId(documentRoot, 'chapter-nav'), 'a').length, 6);
  assert.ok(tag(host, 'input').every(input => input.getAttribute('type') === 'radio' && tag(host, 'label').some(label => label.getAttribute('for') === input.getAttribute('id'))));
  assert.ok(tag(host, 'form').every(form => tag(form, 'legend').length === 1));
});

test('源码独立、无数据库接口、无远程依赖，模块语法有效', async () => {
  const jsFiles = (await readdir(resolve(root, 'js'))).filter(name => name.endsWith('.js')).map(name => `js/${name}`);
  const runtimeFiles = ['index.html', 'styles.css', 'server.py', 'favicon.svg', ...jsFiles];
  const forbiddenDatabase = new RegExp('indexed' + 'db', 'i');
  for (const file of runtimeFiles) {
    const source = await read(file);
    assert.doesNotMatch(source, forbiddenDatabase, file);
    assert.doesNotMatch(source, /Poker-Lab|Math\.random|\bfetch\s*\(|XMLHttpRequest|sessionStorage|\.innerHTML\s*=/, file);
    if (file.endsWith('.js')) {
      command(process.execPath, ['--check', file]);
      for (const match of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        const imported = resolve(root, dirname(file), match[1]);
        assert.ok(match[1].startsWith('./'));
        assert.ok(!relative(root, imported).startsWith(`..${sep}`));
        await readFile(imported);
      }
    }
  }
  assert.deepEqual(JSON.parse(await read('package.json')).dependencies ?? {}, {});
});

test('Python静态处理器离线检查：安全头、403、越界、MIME；零监听端口', async () => {
  serverReport = JSON.parse(command('python3', ['-B', 'tests/check-server.py']));
  assert.equal(serverReport.httpServerStarted, false);
  assert.equal(serverReport.socketsOpened, 0);
  assert.ok(serverReport.passed >= 20);
  await writeFile(resolve(root, 'evidence/server-checks.json'), `${JSON.stringify(serverReport, null, 2)}\n`);
});

test('收尾：Poker-Lab 全部文件哈希未变，写入逐文件快照与对比证据', () => pokerSnapshot(true));

const startedAt = new Date().toISOString();
const started = performance.now();
console.log('GUANDAN-G0 离线验收（以 TASK.md 为准：6 节、20 题；不启动 HTTP 服务）');
for (const entry of tests) {
  try {
    await entry.run();
    results.push({ name: entry.name, passed: true });
    console.log(`✓ ${results.length}. ${entry.name}`);
  } catch (error) {
    results.push({ name: entry.name, passed: false, error: error.stack || String(error) });
    await writeReport(false);
    console.error(`✗ ${entry.name}\n${error.stack || error}\n按任务边界停止，不继续执行后续检查。`);
    process.exit(1);
  }
}
await writeReport(true);
console.log(`\nPASS ${results.length}/${tests.length} · Python 安全检查 ${serverReport.passed}/${serverReport.passed} · HTTP 服务未启动`);

async function writeReport(passed) {
  const report = {
    task: 'GUANDAN-G0', startedAt, completedAt: new Date().toISOString(),
    passed, total: tests.length, executed: results.length, passedCount: results.filter(result => result.passed).length,
    durationMs: Math.round(performance.now() - started),
    lessonCount: LESSONS.length, questionCount: QUESTION_COUNT,
    note: 'TASK.md 第四节实际为20题，全部保留。',
    httpServerStarted: false,
    browserLayoutVerified: false,
    results,
  };
  await writeFile(resolve(root, 'evidence/g0-results.json'), `${JSON.stringify(report, null, 2)}\n`);
}
