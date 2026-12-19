// compression: K41/K42 (trigger, ratio), K43/K44 (what to keep), K45 (five mechanisms), K46 (whole fact).
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/compression.py. Two benches, seven case shapes (see `kind`):
//   compress-trigger (S068): threshold, usage, tagged, ratio.   compress-keep (S070): keep, layer, fact.
// Build (what the bench sends), per shape:
//   threshold {compress: bool, threshold?}     usage {cumulative, cumulativeTriggers, latestTriggers}   tagged {summarizeTogether: id[]}
//   ratio {ratioPercent}                       keep {actions: {item: action}}                           layer {mechanism: 1..5, also?: bool}
//   fact {missing: part[]}  (the tiles joined onto the fragment; [] when the fact is whole)
// No what-if lane (route and build benches probe through `consequence`), so there is no `refusal`.
import { mulberry32, pickInt } from '../rng.js';
import { authoredDraw } from '../authored.js';

export const ACTIONS = { // K43, K44
  system_instruction: 'keep_stable',
  tool_definitions: 'keep_stable',
  decision: 'preserve',
  constraint: 'preserve',
  failure: 'preserve',
  citation: 'preserve',
  recent_tool_call_with_result: 'keep_pair_together',
  nav_bar_or_footer: 'drop',
  advertisement: 'drop',
  duplicate_content: 'drop',
  checked_irrelevant_page: 'archive_with_locator',
  large_tool_output: 'store_outside_keep_preview',
  unfinished_operation: 'write_status_into_summary',
};
export const MECHANISMS = ['tool result budgeting', 'clearing irrelevant content', 'API-level context editing', 'archival summaries', 'whole-session compression'];
export const SITUATIONS = { // situation -> K45 mechanism number
  one_large_tool_output: 1,
  page_boilerplate_before_entry: 2,
  service_supports_rule_based_clearing: 3,
  stage_finished_record_needed: 4,
  local_cleanup_cannot_meet_budget: 5,
  compression_fails_repeatedly: 5,
};
export const FAILURE_PATH = 'retry cap or circuit breaker, save a recoverable state, then shrink the input or hand off to a human';
export const FACT_PARTS = ['person', 'time', 'action', 'organization']; // K46 order
export const ACTION_LIST = [...new Set(Object.values(ACTIONS))]; // the seven places an item can be sorted to

import { roundHalfUp } from '../num.js';
export { roundHalfUp };

// thresholdShare * budget as an exact fraction {num, den} (python: Fraction(str(share)) * budget), so "exceeds" is exact.
function threshold(c) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(c.thresholdShare));
  if (!m) throw new Error(`cannot read share ${c.thresholdShare}`);
  const den = 10n ** BigInt((m[2] ?? '').length);
  return { num: BigInt(m[1] + (m[2] ?? '')) * BigInt(c.budget), den };
}
const over = (x, { num, den }) => BigInt(x) * den > num; // x > threshold
const thrValue = ({ num, den }) => (num % den === 0n ? Number(num / den) : Number(num) / Number(den)); // int, else the nearest float

// Which of the seven shapes the case is (same order as the oracle's dispatch).
export function kind(c) {
  if ('fragments' in c) return 'fragments';
  if (c.mode === 'keep') return 'records';
  if (c.mode === 'chunk-overlap' || c.mode === 'chunk-prefix') return c.mode;
  if ('thresholdShare' in c) return 'latestRequestInput' in c ? 'threshold' : 'usage';
  if ('toolResults' in c) return 'tagged';
  if ('processedChars' in c) return 'ratio';
  if ('items' in c) return 'keep';
  if ('situation' in c) return 'layer';
  return 'fact';
}

// compress-keep fragments: a retained fragment keeps every qualifier it needs, and theirs in turn.
function solveFragments(c) {
  const byId = new Map(c.fragments.map((f) => [f.id, f]));
  const kept = new Set();
  const pending = c.fragments.filter((f) => f.retain).map((f) => f.id);
  while (pending.length) {
    const id = pending.pop();
    if (!kept.has(id)) {
      kept.add(id);
      pending.push(...byId.get(id).qualifiers);
    }
  }
  return { keep: c.fragments.filter((f) => kept.has(f.id)).map((f) => f.id), archive: c.fragments.filter((f) => !kept.has(f.id)).map((f) => f.id) };
}

const pyTruthy = (v) => !(v === null || v === undefined || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && v !== null && !Array.isArray(v) && !Object.keys(v).length));
const pyEq = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const WHERE = {
  eq: (v, t) => pyEq(v, t),
  ne: (v, t) => !pyEq(v, t),
  gte: (v, t) => v != null && v >= t,
  gt: (v, t) => v != null && v > t,
  lte: (v, t) => v != null && v <= t,
  lt: (v, t) => v != null && v < t,
  in: (v, t) => t.some((x) => pyEq(v, x)),
  truthy: (v) => pyTruthy(v),
  falsy: (v) => !pyTruthy(v),
};

// keep: records pass the `where` tests, then the first of each `uniqueBy` key (text normalised first), then fill `capacity` by
// required first, higher priority first, source order last. Everything else is archived.
function solveRecords(c) {
  const seen = new Set();
  const eligible = [];
  c.records.forEach((rec, idx) => {
    if (!(c.where ?? []).every(({ field, op, value }) => WHERE[op](rec[field], value))) return;
    if (c.uniqueBy) {
      const key = JSON.stringify(c.uniqueBy.map((k) => (c.normalize && typeof rec[k] === 'string' ? rec[k].normalize(c.normalize) : rec[k] ?? null)));
      if (seen.has(key)) return;
      seen.add(key);
    }
    eligible.push([idx, rec]);
  });
  let kept = new Set(eligible.map(([, rec]) => rec.id));
  if (c.capacity !== undefined && c.capacity !== null) {
    let used = 0;
    kept = new Set();
    const order = [...eligible].sort(([ia, a], [ib, b]) => Number(!a.required) - Number(!b.required) || (b.priority ?? 0) - (a.priority ?? 0) || ia - ib);
    for (const [, rec] of order) {
      const size = rec.size ?? 1;
      if (used + size <= c.capacity) {
        used += size;
        kept.add(rec.id);
      }
    }
  }
  return { keep: c.records.filter((r) => kept.has(r.id)).map((r) => r.id), archive: c.records.filter((r) => !kept.has(r.id)).map((r) => r.id) };
}

export function solve(c) {
  if ('fragments' in c) return solveFragments(c);
  if (c.mode === 'keep') return solveRecords(c);
  if (c.mode === 'chunk-overlap') {
    const [start, end] = c.conditionTokens;
    return { wholeIn: chunks(c).filter(({ left, right }) => left <= start && end <= right).map(({ id }) => id) };
  }
  if (c.mode === 'chunk-prefix') {
    return { prefixFields: c.fields.filter(({ location, resolvesScope }) => location === 'document' && resolvesScope).map(({ id }) => id) };
  }
  if ('thresholdShare' in c) {
    const thr = threshold(c);
    if ('latestRequestInput' in c) return { threshold: thrValue(thr), compress: over(c.latestRequestInput, thr) }; // K41: strictly over
    const inputs = c.requestInputs; // K42: cumulative usage and the latest request are different quantities
    const cum = inputs.reduce((a, b) => a + b, 0);
    return { cumulative: cum, cumulativeTriggers: over(cum, thr), latestTriggers: over(inputs[inputs.length - 1], thr) };
  }
  if ('toolResults' in c) return { summarizeTogether: c.toolResults.filter((r) => !r.tagged).map((r) => r.id) }; // tagged ones are not summarized again
  if ('processedChars' in c) return { ratioPercent: roundHalfUp((c.processedChars / c.originalChars) * 100, 1) };
  if ('items' in c) return { actions: Object.fromEntries(c.items.map((i) => [i, ACTIONS[i]])) };
  if ('situation' in c) {
    const n = SITUATIONS[c.situation];
    const out = { mechanism: n, name: MECHANISMS[n - 1] };
    if (c.situation === 'compression_fails_repeatedly') out.also = FAILURE_PATH;
    return out;
  }
  return { missing: FACT_PARTS.filter((p) => !(p in c.fact)) };
}

export function chunks({ documentTokens, chunkLength, overlap, conditionTokens: [start, end] }) {
  if (!(0 <= overlap && overlap < chunkLength && 1 <= start && start <= end && end <= documentTokens)) {
    throw new Error('Invalid chunk or condition bounds');
  }
  const ranges = [];
  for (let left = 1; left <= Math.max(1, documentTokens - overlap); left += chunkLength - overlap) {
    ranges.push({ id: ranges.length + 1, left, right: Math.min(documentTokens, left + chunkLength - 1) });
  }
  return ranges;
}

// The tiles the build puts on a tagged-jar press or a fact fragment, read against the case; null when unset or not from the case.
const pressed = (c, b) => {
  const known = c.toolResults.map((r) => r.id);
  if (!Array.isArray(b.summarizeTogether) || !b.summarizeTogether.every((id) => known.includes(id))) return null;
  return known.filter((id) => b.summarizeTogether.includes(id)); // case order, each jar once
};
const joined = (b) => (Array.isArray(b.missing) && b.missing.every((p) => FACT_PARTS.includes(p)) ? FACT_PARTS.filter((p) => b.missing.includes(p)) : null);
const sameList = (a, b) => Array.isArray(a) && JSON.stringify(a) === JSON.stringify(b);
const needle = (v) => (typeof v === 'number' && Number.isFinite(v) ? roundHalfUp(v, 1) : null); // a slider float counts as its tenth

function fieldsOf(c, a, b) {
  switch (kind(c)) {
    case 'fragments':
    case 'records':
      return { keep: sameList(b.keep, a.keep), archive: sameList(b.archive, a.archive) };
    case 'chunk-overlap':
      return { wholeIn: sameList(b.wholeIn, a.wholeIn) };
    case 'chunk-prefix':
      return { prefixFields: sameList(b.prefixFields, a.prefixFields) };
    case 'threshold': // the painted line shows the threshold, so only a threshold the bench sends is compared
      return { compress: b.compress === a.compress, ...(b.threshold === undefined ? {} : { threshold: b.threshold === a.threshold }) };
    case 'usage':
      return { cumulative: b.cumulative === a.cumulative, cumulativeTriggers: b.cumulativeTriggers === a.cumulativeTriggers, latestTriggers: b.latestTriggers === a.latestTriggers };
    case 'tagged':
      return { summarizeTogether: sameList(pressed(c, b), a.summarizeTogether) };
    case 'ratio':
      return { ratioPercent: needle(b.ratioPercent) === a.ratioPercent };
    case 'keep': // one boolean per item: an item left unsorted is wrong
      return { actions: Object.fromEntries(c.items.map((i) => [i, b.actions?.[i] === a.actions[i]])) };
    case 'layer': // `also` (the failure path) must be pinned exactly when the key has it
      return { mechanism: b.mechanism === a.mechanism, ...('also' in a || b.also ? { also: Boolean(b.also) === ('also' in a) } : {}) };
    default:
      return { missing: sameList(joined(b), a.missing) };
  }
}

// ok when the build gives solve(c); `fields` says which field (for keep, which item) is right. A field left unset is wrong.
export function check(c, build = {}) {
  const answer = solve(c);
  const fields = fieldsOf(c, answer, build);
  return { ok: Object.values(fields).every((v) => (typeof v === 'object' ? Object.values(v).every(Boolean) : v)), answer, fields };
}

const EFFECT = { // what the press does with an item, by where the player put it
  keep_stable: 'inContext',
  preserve: 'inContext',
  keep_pair_together: 'inContext',
  write_status_into_summary: 'inContext',
  archive_with_locator: 'archived',
  store_outside_keep_preview: 'outside',
  drop: 'gone',
};
const pct = (x, of) => roundHalfUp((x / of) * 100, 1);

// What the world does with the build as placed: observable quantities only, never the key (no verdict, no per-item or per-part right/wrong).
export function consequence(c, build = {}) {
  switch (kind(c)) {
    case 'fragments':
    case 'records':
    case 'chunk-overlap':
    case 'chunk-prefix':
      return null;
    case 'threshold':
      return {
        latestRequestInput: c.latestRequestInput,
        usedPercent: pct(c.latestRequestInput, c.budget),
        windowLeft: c.budget - c.latestRequestInput,
        pressRuns: typeof build.compress === 'boolean' ? build.compress : null,
      };
    case 'usage': {
      const last = c.requestInputs[c.requestInputs.length - 1];
      return { requests: c.requestInputs.length, latestRequestInput: last, latestUsedPercent: pct(last, c.budget), placedTotal: build.cumulative ?? null };
    }
    case 'tagged': { // the press takes the untagged jars; a tagged one bounces back (K41)
      const ids = pressed(c, build) ?? [];
      const bounced = ids.filter((id) => c.toolResults.find((r) => r.id === id).tagged);
      return { pressed: ids.filter((id) => !bounced.includes(id)), bounced };
    }
    case 'ratio':
      return { savedChars: c.originalChars - c.processedChars, placed: build.ratioPercent ?? null };
    case 'keep': {
      const out = { inContext: 0, archived: 0, outside: 0, gone: 0, unsorted: 0 };
      for (const i of c.items) out[EFFECT[build.actions?.[i]] ?? 'unsorted'] += 1;
      return out;
    }
    case 'layer':
      return { picked: MECHANISMS[build.mechanism - 1] ?? null };
    default: { // what the kept fragment now says: the fact's own words plus the tiles joined onto it (a tile with no text shows its slot)
      const tile = (p) => c.fact[p] ?? (joined(build)?.includes(p) ? `[${p}]` : null);
      const [person, action, organization, time] = ['person', 'action', 'organization', 'time'].map(tile);
      return { says: [person, action, organization, time && `in ${time}`].filter(Boolean).join(' ') };
    }
  }
}

const ITEM_RULE = (i) => (['system_instruction', 'tool_definitions', 'recent_tool_call_with_result', 'unfinished_operation'].includes(i) ? 'K43' : 'K44');

// Harness tags for the build as placed: follow = the placed move matches the key, violate = it breaks the rule (see the notes for each).
export function actionTags(c, build = {}) {
  const key = solve(c);
  const tags = new Set();
  const mark = (rule, good) => tags.add(`${rule}:${good ? 'follow' : 'violate'}`);
  const k = kind(c);
  if (k === 'chunk-overlap' || k === 'chunk-prefix' || k === 'fragments' || k === 'records') {
    return c.rules.map((id) => `${id}:${check(c, build).ok ? 'follow' : 'violate'}`);
  }
  if (k === 'threshold' && typeof build.compress === 'boolean') mark('K41', build.compress === key.compress);
  if (k === 'tagged') {
    const ids = pressed(c, build);
    if (ids?.some((id) => c.toolResults.find((r) => r.id === id).tagged)) mark('K41', false); // a tagged jar pressed again
    else if (check(c, build).ok) mark('K41', true);
  }
  if (k === 'usage') {
    const placed = ['cumulativeTriggers', 'latestTriggers'].filter((f) => typeof build[f] === 'boolean');
    if (check(c, build).ok) mark('K42', true);
    else if (placed.some((f) => build[f] !== key[f])) mark('K42', false); // the press judged on the wrong quantity
  }
  if (k === 'ratio' && check(c, build).ok) mark('K42', true);
  if (k === 'keep') for (const i of c.items) if (build.actions?.[i] !== undefined) mark(ITEM_RULE(i), build.actions[i] === key.actions[i]);
  if (k === 'layer' && build.mechanism !== undefined) mark('K45', build.mechanism === key.mechanism);
  if (k === 'fact') {
    const got = joined(build);
    if (got && key.missing.some((p) => !got.includes(p))) mark('K46', false); // a fragment kept as the fact
    else if (check(c, build).ok) mark('K46', true);
  }
  return [...tags];
}

// `rules` maps K id -> {statement, ranges: [[from, to]...]}. Every case names its rules, so right and wrong builds get the same ruling.
export function ruling(c, answer, rules) {
  const ids = c.rules?.length ? c.rules : ['K41'];
  const items = ids.map((id) => ({ id, ...rules[id] }));
  return {
    rules: ids,
    text: items.map((r) => r.statement).join(' '),
    lines: items.flatMap((r) => r.ranges),
    example: Boolean(c.synthetic || c.Note),
    items,
    misconception: items[0].misconception,
  };
}

// ---- generator ----
const shuffle = (r, list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = pickInt(r, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const SHARE_TEXT = "compress when the latest request's input exceeds 80% of it";
const FACTS = [ // invented example facts: person, action, organization, time
  { person: 'Mara Quill', action: 'left', organization: 'Northwind Labs', time: 'March 2025' },
  { person: 'Tomas Reed', action: 'joined', organization: 'Harbor Systems', time: 'June 2024' },
  { person: 'Ines Okafor', action: 'founded', organization: 'Lumen Works', time: 'January 2023' },
  { person: 'Paolo Vance', action: 'retired from', organization: 'Cedar Bank', time: 'October 2022' },
];

function generateTrigger(r, counter) {
  const budget = 1000 * (32 + pickInt(r, 969)); // 32,000 to 1,000,000; a multiple of 1000 keeps 80% an integer
  const thr = (budget / 10) * 8;
  const share = { budget, thresholdShare: 0.8 };
  const askThr = `Budget ${fmt(budget)} tokens, ${SHARE_TEXT}. Compress now?`;
  const shapes = counter ? ['under', 'tagged', 'usage'] : ['threshold', 'usage', 'tagged', 'ratio'];
  const shape = shapes[pickInt(r, shapes.length)];
  if (shape === 'under') { // counter-case: just under the line (or exactly on it), so holding is right
    const off = pickInt(r, 3) ? pickInt(r, budget / 20) : 0;
    return { rules: ['K41'], ask: askThr, ...share, latestRequestInput: thr - off };
  }
  if (shape === 'threshold') {
    const latest = pickInt(r, 4) ? Math.floor(budget * (0.4 + 0.6 * r())) : thr + pickInt(r, 3) - 1; // anywhere, or one either side of the line
    return { rules: ['K41'], ask: askThr, ...share, latestRequestInput: latest };
  }
  if (shape === 'usage') {
    const inputs = Array.from({ length: 2 + pickInt(r, 5) }, () => Math.floor(budget * (0.05 + 0.35 * r())));
    if (counter) {
      inputs[inputs.length - 1] = thr - 1;
      inputs[0] = Math.max(2, inputs[0]);
    } else if (r() < 0.4) inputs[inputs.length - 1] = Math.floor(budget * (0.75 + 0.25 * r())); // E-14: in 2 of 5 draws the latest request reaches the line (or just under it), so latestTriggers varies
    return { rules: ['K41', 'K42'], ask: `Budget ${fmt(budget)} tokens, ${SHARE_TEXT}. The recorded run checked cumulative input; the revised program checks the latest request. Which one triggers here?`, ...share, requestInputs: inputs };
  }
  if (shape === 'tagged') {
    const flags = Array.from({ length: 3 + pickInt(r, 5) }, () => r() < 0.4);
    if (counter) { // results already tagged: at least one tagged and one untagged
      const at = pickInt(r, flags.length);
      flags[at] = true;
      flags[(at + 1) % flags.length] = false;
    }
    if (flags.every(Boolean)) flags[0] = false; // a plain draw keeps one untagged jar, so the empty press never wins
    return { rules: ['K41'], ask: 'Compression fired. Which tool results are summarized together this time?', toolResults: flags.map((t, i) => ({ id: `r${i + 1}`, tagged: t ? '[COMPRESSED]' : null })) };
  }
  const originalChars = 1000 * (50 + pickInt(r, 1951));
  return { rules: ['K42'], ask: 'Character compression ratio of this strategy?', processedChars: Math.max(1, Math.floor(originalChars * (0.01 + 0.4 * r()))), originalChars };
}

function generateKeep(r, counter) {
  const shapes = ['keep', 'layer', 'fact'];
  const shape = shapes[pickInt(r, 3)];
  if (shape === 'keep') {
    const must = counter ? ['checked_irrelevant_page', 'large_tool_output'] : []; // counter-case: the tempting drops are archive and outside store
    const rest = shuffle(r, Object.keys(ACTIONS).filter((i) => !must.includes(i)));
    const n = 4 + pickInt(r, 10); // 4 to 13 items
    return { rules: ['K43', 'K44'], ask: 'Compressing the history: what happens to each item?', items: shuffle(r, [...must, ...rest.slice(0, Math.max(0, n - must.length))]) };
  }
  if (shape === 'layer') { // counter-case: not the one summary step that handles everything
    const pool = counter ? ['one_large_tool_output', 'service_supports_rule_based_clearing'] : Object.keys(SITUATIONS); // E-15: compression_fails_repeatedly is mechanism 5 (whole-session), the concept's non-counter
    return { rules: ['K45'], ask: 'Which of the five compression mechanisms handles this?', situation: pool[pickInt(r, pool.length)] };
  }
  const facts = FACTS[pickInt(r, FACTS.length)];
  const keep = shuffle(r, FACT_PARTS).slice(0, counter ? 1 + pickInt(r, 2) : 1 + pickInt(r, 4)); // counter-case: a fragment of one or two parts
  return { rules: ['K46'], ask: 'Does this compressed fact keep its meaning? What is missing?', fact: Object.fromEntries(['person', 'action', 'organization', 'time'].filter((p) => keep.includes(p)).map((p) => [p, facts[p]])) };
}

// Same seed, same case. Varies what the family's `replay` names: budgets (32,000 to 1,000,000), request inputs, tagged results, item kinds, situations, fact fields.
// Odd seed = counter-case: a window just under the 80% line or results already tagged (compress-trigger); keep items whose tempting move is the bin,
// a situation whose answer is not whole-session compression, a fact that is only a fragment (compress-keep). Even seed = a plain draw.
export function generate(seed, tag, variant, pool = [], previous) {
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const r = mulberry32(seed);
  const authored = authoredDraw(pool, previous, r);
  if (authored) return authored;
  const counter = seed % 2 === 1 && variant !== 'retry';
  const body = tag === 'compress-keep' ? generateKeep(r, counter) : generateTrigger(r, counter);
  return { id: `compression-s${seed}${sfx ? `-${sfx}` : ''}`, tag: tag ?? 'compress-trigger', synthetic: true, ...body };
}
