import { createDeck } from '../js/engine/index.js';

// Allocate real physical copies, including across seats in the same fixture.
export function hands(...specs) {
  const pool = createDeck().sort((a, b) => ['S', 'D', 'C', 'H', null].indexOf(a.suit) - ['S', 'D', 'C', 'H', null].indexOf(b.suit));
  return specs.map(spec => (typeof spec === 'string' ? spec.trim().split(/\s+/).filter(Boolean) : spec).map(token => {
    // SJ means small joker. Use S:J to explicitly request the spade jack.
    const suited = token === 'S:J' || token !== 'SJ' && /^[SHDC](?:[2-9]|10|J|Q|K|A)$/.test(token);
    const rank = token === 'S:J' ? 'J' : suited ? token.slice(1) : token;
    const index = pool.findIndex(c => c.rank === rank && (!suited || c.suit === token[0]));
    if (index < 0) throw new Error(`Fixture exceeds physical deck: ${token}`);
    return pool.splice(index, 1)[0];
  }));
}
export const cards = spec => hands(spec)[0];
