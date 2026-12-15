import { LESSONS, SOURCES, VARIANT } from './rules-content.js';
import { choicesFor, gradeAnswer } from './progress.js';
import { element, appendInline, renderMarkdown } from './content-renderer.js';
import { renderComparisonDemo, renderWildcardDemo } from './demos.js';

export function renderNavigation(nav) {
  for (const lesson of LESSONS) {
    const link = element('a', { href: `#lesson-${lesson.id}`, class: 'chapter-link', id: `chapter-${lesson.id}` });
    link.append(element('span', {}, lesson.title), element('small', { id: `chapter-progress-${lesson.id}` }, `答对 0 / ${lesson.questions.length}`));
    nav.append(link);
  }
}

export function updateProgress(store) {
  const summary = store.summary();
  document.getElementById('progress-summary').textContent = `已核对 ${summary.checked} / ${summary.total} 题 · 答对 ${summary.correct} 题`;
  const meter = document.getElementById('quiz-progress');
  meter.max = summary.total;
  meter.value = summary.correct;
  meter.textContent = `${summary.correct} / ${summary.total}`;
  document.getElementById('storage-status').textContent = store.status;
  for (const lesson of summary.lessons) {
    document.getElementById(`chapter-progress-${lesson.id}`).textContent = `答对 ${lesson.correct} / ${lesson.total}`;
    const link = document.getElementById(`chapter-${lesson.id}`);
    if (store.data.lesson === lesson.id) link.setAttribute('aria-current', 'step');
    else link.removeAttribute('aria-current');
  }
}

function renderQuiz(lesson, store) {
  const section = element('section', { class: 'quiz', 'aria-labelledby': 'quiz-title' });
  section.append(element('h3', { id: 'quiz-title' }, lesson.quizLabel), element('p', {}, '选择答案后点击「核对答案」，可修改答案并再次核对。'));
  lesson.questions.forEach((question, index) => {
    const form = element('form', { class: 'quiz-form', 'aria-label': question.question });
    const fieldset = element('fieldset', { 'aria-describedby': `${question.id}-feedback` });
    const legend = element('legend');
    legend.append(element('span', { 'aria-hidden': 'true' }, `${index + 1}. `), element('span', {}, question.question));
    const choices = element('div', { class: 'choices' });
    const feedback = element('p', { id: `${question.id}-feedback`, class: 'feedback', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
    function showFeedback() {
      const entry = store.data.answers[question.id];
      if (!entry?.checked) {
        feedback.textContent = '';
        feedback.className = 'feedback';
        return;
      }
      const correct = gradeAnswer(question.id, entry.value);
      feedback.className = `feedback ${correct ? 'correct' : 'incorrect'}`;
      feedback.textContent = `${correct ? '回答正确。' : '回答不正确。'}正确答案：${question.answer}`;
    }
    choicesFor(lesson, index).forEach((answer, optionIndex) => {
      const id = `${question.id}-option-${optionIndex}`;
      const label = element('label', { class: 'choice', for: id });
      const input = element('input', { type: 'radio', id, name: question.id, value: answer, required: '' });
      input.checked = store.data.answers[question.id]?.value === answer;
      input.addEventListener('change', () => {
        store.selectAnswer(question.id, answer);
        showFeedback();
        updateProgress(store);
      });
      label.append(input, element('span', {}, answer));
      choices.append(label);
    });
    const submit = element('button', { class: 'button secondary', type: 'submit' }, '核对答案');
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!store.checkAnswer(question.id)) {
        feedback.textContent = '请先选择一个答案。';
        return;
      }
      showFeedback();
      updateProgress(store);
    });
    fieldset.append(legend, choices, submit, feedback);
    form.append(fieldset);
    showFeedback();
    section.append(form);
  });
  return section;
}

export function renderLesson(host, id, store) {
  const lesson = LESSONS[id - 1];
  host.setAttribute('aria-busy', 'true');
  const title = element('h2', { id: 'lesson-title', class: 'lesson-title', tabindex: '-1' }, lesson.title);
  const copy = element('div', { class: 'rule-copy' });
  copy.append(renderMarkdown(lesson.ruleMarkdown));
  host.replaceChildren(element('p', { class: 'lesson-kicker' }, `规则入门 / ${String(id).padStart(2, '0')}`), title, copy);
  if (id === 4) host.append(renderComparisonDemo());
  if (id === 5) host.append(renderWildcardDemo());
  host.append(renderQuiz(lesson, store));
  const pager = element('nav', { class: 'lesson-pager', 'aria-label': '按顺序浏览课程' });
  if (id > 1) pager.append(element('a', { class: 'button secondary', href: `#lesson-${id - 1}` }, `← 上一节：${LESSONS[id - 2].title.split(' · ')[1]}`));
  if (id < LESSONS.length) pager.append(element('a', { class: 'button primary', href: `#lesson-${id + 1}` }, `下一节：${LESSONS[id].title.split(' · ')[1]} →`));
  else pager.append(element('a', { class: 'button primary', href: '#lesson-1' }, '回到第一节'));
  host.append(pager);
  host.setAttribute('aria-busy', 'false');
  updateProgress(store);
  return title;
}

export function renderSources(host) {
  host.append(element('h2', {}, '规则来源'));
  const sources = element('ul', { class: 'source-list' });
  for (const source of SOURCES) {
    const item = element('li');
    if (source.startsWith('参考条目：')) {
      const url = source.slice('参考条目：'.length);
      item.append(document.createTextNode('参考条目：'), element('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url));
    } else item.textContent = source;
    sources.append(item);
  }
  const variant = element('section', { class: 'variant', 'aria-labelledby': 'variant-title' });
  variant.append(element('h2', { id: 'variant-title' }, '变体提示'), appendInline(element('blockquote'), VARIANT));
  variant.append(element('label', { for: 'variant-notes' }, '记录你们牌局的差异'), element('textarea', { id: 'variant-notes', rows: 3, maxlength: 2000, 'aria-describedby': 'variant-note' }), element('p', { id: 'variant-note', class: 'note' }, '差异记录仅在本次页面中保留，刷新后清空；小测按本模块规则判分。'));
  host.append(sources, variant);
}
