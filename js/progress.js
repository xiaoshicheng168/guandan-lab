import { LESSONS, QUESTION_COUNT } from './rules-content.js';

export const PROGRESS_KEY = 'guandan-lab:progress';
const questions = new Map(LESSONS.flatMap(lesson => lesson.questions.map(question => [question.id, question])));

function stableHash(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return hash >>> 0;
}

export function choicesFor(lesson, questionIndex) {
  const question = lesson.questions[questionIndex];
  // 按题目 id 与选项文字的稳定哈希排序；同题刷新不变，不改动原始选项。
  return question.options
    .map((value, index) => ({ value, index, hash: stableHash(`${question.id}:${value}`) }))
    .sort((left, right) => left.hash - right.hash || left.index - right.index)
    .map(option => option.value);
}

export function gradeAnswer(questionId, value) {
  const question = questions.get(questionId);
  return Boolean(question && value === question.answer);
}

export function sanitizeProgress(raw) {
  const clean = { version: 1, lesson: 1, answers: {} };
  if (!raw || raw.version !== 1) return clean;
  if (Number.isInteger(raw.lesson) && raw.lesson >= 1 && raw.lesson <= LESSONS.length) clean.lesson = raw.lesson;
  if (!raw.answers || typeof raw.answers !== 'object' || Array.isArray(raw.answers)) return clean;
  for (const [id, question] of questions) {
    const entry = Object.hasOwn(raw.answers, id) ? raw.answers[id] : null;
    if (entry && question.options.includes(entry.value)) {
      clean.answers[id] = { value: entry.value, checked: entry.checked === true };
    }
  }
  return clean;
}

export class ProgressStore {
  constructor(storageFactory = () => globalThis.localStorage) {
    this.data = sanitizeProgress(null);
    this.storage = null;
    this.status = '进度保存在此浏览器。';
    try {
      this.storage = storageFactory();
      if (!this.storage) throw new Error('Storage unavailable');
      const saved = this.storage.getItem(PROGRESS_KEY);
      if (saved !== null) this.data = sanitizeProgress(JSON.parse(saved));
    } catch {
      this.status = this.storage
        ? '旧进度无法读取，已从空白进度开始。'
        : '浏览器存储不可用，本次进度仅在当前页面保留。';
    }
  }

  save() {
    if (!this.storage) return false;
    try {
      this.storage.setItem(PROGRESS_KEY, JSON.stringify(this.data));
      this.status = '进度已保存在此浏览器。';
      return true;
    } catch {
      this.status = '进度未能保存，刷新后可能丢失；仍可继续学习。';
      return false;
    }
  }

  selectLesson(id) {
    if (!Number.isInteger(id) || id < 1 || id > LESSONS.length) return false;
    this.data.lesson = id;
    this.save();
    return true;
  }

  selectAnswer(id, value) {
    if (!questions.get(id)?.options.includes(value)) return false;
    this.data.answers[id] = { value, checked: false };
    this.save();
    return true;
  }

  checkAnswer(id) {
    if (!this.data.answers[id]) return false;
    this.data.answers[id].checked = true;
    this.save();
    return true;
  }

  summary() {
    const lessons = LESSONS.map(lesson => {
      let checked = 0;
      let correct = 0;
      for (const question of lesson.questions) {
        const entry = this.data.answers[question.id];
        if (entry?.checked) {
          checked += 1;
          if (gradeAnswer(question.id, entry.value)) correct += 1;
        }
      }
      return { id: lesson.id, total: lesson.questions.length, checked, correct };
    });
    return {
      total: QUESTION_COUNT,
      checked: lessons.reduce((sum, lesson) => sum + lesson.checked, 0),
      correct: lessons.reduce((sum, lesson) => sum + lesson.correct, 0),
      lessons,
    };
  }
}
