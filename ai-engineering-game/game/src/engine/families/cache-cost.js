// cache-cost: K19 (write once per time to live, then reads at the read price), K18 (the cache expires).
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/cache_cost.py. Costs are in normal-input-token units, left unrounded.
// Build (what the bench sends): {stamps: ('write'|'read'|'plain')[]}, one wax stamp per request in time order; an unset slot counts as plain.
import { mulberry32, pickInt } from '../rng.js';
import { authoredDraw } from '../authored.js';
import * as latency from './cache-cost-latency.js';
import * as evalStats from './cache-cost-eval.js';
import * as rl from './cache-cost-rl.js';
import * as estimate from './cache-cost-estimate.js';
import * as rates from './cache-cost-rates.js';
import * as tariff from './cache-cost-tariff.js';

// CPython 3.12+ sum() of floats is compensated (Neumaier) and the oracle runs there, so the same steps keep the total identical.
function pySum(xs) {
  let s = 0;
  let comp = 0;
  for (const x of xs) {
    const t = s + x;
    comp += Math.abs(s) >= Math.abs(x) ? s - t + x : x - t + s;
    s = t;
  }
  return comp && Number.isFinite(comp) ? s + comp : s;
}

export function solve(c) {
  if (latency.isLatency(c)) return latency.solve(c);
  if (evalStats.isEval(c)) return evalStats.solve(c);
  if (rl.isRl(c)) return rl.solve(c);
  if (estimate.isEstimate(c)) return estimate.solve(c);
  if (rates.isRateTable(c)) return rates.solve(c);
  if (tariff.isTariff(c)) return tariff.solve(c);
  const prefix = c.prefixTokens;
  const ttl = c.timeToLiveMinutes;
  let writtenAt = null;
  const rows = [];
  for (const r of c.requests) {
    let kind;
    let factor;
    // shortcut (I-5): a request exactly ttl minutes after the write counts as expired; cases avoid that edge
    if (writtenAt !== null && r.minute - writtenAt < ttl) {
      kind = 'read';
      factor = c.readPriceFactor;
    } else {
      kind = 'write';
      factor = c.writePriceFactor;
      writtenAt = r.minute;
    }
    rows.push({ minute: r.minute, prefix: kind, cost: prefix * factor + r.newTokens });
  }
  const total = pySum(rows.map((x) => x.cost));
  const noCache = c.requests.reduce((s, r) => s + prefix + r.newTokens, 0);
  return { perRequest: rows, total, noCacheTotal: noCache, saved: noCache - total };
}

// K18 and K19 applied to the stamps as placed. plain: full price, no cache touched. write: pays the write price and (re)starts the time to live.
// read: the read price when a stored prefix is still live, otherwise a miss that pays the write price and writes again.
// `live[i]`: a stored prefix existed when request i came; `misses`: indices of read stamps that found none.
export function price(c, stamps = []) {
  let writtenAt = null;
  const live = [];
  const misses = [];
  const rows = c.requests.map((r, i) => {
    const kind = stamps[i] ?? 'plain';
    const found = writtenAt !== null && r.minute - writtenAt < c.timeToLiveMinutes;
    live.push(found);
    let factor = 1;
    if (kind === 'write' || (kind === 'read' && !found)) {
      factor = c.writePriceFactor;
      writtenAt = r.minute;
      if (kind === 'read') misses.push(i);
    } else if (kind === 'read') factor = c.readPriceFactor;
    return { minute: r.minute, prefix: kind, cost: c.prefixTokens * factor + r.newTokens };
  });
  const total = pySum(rows.map((x) => x.cost));
  const noCache = c.requests.reduce((s, r) => s + c.prefixTokens + r.newTokens, 0);
  return { perRequest: rows, total, noCacheTotal: noCache, saved: noCache - total, live, misses };
}

// ok when every stamp equals the key's kind for its request (the key is the oracle's: each request goes through the cache);
// `fields.stamps[i]` says which are right; `built` is what the player's stamps cost (the ruling's number).
export function check(c, build = {}) {
  if (latency.isLatency(c)) return latency.check(c, build);
  if (evalStats.isEval(c)) return evalStats.check(c, build);
  if (rl.isRl(c)) return rl.check(c, build);
  if (estimate.isEstimate(c)) return estimate.check(c, build);
  if (rates.isRateTable(c)) return rates.check(c, build);
  if (tariff.isTariff(c)) return tariff.check(c, build);
  const answer = solve(c);
  const stamps = build.stamps ?? [];
  const right = answer.perRequest.map((row, i) => stamps[i] === row.prefix);
  const { live, ...built } = price(c, stamps);
  return { ok: right.every(Boolean), answer, fields: { stamps: right }, built };
}

// What the till shows for the stamps as they stand (the coin count against the no-cache line); never the key. null when no stamps are placed.
export function consequence(c, build = {}) {
  if (latency.isLatency(c) || evalStats.isEval(c) || rl.isRl(c) || estimate.isEstimate(c) || rates.isRateTable(c) || tariff.isTariff(c)) return null;
  if (build.stamps === undefined) return null;
  const { live, misses, ...built } = price(c, build.stamps); // `misses` (the faulty read stamps) stays in check().built for the ruling
  return { ...built, unstamped: c.requests.filter((_, i) => build.stamps[i] === undefined).length };
}

// Harness tags: violate K18 = a read stamp where no stored prefix is live (first request, or after the time to live: the cache expired);
// violate K19 = a write stamp where one is live (the write is paid once); follow = every stamp equals the key.
export function actionTags(c, build = {}) {
  if (latency.isLatency(c)) return c.rules.map((id) => `${id}:${latency.check(c, build).ok ? 'follow' : 'violate'}`);
  if (evalStats.isEval(c)) return evalStats.actionTags(c, build);
  if (rl.isRl(c)) return rl.actionTags(c, build);
  if (estimate.isEstimate(c) || rates.isRateTable(c) || tariff.isTariff(c)) {
    return c.rules.map((id) => `${id}:${check(c, build).ok ? 'follow' : 'violate'}`);
  }
  const stamps = build.stamps ?? [];
  const { live } = price(c, stamps);
  const tags = [];
  if (stamps.some((s, i) => s === 'read' && !live[i])) tags.push('K18:violate');
  if (stamps.some((s, i) => s === 'write' && live[i])) tags.push('K19:violate');
  if (check(c, build).ok) tags.push('K18:follow', 'K19:follow');
  return tags;
}

// `rules` maps K id -> {statement, ranges: [[from, to]...]}.
export function ruling(c, answer, rules) {
  const ids = c.rules?.length ? c.rules : ['K18', 'K19'];
  const items = ids.map((id) => ({ id, ...rules[id] }));
  return {
    rules: ids,
    text: items.map((r) => r.statement).join(' '),
    lines: items.flatMap((r) => r.ranges),
    example: Boolean(c.synthetic || c.Note),
    items,
    misconception: items[0]?.misconception,
  };
}

const ASK = 'Price these requests in normal-input-token units. Which pay the cache write, which read from the cache, and what is the total against no caching?';

// Same seed, same case. Varies what the family's `replay` names: prefix size (1,000 to 50,000), request times, new tokens per request, time to
// live (5 or 60 minutes) and the write factor. Odd seed = counter-case: one request, or a gap longer than the time to live before every request
// (so every request pays the write). Even seed = a plain draw. Gaps never land exactly `ttl` after the write.
export function generate(seed, tag, variant, pool = [], previous) {
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const r = mulberry32(seed);
  const authored = authoredDraw(pool, previous, r); // an authored chapter plays its own cases
  if (authored) return authored;
  const ttl = pickInt(r, 2) ? 60 : 5;
  const writePriceFactor = [1.25, 1.5, 2.0][pickInt(r, 3)];
  const prefixTokens = 1000 + 100 * pickInt(r, 491);
  const odd = seed % 2 === 1 && variant !== 'retry';
  const n = odd && pickInt(r, 2) === 0 ? 1 : 2 + pickInt(r, 5);
  let minute = 0;
  let writtenAt = 0;
  const requests = [{ minute, newTokens: 100 + 10 * pickInt(r, 41) }];
  while (requests.length < n) {
    minute += odd ? ttl + 1 + pickInt(r, ttl) : 1 + pickInt(r, 2 * ttl);
    if (minute - writtenAt === ttl) minute += 1;
    if (minute - writtenAt > ttl) writtenAt = minute;
    requests.push({ minute, newTokens: 100 + 10 * pickInt(r, 41) });
  }
  return {
    id: `cache-cost-s${seed}${sfx ? `-${sfx}` : ''}`,
    tag: tag ?? 'cache-cost',
    rules: ['K18', 'K19'],
    ask: ASK,
    synthetic: true,
    readPriceFactor: 0.1,
    writePriceFactor,
    timeToLiveMinutes: ttl,
    prefixTokens,
    requests,
  };
}
