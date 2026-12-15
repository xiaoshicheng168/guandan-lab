import { element } from './content-renderer.js';
import { identify, compare, interpretationKey, TYPE_NAMES, power, naturalPower, isWild } from './engine/index.js';
import { decide, observeTable, AI_DELAY_MS } from './ai.js';
import { Match } from './match.js';
import { MatchRecorder, HONESTY } from './recording.js';
import { MatchStore } from './match-store.js';

const SEATS = ['你', '右侧对手', '对家（队友）', '左侧对手'];
const TEAMS = ['你方', '对方'];
const PLACES = ['上游', '二游', '三游', '下游'];
const SUITS = { S: '♠', H: '♥', D: '♦', C: '♣' };
const SUIT_NAMES = { S: '黑桃', H: '红桃', D: '方块', C: '梅花' };
const copyMark = id => id.startsWith('0-') ? '①' : id.startsWith('1-') ? '②' : '';
const face = c => c.rank === 'SJ' ? '小王' : c.rank === 'BJ' ? '大王' : `${SUITS[c.suit]}${c.rank}`;
const powerName = (p, level) => p === 15 ? `级牌 ${level}` : ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 16: '小王', 17: '大王' }[p] || p);
export function playLabel(play, level) {
  const substitutions = play.wildUse.map(w => `红桃${level}${copyMark(w.wildId)} 作 ${face({ rank: w.asRank, suit: w.asSuit })}`).join('；');
  return `${TYPE_NAMES[play.type]} · ${play.size} 张 · 比较点 ${powerName(play.power, level)}${substitutions ? `（${substitutions}）` : ''}`;
}

// Presentation copies only: keep physical cards, declarations and hand order intact.
export function cardsForDisplay(cards, play) {
  const resolved = new Map(play?.canonical.map(card => [card.id, card]));
  const display = cards.map(card => ({ ...(resolved.get(card.id) || card) }));
  if (!play || play.type === 'single') return display;
  const run = ['straight', 'straightFlush', 'tripleRun', 'tripleLadder'].includes(play.type);
  const point = card => run && card.rank === 'A' && play.power < 14 ? 1 : naturalPower(card);
  const counts = new Map();
  for (const card of display) counts.set(card.rank, (counts.get(card.rank) || 0) + 1);
  return display.sort((a, b) => (play.type === 'triplePair' ? counts.get(b.rank) - counts.get(a.rank) : 0)
    || point(a) - point(b) || a.id.localeCompare(b.id));
}

export function playedCards(id, cards, play) {
  const row = element('div', { ...(id ? { id } : {}), class: 'game-played-cards' });
  row.append(...cardsForDisplay(cards, play).map(card => element('span', {
    class: 'game-played-card', 'data-card-id': card.id,
  }, face(card))));
  return row;
}

export function createGameView(host, {
  tableFactory,
  matchFactory = () => new Match({ tableFactory }),
  schedule = (callback, delay) => setTimeout(callback, delay), cancel = id => clearTimeout(id),
  recordStore = new MatchStore(), onRecordsChange = () => {}, recorderOptions = {},
} = {}) {
  let match = matchFactory();
  let table = match.table;
  const makeRecorder = () => new MatchRecorder(match, { ...recorderOptions,
    onChange(record) { recordStore.save(record); onRecordsChange(record); } });
  let recording = makeRecorder();
  let selected = new Set();
  let interpretations = [];
  let declaration = null;
  let timer = null;
  let generation = 0;
  let destroyed = false;
  let paused = false;
  let lastDeviation = null;
  let selectedReturn = null;
  let recent = [null, null, null, null];
  for (const trick of [...table.history, table.trick]) for (const record of trick.records) recent[record.seat] = record;
  const handButtons = new Map();
  const title = element('h1', { id: 'game-title', tabindex: '-1' }, '打一场，从 2 打到过 A。');
  const restart = element('button', { id: 'game-restart', class: 'button secondary', type: 'button' }, '重新发牌');
  const heading = element('div', { class: 'game-heading' });
  const titleGroup = element('div');
  titleGroup.append(element('p', { class: 'eyebrow' }, 'GUANDAN / PLAY TABLE'), title);
  heading.append(titleGroup, restart);
  const notice = element('p', { id: 'game-limit', class: 'game-notice' }, '当前为入门级 AI，会跟牌与保留结构，但不会算牌');
  const honesty = element('p', { class: 'game-ai-boundary' }, '启发式入门级 AI：会用最小代价跟牌、不压队友、保留牌型结构、关键时刻用炸弹；不记牌、不推断对手手牌、不做概率计算、不做深度搜索。因此会显得比真人弱，这是预期结果。');
  const reviewHonesty = element('p', { id: 'game-review-honesty', class: 'game-ai-boundary' }, HONESTY.join(''));
  const recordStatus = element('p', { id: 'game-record-status', class: 'game-ai-boundary', role: 'status' });
  const thoughtLabel = element('label', { class: 'game-thought-toggle', for: 'game-ai-thoughts' });
  const thoughtToggle = element('input', { id: 'game-ai-thoughts', type: 'checkbox', checked: '' });
  thoughtToggle.checked = true;
  thoughtLabel.append(thoughtToggle, '显示 AI 思路');
  const meta = element('p', { id: 'game-meta', class: 'game-meta' });
  const matchMeta = element('p', { id: 'game-match-meta', class: 'game-match-meta', role: 'status', 'aria-live': 'polite' });
  const variant = element('p', { class: 'game-ai-boundary' }, '进贡／还贡按江苏（淮安）规则，实际牌局请以当地约定为准。');
  const board = element('section', { class: 'game-table', 'aria-label': '四人牌桌' });
  const seatNodes = [0, 1, 2, 3].map(seat => element('div', { id: `game-seat-${seat}`, class: `game-seat seat-${seat}` }));
  const center = element('div', { id: 'game-center', class: 'game-center', 'aria-live': 'polite' });
  board.append(...seatNodes, center);
  const outcome = element('section', { id: 'game-result', class: 'game-result panel', 'aria-label': '本副游数', 'aria-live': 'polite' });
  outcome.hidden = true;
  const tributePanel = element('section', { id: 'game-tribute', class: 'game-result panel', 'aria-label': '副间进贡与还贡' });
  tributePanel.hidden = true;
  const nextButton = element('button', { id: 'game-next', class: 'button primary', type: 'button' }, '下一副');
  nextButton.hidden = true;
  const handPanel = element('section', { class: 'game-hand-panel panel', 'aria-labelledby': 'game-hand-title' });
  const handTitle = element('h2', { id: 'game-hand-title' });
  const handHelp = element('p', { class: 'note', id: 'game-hand-help' }, '点击选牌，再点一次取消。手机上可左右滑动两行手牌；红桃级牌标有「配」。');
  const handScroll = element('div', { id: 'game-hand-scroll', class: 'game-hand-scroll', tabindex: '0', role: 'region', 'aria-label': '可横向滚动的手牌', 'aria-describedby': 'game-hand-help' });
  const hand = element('div', { id: 'game-hand', class: 'game-hand', role: 'group', 'aria-label': '你的手牌' });
  handScroll.append(hand);
  const selection = element('p', { id: 'game-selection', role: 'status' }, '未选牌');
  const declarationPanel = element('div', { class: 'game-declaration' });
  const declarationSelect = element('select', { id: 'game-declaration', 'aria-describedby': 'game-declaration-help' });
  declarationPanel.append(element('label', { for: 'game-declaration' }, '按以下解释出牌'), declarationSelect,
    element('p', { id: 'game-declaration-help', class: 'note' }, '逢人配可能有多种解释；出牌前可切换牌型和替代方案。'));
  const controls = element('div', { class: 'game-actions' });
  const playButton = element('button', { id: 'game-play', class: 'button primary', type: 'button' }, '出牌');
  const passButton = element('button', { id: 'game-pass', class: 'button secondary', type: 'button', 'aria-describedby': 'game-pass-reason' }, '过牌');
  const hintButton = element('button', { id: 'game-hint', class: 'button secondary', type: 'button' }, '提示');
  const clearButton = element('button', { id: 'game-clear', class: 'button secondary', type: 'button' }, '取消选择');
  controls.append(playButton, passButton, hintButton, clearButton);
  const passReason = element('p', { id: 'game-pass-reason', class: 'note' });
  const status = element('p', { id: 'game-status', class: 'game-status', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const deviationFeedback = element('p', { id: 'game-deviation', class: 'game-status', role: 'status', 'aria-live': 'polite' });
  deviationFeedback.hidden = true;
  const hints = element('div', { id: 'game-hints', class: 'game-hints', 'aria-live': 'polite' });
  handPanel.append(handTitle, handHelp, handScroll, selection, declarationPanel, controls, passReason, status, hints);
  host.replaceChildren(matchMeta, heading, notice, honesty, reviewHonesty, recordStatus, variant, thoughtLabel, meta, board, deviationFeedback, outcome, tributePanel, nextButton, handPanel);

  function selectedCards() { return table.hands[0].filter(c => selected.has(c.id)); }
  function ownTurn() { return !destroyed && !paused && match.phase === 'playing' && table.turnSeat === 0 && !table.ended && !table.unresolved; }
  function setStatus(text) { status.textContent = text; }
  function updateControls() {
    playButton.disabled = !ownTurn() || !selected.size;
    hintButton.disabled = !ownTurn();
    clearButton.disabled = !selected.size;
    passButton.disabled = !ownTurn() || !table.trick.maximum;
    passReason.textContent = table.ended ? '本副已结束。' : !table.hands[0].length ? '你已出完手牌。' :
      !ownTurn() ? '当前未轮到你，请等待。' : !table.trick.maximum ? '本圈由你领出，必须先出牌，不能过牌。' : '可以过牌，保留当前手牌。';
    for (const button of handButtons.values()) button.disabled = !ownTurn();
  }
  function updateSelection(preferred = null) {
    for (const [id, button] of handButtons) button.setAttribute('aria-pressed', String(selected.has(id)));
    const cards = selectedCards();
    interpretations = identify(cards, table.level);
    const winning = interpretations.filter(p => !table.trick.maximum || compare(p, table.trick.maximum.play, table.level) === 1);
    if (winning.length) interpretations = winning;
    let index = preferred ? interpretations.findIndex(p => interpretationKey(p) === interpretationKey(preferred)) : 0;
    if (index < 0) index = 0;
    declaration = interpretations[index] || null;
    declarationSelect.replaceChildren(...interpretations.map((p, i) => element('option', { value: i }, playLabel(p, table.level))));
    declarationSelect.value = String(index);
    declarationPanel.hidden = !interpretations.length;
    renderSelection();
    updateControls();
  }
  function renderSelection() {
    selection.textContent = selected.size ? `已选 ${selected.size} 张：${cardsForDisplay(selectedCards(), declaration).map(face).join(' ')}` : '未选牌';
  }
  function renderHand() {
    handButtons.clear();
    const cards = [...table.hands[0]].sort((a, b) => power(a, table.level) - power(b, table.level) || a.id.localeCompare(b.id));
    hand.replaceChildren(...cards.map((card, index) => {
      const wild = isWild(card, table.level);
      const button = element('button', { type: 'button', class: `game-card${card.suit === 'H' || card.suit === 'D' || card.rank === 'BJ' ? ' red' : ''}${wild ? ' wild' : ''}`,
        'data-card-id': card.id, 'aria-pressed': 'false', 'aria-label': `${SUIT_NAMES[card.suit] || ''}${card.rank === 'SJ' ? '小王' : card.rank === 'BJ' ? '大王' : card.rank}${wild ? `，逢人配${copyMark(card.id)}` : ''}，手牌第 ${index + 1} 张` });
      button.append(element('strong', { 'aria-hidden': 'true', class: card.rank === '10' ? 'rank-10' : '' }, face(card)), element('small', { 'aria-hidden': 'true' }, wild ? `配${copyMark(card.id)}` : card.rank === table.level ? '级牌' : ''));
      button.addEventListener('click', () => {
        if (!ownTurn()) return;
        if (selected.has(card.id)) selected.delete(card.id); else selected.add(card.id);
        updateSelection();
      });
      handButtons.set(card.id, button);
      return button;
    }));
    handTitle.textContent = `你的手牌 · ${cards.length} 张`;
    updateSelection();
  }
  function renderBoard() {
    match.settle();
    recording.sync();
    recordStatus.textContent = recordStore.status;
    deviationFeedback.hidden = !thoughtToggle.checked || lastDeviation?.deviation !== 'suboptimal';
    deviationFeedback.textContent = lastDeviation?.deviation === 'suboptimal' ? `可选出法提示：${lastDeviation.deviationDetail}（机械比较，不判对错。）` : '';
    matchMeta.textContent = `第 ${match.dealNumber} 副 · 当前级牌 ${match.playedLevel} · 你方等级 ${match.levels[0]} / 对方等级 ${match.levels[1]}`;
    meta.textContent = `当前级牌：${table.level} · 第 ${table.roundNumber} 圈 · 本圈领出：${SEATS[table.leadSeat]} · ${table.ended ? '本副结束' : table.turnSeat === null ? '等待规则确认' : `轮到${SEATS[table.turnSeat]}`}`;
    seatNodes.forEach((node, seat) => {
      const rank = (table.result || table.finishOrder).indexOf(seat);
      const last = recent[seat];
      node.replaceChildren(element('strong', {}, SEATS[seat]), element('span', { class: 'seat-count' }, `剩余 ${table.hands[seat].length} 张`),
        element('small', {}, rank >= 0 ? ['上游', '二游', '三游', '下游'][rank] : table.turnSeat === seat ? '正在出牌' : '等待'),
        element('span', { class: 'seat-action', id: `game-action-${seat}` }, !last ? '最近动作：尚未行动' : last.action === 'pass' ? '最近动作：过牌' : `最近动作：出牌 · ${TYPE_NAMES[last.play.type]} · ${last.play.size} 张`));
      if (last?.action === 'play') node.append(playedCards(`game-action-cards-${seat}`, last.cards, last.play));
      if (seat !== 0) {
        const thought = element('p', { class: 'seat-thought', id: `game-thought-${seat}` }, last?.reason || '尚未作出决策。');
        thought.hidden = !thoughtToggle.checked;
        node.append(thought);
      }
      node.setAttribute('data-active', String(table.turnSeat === seat));
    });
    const max = table.trick.maximum;
    center.replaceChildren(element('p', { class: 'game-center-label' }, '本圈最大牌'));
    if (max) {
      center.append(element('strong', {}, `${SEATS[max.seat]} · ${playLabel(max.play, table.level)}`));
      center.append(playedCards('game-played-cards', max.cards, max.play));
    } else center.append(element('p', { id: 'game-empty-trick' }, '暂无出牌，等待领出。'));
    renderSettlement();
    updateControls();
  }
  function renderSettlement() {
    outcome.hidden = !table.ended;
    handPanel.hidden = table.ended;
    nextButton.hidden = match.phase !== 'settlement';
    nextButton.disabled = !match.ready;
    tributePanel.hidden = !match.pending;
    if (!table.ended) { outcome.replaceChildren(); tributePanel.replaceChildren(); return; }
    const summary = match.settlement;
    const places = seats => seats.map(seat => `${SEATS[seat]}：${PLACES[table.result.indexOf(seat)]}`).join('；');
    outcome.replaceChildren(element('h2', {}, `第 ${match.dealNumber} 副结束 · 游数结果`),
      element('p', {}, `你与队友 · ${places([0, 2])}`), element('p', {}, `对方 · ${places([1, 3])}`),
      element('p', { id: 'game-upgrade' }, `${TEAMS[summary.winner]}升 ${summary.steps} 级：${summary.beforeLevels[summary.winner]} → ${summary.nextLevel}（最高 A）。你方等级 ${match.levels[0]} / 对方等级 ${match.levels[1]}；输方等级不变。`));
    if (match.phase === 'ended') {
      outcome.append(element('h2', { id: 'game-match-result' }, `整场结束 · ${TEAMS[match.winner]}过 A 获胜 · 共打 ${match.dealNumber} 副`));
      tributePanel.replaceChildren();
      return;
    }
    if (summary.aMessage) outcome.append(element('p', { class: 'note' }, summary.aMessage));
    const pending = match.pending;
    tributePanel.replaceChildren(element('h2', {}, `第 ${match.dealNumber + 1} 副 · 打 ${pending.level} · ${pending.resisted ? '自动抗贡' : pending.kind === 'double' ? '双下双贡' : '单下进贡'}`));
    if (pending.resisted) tributePanel.append(element('p', {}, '进贡方合计持有 2 张大王，自动抗贡：不进贡、不还贡。'));
    for (const exchange of pending.exchanges) {
      tributePanel.append(element('p', {}, `${SEATS[exchange.from]} → ${SEATS[exchange.to]} 进贡 ${face(exchange.tribute)}${copyMark(exchange.tribute.id)}；${exchange.returned
        ? `${SEATS[exchange.to]} → ${SEATS[exchange.from]} 还贡 ${face(exchange.returned)}${copyMark(exchange.returned.id)}（${exchange.returnMode === 'unique' ? '唯一合法还牌，自动' : exchange.returnMode === 'human' ? '你选择' : 'AI 自动'}）`
        : '等待你选择还贡牌。'}`));
    }
    tributePanel.append(element('p', { id: 'game-next-lead' }, `下一副首圈由${SEATS[pending.leadSeat]}领出。`));
    if (!match.ready) renderReturnChoice();
    else tributePanel.append(element('p', {}, '副间处理完成，点「下一副」开始出牌。'));
  }
  function renderReturnChoice() {
    const activeMatch = match, activePending = match.pending;
    const help = element('p', { id: 'game-return-help', class: 'note' }, '请选择一张还贡牌，再点「确认还贡」。可还自然点数 2–10（含该范围的级牌）；若全手牌都大于 10，只能还最小牌。');
    const row = element('div', { id: 'game-return-hand', class: 'game-return-hand', role: 'group', 'aria-label': '选择还贡牌', 'aria-describedby': 'game-return-help' });
    const selectionText = element('p', { id: 'game-return-selection', role: 'status' }, '未选择还贡牌');
    const error = element('p', { id: 'game-return-error', class: 'game-return-error', role: 'alert' });
    const confirm = element('button', { id: 'game-return-confirm', class: 'button primary', type: 'button' }, '确认还贡');
    confirm.disabled = !selectedReturn;
    const buttons = new Map();
    for (const card of [...match.pending.hands[0]].sort((a, b) => power(a, match.pending.level) - power(b, match.pending.level) || a.id.localeCompare(b.id))) {
      const button = element('button', { type: 'button', class: 'button secondary game-return-card', 'data-card-id': card.id,
        'aria-pressed': String(selectedReturn === card.id), 'aria-label': `还贡选择：${SUIT_NAMES[card.suit] || ''}${face(card)}${copyMark(card.id)}` }, `${face(card)}${copyMark(card.id)}`);
      button.addEventListener('click', () => {
        if (destroyed || match !== activeMatch || match.pending !== activePending || match.phase !== 'settlement' || match.ready) return;
        selectedReturn = card.id;
        for (const [id, node] of buttons) node.setAttribute('aria-pressed', String(id === card.id));
        selectionText.textContent = `准备还贡：${face(card)}${copyMark(card.id)}`;
        error.textContent = '';
        confirm.disabled = false;
      });
      buttons.set(card.id, button); row.append(button);
    }
    const chosen = match.pending.hands[0].find(card => card.id === selectedReturn);
    if (chosen) selectionText.textContent = `准备还贡：${face(chosen)}${copyMark(chosen.id)}`;
    confirm.addEventListener('click', () => {
      if (destroyed || match !== activeMatch || match.pending !== activePending || confirm.disabled) return;
      const result = recording.returnTribute(selectedReturn);
      if (!result.ok) { error.textContent = result.message; return; }
      selectedReturn = null;
      recordStatus.textContent = recordStore.status;
      renderSettlement(); nextButton.focus();
    });
    tributePanel.append(help, row, selectionText, confirm, error);
  }
  function describeResult(result) {
    if (!result.ok) { setStatus(result.message); return; }
    if (table.ended) setStatus(`本副结束：${table.result.map((seat, i) => `${PLACES[i]} ${SEATS[seat]}`).join('；')}。${TEAMS[match.settlement.winner]}升 ${match.settlement.steps} 级。${match.phase === 'ended' ? '已过 A，整场结束。' : '请查看本副结算和下一副进贡／还贡明细。'}`);
    else if (result.unresolved) setStatus(result.unresolved);
    else if (result.roundEnded) setStatus(`本圈结束，出牌区已清理；${result.wind ? '接风，' : ''}由${SEATS[table.leadSeat]}领出。`);
  }
  function advanceAI() {
    if (destroyed || paused || timer !== null || match.phase !== 'playing' || table.ended || table.unresolved || table.turnSeat === 0) return;
    const token = generation;
    timer = schedule(() => {
      if (token !== generation || destroyed || paused || match.phase !== 'playing') return;
      timer = null;
      const seat = table.turnSeat;
      const decision = decide(observeTable(table, seat));
      const result = decision.action === 'pass' ? recording.pass(seat, decision.reason) : recording.play(seat, decision.cards, decision.play, decision.reason);
      if (result.ok) recent[seat] = decision;
      setStatus(`${SEATS[seat]}${decision.action === 'pass' ? '过牌' : `打出了${playLabel(decision.play, table.level)}`}。`);
      describeResult(result);
      renderBoard();
      if (result.ok) advanceAI();
    }, AI_DELAY_MS);
  }
  playButton.addEventListener('click', () => {
    if (!ownTurn() || !selected.size) return;
    const result = recording.play(0, selectedCards(), declaration);
    if (result.ok) {
      lastDeviation = recording.data.decisions.at(-1);
      recent[0] = table.trick.maximum;
      setStatus(`你打出了${playLabel(result.play, table.level)}。`);
      selected.clear();
      hints.replaceChildren();
      renderHand();
    }
    describeResult(result);
    renderBoard();
    if (result.ok) advanceAI();
  });
  passButton.addEventListener('click', () => {
    if (!ownTurn() || passButton.disabled) return;
    const result = recording.pass(0);
    describeResult(result);
    if (result.ok) { lastDeviation = recording.data.decisions.at(-1); recent[0] = { action: 'pass' }; selected.clear(); hints.replaceChildren(); updateSelection(); }
    renderBoard();
    if (result.ok) advanceAI();
  });
  thoughtToggle.addEventListener('change', renderBoard);
  clearButton.addEventListener('click', () => { selected.clear(); updateSelection(); });
  declarationSelect.addEventListener('change', () => {
    declaration = interpretations[Number(declarationSelect.value)] || null;
    renderSelection();
  });
  hintButton.addEventListener('click', () => {
    if (!ownTurn()) return;
    const byType = new Map();
    for (const move of table.hints(0)) if (!byType.has(move.play.type)) byType.set(move.play.type, move);
    hints.replaceChildren(element('p', {}, byType.size ? '引擎提示：每种当前可出牌型列一组示例，点击即可选中。' : '当前没有可压过的牌，可以过牌。'));
    for (const move of byType.values()) {
      const button = element('button', { type: 'button', class: 'button secondary' }, `${playLabel(move.play, table.level)}：${cardsForDisplay(move.cards, move.play).map(face).join(' ')}`);
      button.addEventListener('click', () => {
        if (!ownTurn()) return;
        selected = new Set(move.cards.map(c => c.id));
        updateSelection(move.play);
      });
      hints.append(button);
    }
  });
  restart.addEventListener('click', () => {
    if (destroyed) return;
    generation += 1;
    if (timer !== null) cancel(timer);
    timer = null;
    recording.abandon();
    match = matchFactory();
    table = match.table;
    recording = makeRecorder(); lastDeviation = null;
    recent = [null, null, null, null];
    selected.clear();
    selectedReturn = null;
    hints.replaceChildren();
    renderHand(); renderBoard();
    setStatus(`已重新发牌，整场重开，双方等级回到 2 比 2。第 1 副打 ${table.level}，由${SEATS[table.leadSeat]}领出。`);
    advanceAI();
  });
  nextButton.addEventListener('click', () => {
    if (destroyed || nextButton.disabled || match.phase !== 'settlement') return;
    const result = recording.nextDeal();
    if (!result.ok) { setStatus(result.message); return; }
    generation += 1;
    if (timer !== null) cancel(timer);
    timer = null;
    table = match.table;
    lastDeviation = null;
    recent = [null, null, null, null];
    selected.clear(); selectedReturn = null; hints.replaceChildren();
    renderHand(); renderBoard();
    setStatus(`第 ${match.dealNumber} 副打 ${table.level}，由${SEATS[table.leadSeat]}领出。`);
    title.focus(); advanceAI();
  });
  renderHand(); renderBoard();
  setStatus(`本轮练习打 ${table.level}，由${SEATS[table.leadSeat]}领出。完成动作后可进入「复盘」并导出记录。`);
  advanceAI();
  return { focus: () => title.focus(), get table() { return table; }, get match() { return match; }, get record() { return recording.data; },
    pause() { paused = true; generation += 1; if (timer !== null) cancel(timer); timer = null; updateControls(); },
    resume() { paused = false; updateControls(); advanceAI(); },
    destroy() { destroyed = true; generation += 1; if (timer !== null) cancel(timer); timer = null; } };
}
