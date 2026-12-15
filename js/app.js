import { LESSONS } from './rules-content.js';
import { ProgressStore } from './progress.js';
import { renderNavigation, renderLesson, renderSources } from './rules-view.js';
import { createGameView } from './game-view.js';
import { MatchStore } from './match-store.js';
import { createReviewView } from './review-view.js';

const store = new ProgressStore();
const host = document.getElementById('lesson');
const rulesView = document.getElementById('rules-view');
const gameHost = document.getElementById('game-view');
const rulesEntry = document.getElementById('rules-entry');
const playEntry = document.getElementById('play-entry');
const reviewEntry = document.getElementById('review-entry');
const reviewHost = document.getElementById('review-view');
const matches = new MatchStore();
let review;
function updateReviewEntry() {
  const available = matches.list().length > 0;
  if (!reviewEntry) return;
  reviewEntry.setAttribute('aria-disabled', String(!available));
  if (available) reviewEntry.setAttribute('href', '#review'); else reviewEntry.removeAttribute('href');
  reviewEntry.setAttribute('tabindex', available ? '0' : '-1');
}
updateReviewEntry();
rulesEntry.setAttribute('href', `#lesson-${store.data.lesson}`);
let game;
let renderedLesson = null;
renderNavigation(document.getElementById('chapter-nav'));
renderSources(document.getElementById('sources'));

export function showRoute(moveFocus = false) {
  if (location.hash === '#review' && reviewHost && matches.list().length) {
    game?.pause();
    rulesView.hidden = true; gameHost.hidden = true; reviewHost.hidden = false;
    rulesEntry.removeAttribute('aria-current'); playEntry.removeAttribute('aria-current');
    reviewEntry.setAttribute('aria-current', 'page');
    review ||= createReviewView(reviewHost, matches); review.refresh();
    document.getElementById('view-name').textContent = '复盘'; document.title = '复盘 · 掼蛋-Lab';
    if (moveFocus) review.focus();
    return;
  }
  if (location.hash === '#review') history.replaceState(null, '', `#lesson-${store.data.lesson}`);
  if (location.hash === '#play') {
    rulesView.hidden = true;
    gameHost.hidden = false;
    rulesEntry.removeAttribute('aria-current');
    playEntry.setAttribute('aria-current', 'page');
    document.getElementById('view-name').textContent = '打一局';
    if (reviewHost) reviewHost.hidden = true;
    reviewEntry?.removeAttribute('aria-current');
    game ||= createGameView(gameHost, { recordStore: matches, onRecordsChange: updateReviewEntry });
    game.resume();
    document.title = '打一局 · 掼蛋-Lab';
    if (moveFocus) game.focus();
    return;
  }
  const match = location.hash.match(/^#lesson-([1-6])$/);
  // The skip link and footer anchors must retain their native behavior.
  if (!match && moveFocus && location.hash !== '') return;
  const id = match ? Number(match[1]) : store.data.lesson;
  const changed = id !== store.data.lesson;
  if (changed) store.selectLesson(id);
  if (!match && location.hash !== '#main') history.replaceState(null, '', `#lesson-${id}`);
  rulesView.hidden = false;
  game?.pause();
  if (reviewHost) reviewHost.hidden = true;
  reviewEntry?.removeAttribute('aria-current');
  gameHost.hidden = true;
  playEntry.removeAttribute('aria-current');
  rulesEntry.setAttribute('aria-current', 'page');
  rulesEntry.setAttribute('href', `#lesson-${id}`);
  document.getElementById('view-name').textContent = '规则入门';
  if (renderedLesson !== id) {
    renderLesson(host, id, store);
    renderedLesson = id;
  }
  document.title = `${LESSONS[id - 1].title} · 掼蛋-Lab`;
  if (moveFocus) document.getElementById('lesson-title').focus();
}

window.addEventListener('hashchange', () => showRoute(true));
showRoute();

// PWA：注册 Service Worker 以支持离线（首次联网加载后，断网可玩）
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
