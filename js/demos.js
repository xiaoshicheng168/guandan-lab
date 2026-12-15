import { LESSONS, HIERARCHY } from './rules-content.js';
import { element, appendInline } from './content-renderer.js';

// Fixed teaching examples only. There is no hand evaluator or deal generation.
const comparisonNotes = LESSONS[3].ruleMarkdown.split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2));
const sameSuit = ['4', '5', '6', '7', '8'].map(rank => ({ rank, suit: '♠' }));
const bomb = ['♠', '♥', '♣', '♦', '♠', '♣'].map(suit => ({ rank: '7', suit }));
const triple = ['♠', '♣', '♦'].map(suit => ({ rank: '6', suit }));
const pair = rank => ['♠', '♣'].map(suit => ({ rank, suit }));

export const COMPARISONS = [
  {
    id: 'straight-five', title: '同花顺 vs 五张炸弹',
    left: { label: '同花顺', cards: sameSuit }, right: { label: '五张炸弹', cards: bomb.slice(0, 5) },
    result: '同花顺', winner: 'left', reason: comparisonNotes[0],
  },
  {
    id: 'six-straight', title: '六张炸弹 vs 同花顺',
    left: { label: '六张炸弹', cards: bomb }, right: { label: '同花顺', cards: sameSuit },
    result: '六张炸弹', winner: 'left', reason: comparisonNotes[0],
  },
  {
    id: 'full-house', title: '666+77 vs 666+KK',
    left: { label: '666+77', cards: [...triple, ...pair('7')] }, right: { label: '666+KK', cards: [...triple, ...pair('K')] },
    result: '一样大（只比三张）', winner: 'equal', reason: comparisonNotes[2],
  },
  {
    id: 'pair-single', title: '对子 vs 单张',
    left: { label: '对子 · 44', cards: pair('4') }, right: { label: '单张 · 7', cards: [{ rank: '7', suit: '♣' }] },
    result: '不能，不同牌型不能互压', winner: 'incomparable', reason: comparisonNotes[1],
  },
  {
    id: 'kings-six', title: '四大天王 vs 六张炸弹',
    left: { label: '四大天王', cards: ['大王', '大王', '小王', '小王'].map(rank => ({ rank, suit: '' })) },
    right: { label: '六张炸弹', cards: bomb },
    result: '四大天王', winner: 'left', reason: HIERARCHY.join(' > '),
  },
];

export const WILDCARD = {
  level: '7',
  wild: { rank: '7', suit: '♥' },
  target: { rank: '6', suit: '♠' },
  targetIndex: 2,
  hand: sameSuit,
  result: '同花顺 · ♠45678',
  context: LESSONS[4].ruleMarkdown.split('\n')[3].slice(2),
  explanation: LESSONS[4].ruleMarkdown.split('\n')[2].slice(2),
};

function cardLabel(card) {
  const suits = { '♠': '黑桃', '♥': '红桃', '♣': '梅花', '♦': '方块' };
  return `${suits[card.suit] || ''}${card.rank}`;
}

function renderCard(card) {
  const red = ['♥', '♦'].includes(card.suit) || card.rank === '大王';
  const joker = !card.suit;
  const node = element('span', { class: `playing-card${red ? ' red' : ''}${joker ? ' joker' : ''}`, role: 'img', 'aria-label': cardLabel(card) });
  node.append(element('span', { 'aria-hidden': 'true' }, card.rank));
  if (card.suit) node.append(element('span', { class: 'suit', 'aria-hidden': 'true' }, card.suit));
  return node;
}

function renderHand(hand) {
  const wrapper = element('div', { class: 'hand' });
  wrapper.append(element('h4', {}, hand.label));
  const cards = element('div', { class: 'cards', role: 'group', 'aria-label': hand.label });
  cards.append(...hand.cards.map(renderCard));
  wrapper.append(cards);
  return wrapper;
}

export function renderComparisonDemo() {
  const section = element('section', { class: 'demo', 'aria-labelledby': 'compare-title' });
  section.append(element('h3', { id: 'compare-title' }, '动手看一看 · 牌型对压'));
  const controls = element('div', { class: 'demo-tabs', role: 'group', 'aria-label': '选择固定对压案例' });
  const stage = element('div', { class: 'matchup', id: 'compare-stage', role: 'group', 'aria-label': COMPARISONS[0].title });
  const reveal = element('button', { class: 'button primary', type: 'button', 'aria-controls': 'compare-result', 'aria-expanded': 'false' }, '查看结果与原因');
  const result = element('div', { class: 'demo-result', id: 'compare-result', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  result.hidden = true;
  let selected = COMPARISONS[0];
  const buttons = COMPARISONS.map((item, index) => {
    const button = element('button', { class: 'button secondary', type: 'button', 'aria-pressed': index === 0, 'aria-controls': 'compare-stage' }, item.title);
    button.addEventListener('click', () => {
      selected = item;
      buttons.forEach((node, current) => node.setAttribute('aria-pressed', String(current === index)));
      updateStage();
    });
    return button;
  });
  function updateStage() {
    stage.setAttribute('aria-label', selected.title);
    stage.replaceChildren(renderHand(selected.left), element('span', { class: 'versus', 'aria-hidden': 'true' }, 'VS'), renderHand(selected.right));
    result.replaceChildren();
    result.hidden = true;
    reveal.setAttribute('aria-expanded', 'false');
  }
  reveal.addEventListener('click', () => {
    result.hidden = false;
    result.replaceChildren(element('strong', {}, `结果：${selected.result}`), appendInline(element('p'), selected.reason));
    reveal.setAttribute('aria-expanded', 'true');
  });
  controls.append(...buttons);
  updateStage();
  section.append(controls, stage, reveal, result);
  return section;
}

export function renderWildcardDemo() {
  const section = element('section', { class: 'demo', 'aria-labelledby': 'wildcard-title' });
  section.append(element('h3', { id: 'wildcard-title' }, '动手看一看 · 红桃级牌替代'));
  section.append(appendInline(element('p'), WILDCARD.context));
  const stage = element('div', { class: 'wildcard-stage' });
  const source = element('div', { class: 'cards', role: 'group', 'aria-label': '红桃级牌' });
  source.append(renderCard(WILDCARD.wild));
  const cards = element('div', { class: 'cards', id: 'wildcard-hand', role: 'group', 'aria-label': '等待补入黑桃6的位置' });
  stage.append(element('p', {}, '红桃级牌'), source, element('p', {}, '把它放到 ♠6 的位置'), cards);
  const toggle = element('button', { type: 'button', class: 'button primary', 'aria-pressed': 'false', 'aria-controls': 'wildcard-hand wildcard-result' }, '用红桃 7 替代 ♠6');
  const result = element('div', { id: 'wildcard-result', class: 'demo-result', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  result.hidden = true;
  let replaced = false;
  function updateCards() {
    cards.replaceChildren(...WILDCARD.hand.map((card, index) => {
      if (index !== WILDCARD.targetIndex) return renderCard(card);
      const slot = element('span', { class: 'wildcard-slot' });
      slot.append(replaced ? renderCard(WILDCARD.wild) : element('span', { class: 'playing-card empty', role: 'img', 'aria-label': '空位：黑桃6' }, '?'));
      slot.append(element('small', {}, replaced ? '作 ♠6' : '♠6 空位'));
      return slot;
    }));
    source.hidden = replaced;
    cards.setAttribute('aria-label', replaced ? '红桃7替代黑桃6，组成黑桃45678同花顺' : '等待补入黑桃6的位置');
  }
  toggle.addEventListener('click', () => {
    replaced = !replaced;
    updateCards();
    toggle.setAttribute('aria-pressed', String(replaced));
    toggle.textContent = replaced ? '还原红桃 7' : '用红桃 7 替代 ♠6';
    result.hidden = !replaced;
    result.replaceChildren();
    if (replaced) result.append(element('strong', {}, WILDCARD.result), appendInline(element('p'), WILDCARD.explanation));
  });
  updateCards();
  section.append(stage, toggle, result);
  return section;
}
