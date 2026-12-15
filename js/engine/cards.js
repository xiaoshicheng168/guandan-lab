export const RANKS = Object.freeze(['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']);
export const SUITS = Object.freeze(['S', 'H', 'D', 'C']);
export const isJoker = card => card.rank === 'SJ' || card.rank === 'BJ';
export const isWild = (card, level) => card.rank === level && card.suit === 'H';
export const naturalPower = card => ({ J: 11, Q: 12, K: 13, A: 14, SJ: 16, BJ: 17 }[card.rank] ?? Number(card.rank));
export const power = (card, level) => isJoker(card) ? naturalPower(card) : card.rank === level ? 15 : naturalPower(card);

export function assertLevel(level) {
  if (!RANKS.includes(level)) throw new RangeError('级牌必须为 2–10、J、Q、K、A。');
}

// Physical identity is independent of the current level or a wildcard declaration.
export function createDeck() {
  return [0, 1].flatMap(copy => [...RANKS.flatMap(rank => SUITS.map(suit => ({
    id: `${copy}-${suit}-${rank}`, rank, suit, naturalPower: naturalPower({ rank }),
  }))), ...['SJ', 'BJ'].map(rank => ({ id: `${copy}-${rank}`, rank, suit: null, naturalPower: naturalPower({ rank }) }))]);
}

export function cardsError(cards) {
  if (!Array.isArray(cards) || !cards.length) return '请选择至少一张牌。';
  const ids = new Set();
  const faces = new Map();
  for (const card of cards) {
    if (!card || typeof card.id !== 'string' || !card.id ||
        !(isJoker(card) ? card.suit === null : RANKS.includes(card.rank) && SUITS.includes(card.suit))) return '牌面或实体 id 无效。';
    if (ids.has(card.id)) return '同一张实体牌不能重复使用。';
    ids.add(card.id);
    const face = `${card.rank}:${card.suit}`;
    faces.set(face, (faces.get(face) || 0) + 1);
    if (faces.get(face) > 2) return '两副牌中同花色同点数最多有两张。';
  }
  return null;
}

// Rejection sampling avoids modulo bias; injectable randomness is for offline tests.
export function deal(randomIndex = limit => {
  const word = new Uint32Array(1);
  const ceiling = Math.floor(2 ** 32 / limit) * limit;
  do { globalThis.crypto.getRandomValues(word); } while (word[0] >= ceiling);
  return word[0] % limit;
}) {
  const deck = createDeck();
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = randomIndex(i + 1);
    if (!Number.isInteger(j) || j < 0 || j > i) throw new RangeError('洗牌随机索引越界。');
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return Array.from({ length: 4 }, (_, seat) => deck.filter((_, index) => index % 4 === seat));
}
