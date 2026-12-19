// cache-share: K17, Cache% = cached / input tokens; Hit% counts only requests that have a hit or miss verdict.
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/cache_share.py.
// Build (what the bench sends): {cachePercent, hitPercent?, copy?}: the two needles (percent, one decimal); no Hit needle when the case has no receipts.
// `requestsWithoutVerdict` may be added; the blank receipts on the stack show it, so it is not a needle and is only checked when sent.
// `copy` is the what-if stack: any of {cachedTokens, requestsWithHit, requestsWithMiss, requests} altered from the case's own.
import { mulberry32, pickInt } from '../rng.js';

import { roundHalfUp } from '../num.js';
export { roundHalfUp };

export function solve(c) {
  const out = { cachePercent: roundHalfUp((c.cachedTokens / c.inputTokens) * 100, 1) };
  if ('requests' in c) {
    const hits = c.requestsWithHit;
    const misses = c.requestsWithMiss;
    // shortcut (oracle I-6): with no verdicts at all Hit% is undefined and left out
    if (hits + misses) out.hitPercent = roundHalfUp((hits / (hits + misses)) * 100, 1);
    out.requestsWithoutVerdict = c.requests - hits - misses;
  }
  return out;
}

// A needle read at the answer's own precision (one decimal), so a slider float counts as its tenth; null when it is not a number.
const needle = (v) => (typeof v === 'number' && Number.isFinite(v) ? roundHalfUp(v, 1) : null);

// ok when both needles equal solve(c); `fields` says which is right. Without hit records the answer has no Hit%, so the Hit needle must stay unplaced.
export function check(c, build = {}) {
  const answer = solve(c);
  const fields = {
    cachePercent: needle(build.cachePercent) === answer.cachePercent,
    hitPercent: 'hitPercent' in answer ? needle(build.hitPercent) === answer.hitPercent : [undefined, null].includes(build.hitPercent),
  };
  if (build.requestsWithoutVerdict !== undefined) fields.requestsWithoutVerdict = build.requestsWithoutVerdict === answer.requestsWithoutVerdict;
  return { ok: Object.values(fields).every(Boolean), answer, fields };
}

const COPY = ['cachedTokens', 'requestsWithHit', 'requestsWithMiss', 'requests'];
const isCount = (x) => Number.isInteger(x) && x >= 0;

// The case the build describes: the real stack, or the what-if copy (null: the copy is not a stack the lane can hold).
export function applyBuild(c, build = {}) {
  const k = build.copy;
  if (k === undefined) return c;
  if (!k || typeof k !== 'object' || Object.keys(k).some((f) => !COPY.includes(f))) return null;
  const copy = { ...c, ...k };
  if (!isCount(copy.cachedTokens) || copy.cachedTokens > copy.inputTokens) return null;
  if ('requests' in c) {
    if (![copy.requests, copy.requestsWithHit, copy.requestsWithMiss].every(isCount) || copy.requestsWithHit + copy.requestsWithMiss > copy.requests) return null;
  } else if (Object.keys(k).some((f) => f !== 'cachedTokens')) return null; // no receipts: only the total can be slid
  return copy;
}

// Why the what-if is refused (no lamp burns), or null: not a stack, or a copy whose two gauges read what the real stack's read (within one tenth, the needle step).
// Compared on the rounded readings, so a removed blank receipt or one more cached token that moves neither gauge is refused too.
export function refusal(c, build = {}) {
  const copy = applyBuild(c, build);
  if (!copy) return 'invalid';
  const real = solve(c);
  const seen = solve(copy);
  const tenths = (x) => Math.round(x * 10);
  const close = (f) => (f in real) === (f in seen) && (!(f in real) || Math.abs(tenths(seen[f]) - tenths(real[f])) <= 1);
  return close('cachePercent') && close('hitPercent') ? 'same' : null;
}

// What the world does with the what-if copy: both gauges read on it (and the blank receipts left), never the real stack's answer.
// null when the build has no copy; {refused} when the lane refuses it.
export function consequence(c, build = {}) {
  if (build.copy === undefined) return null;
  const refused = refusal(c, build);
  return refused ? { refused } : solve(applyBuild(c, build));
}

// Harness tags: violate = the K17 misconception, read as "Hit% means share reused" (Cache% needle on the Hit% reading or on the Hit needle's own value)
// or Hit% taken over every request, blank ones counted as misses; follow = the key build.
export function actionTags(c, build = {}) {
  const key = solve(c);
  const cache = needle(build.cachePercent);
  const hit = needle(build.hitPercent);
  const tags = new Set();
  if ('hitPercent' in key) {
    if (key.cachePercent !== key.hitPercent && cache !== null && (cache === key.hitPercent || cache === hit)) tags.add('K17:violate');
    if (hit !== null && hit !== key.hitPercent && hit === roundHalfUp((c.requestsWithHit / c.requests) * 100, 1)) tags.add('K17:violate');
  }
  if (check(c, build).ok) tags.add('K17:follow');
  return [...tags];
}

// `rules` maps K id -> {statement, ranges: [[from, to]...]} (K17: L572, L574).
export function ruling(c, answer, rules) {
  const ids = c.rules?.length ? c.rules : ['K17'];
  const items = ids.map((id) => ({ id, ...rules[id] }));
  return {
    rules: ids,
    text: items.map((r) => r.statement).join(' '),
    lines: items.flatMap((r) => r.ranges),
    example: Boolean(c.synthetic || c.Note),
    items,
  };
}

const ASK = 'What is Cache% for this run? If hit records are given, what is Hit%, and do the two agree on how much was reused?';

// Same seed, same case. Varies what the family's `replay` names: cached and input tokens, requests with a hit, with a miss, and unknown (blank).
// Odd seed = counter-case (concept): Hit% 100 (no misses) with Cache% 5 to 15 and blank receipts present. Even seed = a plain draw (one case in three has no receipts).
export function generate(seed, tag, variant) {
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const odd = seed % 2 === 1 && variant !== 'retry'; // counter-case: an odd seed, never on a retry draw
  const r = mulberry32(seed);
  const base = { id: `cache-share-s${seed}${sfx ? `-${sfx}` : ''}`, tag: tag ?? 'cache-share', rules: ['K17'], synthetic: true, ask: ASK };
  const inputTokens = 1000 + pickInt(r, 9000);
  if (odd) {
    const hits = 1 + pickInt(r, 3);
    const cachedTokens = Math.floor((inputTokens * (5 + pickInt(r, 11))) / 100);
    return { ...base, cachedTokens, inputTokens, requestsWithHit: hits, requestsWithMiss: 0, requests: hits + 1 + pickInt(r, 3) };
  }
  const cachedTokens = pickInt(r, inputTokens + 1);
  if (pickInt(r, 3) === 0) return { ...base, cachedTokens, inputTokens };
  const misses = pickInt(r, 4);
  const hits = misses ? pickInt(r, 4) : 1 + pickInt(r, 3); // at least one verdict, so Hit% always exists on a generated stack
  return { ...base, cachedTokens, inputTokens, requestsWithHit: hits, requestsWithMiss: misses, requests: hits + misses + pickInt(r, 3) };
}
