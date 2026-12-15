import { element } from './content-renderer.js';
import { TYPE_NAMES } from './engine/index.js';
import { isBomb } from './ai.js';
import { HONESTY, summarize } from './recording.js';
import { playedCards } from './game-view.js';
import { SEATS, TEAMS, choiceText, playText, resultText, tributeText, downloadReport } from './review-export.js';

export function createReviewView(host, store, { download = downloadReport } = {}) {
  let selectedId = null, filter = 'all';
  const title = element('h1', { id: 'review-title', tabindex: '-1' }, '复盘：回看选择，再谈判断。');
  const honesty = element('div', { class: 'review-honesty panel' });
  honesty.append(...HONESTY.map(text => element('p', {}, text)));
  const picker = element('select', { id: 'review-match', 'aria-label': '选择复盘场次' });
  const storageStatus = element('p', { id: 'review-storage', role: 'status', class: 'note' });
  const summary = element('section', { id: 'review-summary', class: 'review-summary panel', 'aria-label': '场次摘要' });
  const controls = element('div', { class: 'review-controls' });
  const filters = element('div', { class: 'review-filters', role: 'group', 'aria-label': '筛选决策点' });
  const list = element('div', { id: 'review-decisions' });
  const message = element('p', { id: 'review-export-status', role: 'status' });
  const buttons = new Map();
  for (const [value, label] of [['all', '全部'], ['deviation', '只看偏离'], ['bomb', '只看用了炸弹']]) {
    const button = element('button', { id: `review-filter-${value}`, class: 'button secondary', type: 'button' }, label);
    button.addEventListener('click', () => { filter = value; renderList(); });
    filters.append(button); buttons.set(value, button);
  }
  controls.append(filters);
  for (const [format, label] of [['json', '导出 JSON'], ['markdown', '导出 Markdown']]) {
    const button = element('button', { id: `review-export-${format}`, type: 'button', class: 'button primary' }, label);
    button.addEventListener('click', () => {
      const record = current(); if (!record) return;
      try { download(record, format); message.textContent = '已发起文件下载，请在浏览器下载列表查看。'; }
      catch { message.textContent = '文件下载未能发起，记录仍保留，可再次导出。'; }
    });
    controls.append(button);
  }
  host.replaceChildren(element('p', { class: 'eyebrow' }, 'GUANDAN / REVIEW'), title, honesty,
    element('label', { for: 'review-match' }, '场次（最近 5 场，含未完成记录）'), picker, storageStatus, summary, controls, message, list);
  const current = () => store.list().find(r => r.id === selectedId);
  picker.addEventListener('change', () => { selectedId = picker.value; message.textContent = ''; renderSummary(); renderList(); });

  function renderSummary() {
    const r = current();
    summary.replaceChildren(element('h2', {}, '场次摘要'));
    if (!r) { summary.append(element('p', {}, '尚无记录，先到「打一局」完成一次动作。')); return; }
    const s = summarize(r);
    summary.append(element('p', { id: 'review-result' }, `${s.result} · ${r.startedAt}`));
    const metrics = element('dl', { class: 'review-metrics' });
    for (const [key, label] of [['deals', '副数'], ['yourActions', '你的动作数'], ['suboptimal', 'suboptimal'], ['costlier', 'costlier'], ['bombs', '用炸弹'], ['passes', '过牌']]) {
      const item = element('div'); item.append(element('dt', {}, label), element('dd', { id: `review-count-${key}` }, String(s[key]))); metrics.append(item);
    }
    summary.append(metrics, element('p', {}, `已完成 ${s.completedDeals} 副 · 总动作 ${s.totalActions} · 你方等级 ${s.levels[0]} / 对方等级 ${s.levels[1]}`),
      element('p', { class: 'note' }, '只看偏离筛选 suboptimal / costlier；none 仅表示未触发机械条件。用时包含其他席位行动及副间等待，并非纯思考时间。'));
  }
  function selectionPanel(label, choice, highlight) {
    const panel = element('section', { class: `review-choice${highlight ? ' review-highlight' : ''}` });
    panel.append(element('h4', {}, label), element('p', {}, choiceText(choice)));
    if (choice?.play) panel.append(playedCards('', choice.play.cards, choice.play));
    if (choice?.reason) panel.append(element('p', { class: 'note' }, choice.reason));
    return panel;
  }
  function decisionNode(d) {
    const deviates = ['suboptimal', 'costlier'].includes(d.deviation);
    const node = element('details', { class: 'review-decision', 'data-step': d.step, 'data-deviation': d.deviation });
    node.append(element('summary', {}, `第 ${d.round} 圈 · 第 ${d.step} 步 · ${d.chosen.action === 'pass' ? '过牌' : TYPE_NAMES[d.chosen.play.type]} · ${d.deviation}`));
    const body = element('div', { class: 'review-detail' });
    body.append(element('p', {}, `打 ${d.level} · 副内第 ${d.dealStep} 步 · 用时 ${d.elapsedMs} ms · ${d.countsBefore.map(c => `${SEATS[c.seat]}剩 ${c.count} 张`).join('；')}`),
      element('h4', {}, '出牌前手牌'), playedCards('', d.handBefore, null), element('h4', {}, '当前最大牌'),
      element('p', {}, d.maximum ? `${SEATS[d.maximum.seat]} · ${playText(d.maximum)}` : '无，由你领出'));
    if (d.maximum) body.append(playedCards('', d.maximum.cards, d.maximum));
    body.append(element('h4', {}, `合法出法 · 共 ${d.legalMovesTotal} 条，保存 ${d.legalMoves.length} 条${d.legalMovesTruncated ? '（已截断）' : ''}`),
      element('p', { class: 'note' }, '按牌型各展示一组代表出法；导出含已保存的全部条目。引擎不穷举等价实体组合，实际选择、偏离依据和参考优先；偏离按截断前全部出法比较。'));
    const groups = new Map();
    for (const p of d.legalMoves) if (!groups.has(p.type)) groups.set(p.type, p);
    for (const p of groups.values()) {
      const sample = element('div', { class: 'review-move' });
      sample.append(element('p', {}, playText(p)), playedCards('', p.cards, p)); body.append(sample);
    }
    if (!groups.size) body.append(element('p', {}, '没有能压过的出法，可过牌。'));
    const choices = element('div', { class: 'review-choices' });
    choices.append(selectionPanel('你的选择', d.chosen, deviates), selectionPanel('参考选择 · 入门 AI', d.reference, false));
    body.append(choices, element('p', { class: deviates ? 'review-deviation-note' : 'note' }, d.deviationDetail));
    node.append(body); return node;
  }
  function renderList() {
    for (const [value, button] of buttons) button.setAttribute('aria-pressed', String(value === filter));
    list.replaceChildren();
    const r = current(); if (!r) return;
    const decisions = r.decisions.filter(d => filter === 'all' || (filter === 'deviation'
      ? ['suboptimal', 'costlier'].includes(d.deviation) : d.chosen.action === 'play' && isBomb(d.chosen.play)));
    list.append(element('p', { id: 'review-visible-count', role: 'status' }, `显示 ${decisions.length} / ${r.decisions.length} 个决策点。`));
    for (const deal of r.deals) {
      const group = element('section', { class: 'review-deal panel', 'data-deal': deal.deal });
      group.append(element('h2', {}, `第 ${deal.deal} 副 · 打 ${deal.level}`),
        element('p', {}, `${resultText(deal)}。首圈由${SEATS[deal.leadSeat]}领出。`));
      if (deal.upgrade) group.append(element('p', {}, `${TEAMS[deal.upgrade.winner]}升 ${deal.upgrade.steps} 级；${deal.upgrade.beforeLevels[deal.upgrade.winner]} → ${deal.upgrade.levels[deal.upgrade.winner]}。${deal.upgrade.passedA ? '已过 A。' : deal.upgrade.aMessage}`));
      group.append(element('p', {}, `本副开局贡还：${tributeText(deal.tribute)}`), element('p', {}, `下一副贡还：${tributeText(deal.nextTribute)}`));
      const subset = decisions.filter(d => d.deal === deal.deal);
      group.append(...subset.map(decisionNode));
      if (!subset.length) group.append(element('p', {}, '此副没有符合筛选的已完成决策。'));
      list.append(group);
    }
  }
  function refresh() {
    const records = store.list();
    if (!records.some(r => r.id === selectedId)) selectedId = records[0]?.id || null;
    picker.replaceChildren(...records.map(r => element('option', { value: r.id }, `${r.startedAt} · ${r.summary.result}`)));
    picker.value = selectedId || ''; picker.disabled = !records.length;
    storageStatus.textContent = store.status;
    for (const b of controls.childNodes) if (b.tagName === 'BUTTON' || b.tagName === 'button') b.disabled = !records.length;
    renderSummary(); renderList();
  }
  refresh();
  return { refresh, focus: () => title.focus() };
}
