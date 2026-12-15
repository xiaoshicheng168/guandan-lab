import { naturalPower } from './engine/index.js';
import { clone, summarize } from './recording.js';

// Storage v2 only. Runtime records and coach exports keep their readable shape.
// Each match owns its dictionaries, so the budget does not rely on matches
// sharing hands, plays or reasons with one another.
const face = card => `${card.suit || 'X'}${card.rank}`;
function packCard(card) {
  const physical = card.id.match(/^([01])-(?:([SHDC])-)?(10|[2-9JQKA]|SJ|BJ)$/);
  if (!physical) return `=${JSON.stringify([card.id, card.rank, card.suit, card.naturalPower ?? null])}`;
  const [, copy, suit, rank] = physical;
  const original = `${suit || 'X'}${rank}`;
  // A declaration changes the face, never the physical id (e.g. H20~S3).
  return `${original}${copy}${original === face(card) ? '' : `~${face(card)}`}${Object.hasOwn(card, 'naturalPower') ? '!' : ''}`;
}
function unpackCard(code) {
  if (typeof code !== 'string') throw new Error('invalid card code');
  if (code.startsWith('=')) {
    const [id, rank, suit, power] = JSON.parse(code.slice(1));
    return { id, rank, suit, ...(power === null ? {} : { naturalPower: power }) };
  }
  const match = code.match(/^([SHDCX])(10|[2-9JQKA]|SJ|BJ)([01])(?:~([SHDCX])(10|[2-9JQKA]|SJ|BJ))?(!)?$/);
  if (!match) throw new Error('invalid card code');
  const [, suit, rank, copy, declaredSuit, declaredRank, withPower] = match;
  const card = { id: `${copy}-${suit === 'X' ? '' : `${suit}-`}${rank}`,
    rank: declaredRank || rank, suit: (declaredSuit || suit) === 'X' ? null : declaredSuit || suit };
  if (withPower) card.naturalPower = naturalPower(card);
  return card;
}
const mapTribute = (tribute, card) => tribute === null ? null : { ...tribute,
  exchanges: tribute.exchanges.map(e => ({ ...e, tribute: card(e.tribute), returned: e.returned === null ? null : card(e.returned) })) };
const lookup = (values, index) => {
  if (!Number.isInteger(index) || index < 0 || index >= values.length) throw new Error('invalid dictionary reference');
  return values[index];
};

function packMatch(record) {
  const plays = [], playIds = new Map(), texts = [], textIds = new Map();
  function text(value) {
    if (value === null) return null;
    if (!textIds.has(value)) { textIds.set(value, texts.length); texts.push(value); }
    return textIds.get(value);
  }
  function play(value) {
    if (!value) return null;
    const cards = value.cards.map(packCard), canonical = value.canonical.map(packCard);
    // size and wildUse are derivable from the physical and declared cards.
    const packed = [value.type, value.power, cards, JSON.stringify(cards) === JSON.stringify(canonical) ? null : canonical];
    const key = JSON.stringify(packed);
    if (!playIds.has(key)) { playIds.set(key, plays.length); plays.push(packed); }
    return playIds.get(key);
  }
  const { summary: _summary, deals: _deals, decisions: _decisions, ...metadata } = record;
  const deals = record.deals.map(d => {
    const { actions: _actions, ...details } = d;
    // Real deals start with 27 each. Derive a per-deal baseline for small or
    // mid-deal legacy fixtures, instead of assuming their counts are also 27.
    const first = record.decisions.find(p => p.deal === d.deal);
    const counts = [1, 2, 3].map(seat => first ? first.countsBefore.find(c => c.seat === seat).count
      + d.actions.filter(a => a.step < first.step && a.seat === seat).reduce((n, a) => n + a.size, 0) : 27);
    return { ...details, tribute: mapTribute(d.tribute, packCard), nextTribute: mapTribute(d.nextTribute, packCard),
      ...(counts.every(n => n === 27) ? {} : { counts }),
      // [round, global step, seat, play id (null = pass), reason id]
      actions: d.actions.map(a => [a.round, a.step, a.seat, play(a.play), text(a.reason)]) };
  });
  const decisions = record.decisions.map(d => ({
    step: d.step, handBefore: d.handBefore.map(packCard), maximum: d.maximum ? [d.maximum.seat, play(d.maximum)] : null,
    legalMoves: d.legalMoves.slice(0, 8).map(play), legalTotal: d.legalTotal ?? d.legalMovesTotal,
    reference: d.reference ? [play(d.reference.play), text(d.reference.reason)] : null,
    deviation: d.deviation, deviationDetail: text(d.deviationDetail), deviationAlternative: play(d.deviationAlternative), elapsedMs: d.elapsedMs,
  }));
  return { ...metadata, deals, decisions, plays, texts };
}

function unpackMatch(packed) {
  const { plays: encodedPlays, texts, deals: encodedDeals, decisions: encodedDecisions, ...metadata } = packed;
  if (!Array.isArray(texts) || !texts.every(t => typeof t === 'string')) throw new Error('invalid text dictionary');
  const plays = encodedPlays.map(([type, power, codes, declared]) => {
    const cards = codes.map(unpackCard), canonical = declared === null ? clone(cards) : declared.map(unpackCard);
    const originals = new Map(cards.map(c => [c.id, c]));
    const wildUse = canonical.filter(c => c.rank !== originals.get(c.id).rank || c.suit !== originals.get(c.id).suit)
      .map(c => ({ wildId: c.id, asRank: c.rank, asSuit: c.suit }));
    return { type, power, size: cards.length, cards, canonical, wildUse };
  });
  // Every occurrence is detached, including physical/canonical cards and
  // references to the same play in different decisions or actions.
  const play = index => index === null ? null : clone(lookup(plays, index));
  const text = index => index === null ? null : lookup(texts, index);
  const choice = value => value ? { action: 'play', play: value } : { action: 'pass' };
  const turns = new Map();
  const deals = encodedDeals.map(d => {
    const { counts: initial = [27, 27, 27], actions: encodedActions, ...details } = d;
    if (!Array.isArray(initial) || initial.length !== 3 || !initial.every(n => Number.isInteger(n) && n >= 0)) throw new Error('invalid counts');
    const counts = [...initial];
    const actions = encodedActions.map(([round, step, seat, index, reason], i) => {
      const p = play(index);
      const action = { deal: d.deal, round, step, dealStep: i + 1, seat, action: p ? 'play' : 'pass',
        type: p?.type || null, size: p?.size || 0, cards: p ? clone(p.cards) : [], play: p, reason: text(reason) };
      if (turns.has(step)) throw new Error('duplicate step');
      turns.set(step, { action, level: d.level, countsBefore: counts.map((count, i) => ({ seat: i + 1, count })) });
      if (seat !== 0) counts[seat - 1] -= action.size;
      return action;
    });
    return { ...details, tribute: mapTribute(d.tribute, unpackCard), nextTribute: mapTribute(d.nextTribute, unpackCard), actions };
  });
  const decisions = encodedDecisions.map(d => {
    const turn = turns.get(d.step);
    if (!turn || turn.action.seat !== 0 || !Array.isArray(d.legalMoves) || d.legalMoves.length > 8
      || !Number.isInteger(d.legalTotal) || d.legalTotal < d.legalMoves.length) throw new Error('invalid decision');
    const { action, level, countsBefore } = turn;
    return { deal: action.deal, round: action.round, step: action.step, dealStep: action.dealStep, level,
      handBefore: d.handBefore.map(unpackCard), countsBefore,
      maximum: d.maximum === null ? null : { seat: d.maximum[0], ...play(d.maximum[1]) },
      legalMoves: d.legalMoves.map(play),
      reference: d.reference === null ? null : { ...choice(play(d.reference[0])), reason: text(d.reference[1]) },
      legalMovesTotal: d.legalTotal, legalMovesTruncated: d.legalTotal > d.legalMoves.length, chosen: choice(clone(action.play)),
      deviation: d.deviation, deviationDetail: text(d.deviationDetail), deviationAlternative: play(d.deviationAlternative), elapsedMs: d.elapsedMs,
      legalTotal: d.legalTotal };
  });
  const record = { ...metadata, deals, decisions };
  record.summary = summarize(record);
  return record;
}

export const encodeCompact = records => JSON.stringify({ storageVersion: 2, matches: records.map(packMatch) });
export const decodeCompact = data => data.matches.map(unpackMatch);
