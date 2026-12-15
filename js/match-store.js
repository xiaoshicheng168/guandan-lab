import { clone } from './recording.js';
import { RANKS, TYPE_NAMES } from './engine/index.js';
import { encodeCompact, decodeCompact } from './match-codec.js';

export const MATCHES_KEY = 'guandan-lab:matches';
export const hasRecords = record => Boolean(record?.summary?.totalActions || record?.deals?.some(d => d.result));
const newest = records => [...records].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)
  || b.id.localeCompare(a.id)).slice(0, 5);
const validCard = c => c && typeof c.id === 'string' && [...RANKS, 'SJ', 'BJ'].includes(c.rank)
  && ['S', 'H', 'D', 'C', null].includes(c.suit);
const cardList = c => Array.isArray(c) && c.every(validCard);
const validPlay = p => p && Object.hasOwn(TYPE_NAMES, p.type) && Number.isFinite(p.power) && Number.isInteger(p.size)
  && cardList(p.cards) && p.cards.length === p.size && cardList(p.canonical) && p.canonical.length === p.size
  && Array.isArray(p.wildUse) && p.wildUse.every(w => typeof w.wildId === 'string' && typeof w.asRank === 'string');
const choice = c => c && (c.action === 'pass' || c.action === 'play' && validPlay(c.play));
const seat = n => [0, 1, 2, 3].includes(n);
const levels = l => Array.isArray(l) && l.length === 2 && l.every(r => RANKS.includes(r));
const tribute = t => t === null || t && seat(t.leadSeat) && Array.isArray(t.exchanges)
  && t.exchanges.every(e => seat(e.from) && seat(e.to) && validCard(e.tribute) && (e.returned === null || validCard(e.returned)));
const valid = r => r && typeof r.id === 'string' && Number.isFinite(Date.parse(r.startedAt)) && levels(r.levels)
  && ['playing', 'settlement', 'ended', 'abandoned'].includes(r.status) && [null, 0, 1].includes(r.winner)
  && r.summary && Array.isArray(r.deals) && Array.isArray(r.decisions)
  && r.deals.every(d => Number.isInteger(d.deal) && seat(d.leadSeat) && RANKS.includes(d.level) && levels(d.levelsBefore)
    && (d.result === null || Array.isArray(d.result) && d.result.length === 4 && d.result.every(seat))
    && (d.upgrade === null || d.upgrade && levels(d.upgrade.levels) && levels(d.upgrade.beforeLevels) && [0, 1].includes(d.upgrade.winner))
    && tribute(d.tribute) && tribute(d.nextTribute) && Array.isArray(d.actions) && d.actions.every(a => seat(a.seat) && choice(a)))
  && r.decisions.every(d => cardList(d.handBefore) && Array.isArray(d.countsBefore) && d.countsBefore.length === 3
    && d.countsBefore.every(c => seat(c.seat) && Number.isInteger(c.count)) && Number.isInteger(d.step) && Number.isInteger(d.round)
    && Number.isInteger(d.deal) && RANKS.includes(d.level) && Number.isFinite(d.elapsedMs)
    && (d.maximum === null || seat(d.maximum?.seat) && validPlay(d.maximum))
    && Array.isArray(d.legalMoves) && d.legalMoves.length <= 30 && d.legalMoves.every(validPlay)
    && d.legalMovesTotal >= d.legalMoves.length && choice(d.chosen)
    && (d.reference === null || choice(d.reference) && typeof d.reference.reason === 'string')
    && ['none', 'suboptimal', 'costlier', 'reference_unavailable'].includes(d.deviation) && typeof d.deviationDetail === 'string');

function decode(raw) {
  const data = JSON.parse(raw);
  if (Array.isArray(data)) return data; // Read early, uncompressed G5 snapshots too.
  if (data?.storageVersion === 2) return decodeCompact(data);
  // Existing v1 dictionaries remain readable; the next save migrates to v2.
  if (data?.storageVersion !== 1 || !cardList(data.cards) || !Array.isArray(data.matches)) throw new Error('invalid format');
  const cardReviver = (_, value) => {
    if (value && typeof value === 'object' && Object.hasOwn(value, '$c')) {
      if (Object.keys(value).length !== 1 || !Number.isInteger(value.$c) || !data.cards[value.$c]) throw new Error('invalid card reference');
      return { ...data.cards[value.$c] };
    }
    return value;
  };
  const plays = JSON.parse(JSON.stringify(data.plays || []), cardReviver);
  if (!Array.isArray(plays) || !plays.every(validPlay)) throw new Error('invalid plays');
  return JSON.parse(JSON.stringify(data.matches), (_, value) => {
    if (value && typeof value === 'object' && Object.hasOwn(value, '$p')) {
      if (Object.keys(value).length !== 1 || !Number.isInteger(value.$p) || !plays[value.$p]) throw new Error('invalid play reference');
      return clone(plays[value.$p]);
    }
    return cardReviver(_, value);
  });
}

export class MatchStore {
  constructor(storageFactory = () => globalThis.localStorage) {
    this.current = null; this.records = []; this.storage = null;
    this.status = '最近 5 场记录保存在此浏览器；刷新后可复盘，不能续打。';
    try {
      this.storage = storageFactory();
      if (!this.storage) throw new Error('unavailable');
      const raw = this.storage.getItem(MATCHES_KEY);
      if (raw !== null) {
        const data = decode(raw);
        if (!Array.isArray(data) || !data.every(valid)) throw new Error('invalid records');
        this.records = newest([...new Map(data.filter(hasRecords).map(r => [r.id, r])).values()]);
      }
    } catch {
      this.status = this.storage ? '旧复盘记录无法读取，本次从空记录开始。' : '浏览器存储不可用，复盘仅在当前页面保留，请及时导出。';
    }
  }
  save(record) {
    this.current = record;
    if (!hasRecords(record)) return false;
    this.records = newest([clone(record), ...this.records.filter(r => r.id !== record.id)]);
    try {
      if (!this.storage) throw new Error('unavailable');
      this.storage.setItem(MATCHES_KEY, encodeCompact(this.records));
      this.status = '最近 5 场记录已保存；刷新后可复盘，不能续打。';
      return true;
    } catch {
      this.status = '复盘未能写入浏览器存储，当前页面记录仍在，请及时导出。';
      return false;
    }
  }
  list() {
    return newest([...(hasRecords(this.current) ? [this.current] : []),
      ...this.records.filter(r => r.id !== this.current?.id)]);
  }
}
