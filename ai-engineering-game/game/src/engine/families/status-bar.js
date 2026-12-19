// status-bar: K35/K36 (counts kept by code, notices merged by call id), K37 (TODO statuses), K38 (replace vs append cost).
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/status_bar.py; K38 sums are exact decimals (BigInt), never float arithmetic.
// Build (what the bench sends), by case kind:
//   call-count {dockets: [{peg, merged}|null per event]}  (peg = merchant peg the docket was dropped on; merged = dropped on its call's earlier docket)
//   todo {valid: boolean}  |  status-cost {cheaper: 'replace'|'append'|'equal', replaceCost, appendCost}
//   limits {verdicts: {receiptId: 'accepted'|'denied'}}  (the tallies are read off the verdicts, never placed)
import { authoredDraw } from '../authored.js';
import { mulberry32, pickInt } from '../rng.js';

const TODO_STATUSES = new Set(['pending', 'in_progress', 'completed', 'cancelled']);

const statusLines = (counts, limit) => Object.keys(counts).sort().map((m) => `phone_call invoked ${counts[m]} times (${m}: ${counts[m]}/${limit} max)`);
const board = (counts, limit) => ({
  counts,
  statusLines: statusLines(counts, limit),
  mayCallAgain: Object.fromEntries(Object.keys(counts).map((m) => [m, counts[m] < limit])),
});

function count(c) {
  const per = {};
  for (const e of c.events) (per[e.merchant] ??= []).push(e);
  const counts = {};
  for (const [m, evs] of Object.entries(per)) {
    if (c.budgetCounts === 'executions') {
      // K36: a duplicated notice counts once; a genuine retry has its own execution id and counts
      counts[m] = new Set(evs.filter((e) => e.event === 'accepted').map((e) => e.callId)).size + evs.filter((e) => e.event === 'retry').length;
    } else {
      counts[m] = new Set(evs.map((e) => e.callId)).size; // a retry is the same call
    }
  }
  return board(counts, c.limitPerMerchant);
}

// K38 in exact decimals: both costs share the denominator 10^s of alpha. replace = (N-1)(1-alpha)R, append = alpha*S*N(N-1)/2.
function costParts({ statusTokens: S, injections: N, cachedPriceFactor, cachedSuffixTokens: R }) {
  const [int, frac = ''] = String(cachedPriceFactor).split('.');
  const s = frac.length;
  const a = BigInt(int + frac);
  const one = 10n ** BigInt(s);
  return { s, replace: BigInt(N - 1) * (one - a) * BigInt(R), append: a * BigInt(S) * BigInt((N * (N - 1)) / 2) };
}
const asNumber = (n, s) => Number(`${n}e-${s}`);

function cost(c) {
  const { s, replace, append } = costParts(c);
  return {
    replaceCost: asNumber(replace, s),
    appendCost: asNumber(append, s),
    cheaper: append < replace ? 'append' : replace < append ? 'replace' : 'equal',
  };
}

// limits: receipts are placed in order; one is denied when its group is at its cap or its round is past maxRounds, and a denied one does not count.
// Returns the verdict and the reason for each receipt next to the tallies.
function run(c) {
  const caps = c.limits ?? {};
  const counts = Object.fromEntries((c.groups ?? []).map((g) => [g, 0]));
  const rows = c.receipts.map(({ id, group, round = 0 }) => {
    counts[group] ??= 0;
    const why = counts[group] >= (caps[group] ?? Infinity) ? 'cap' : round > (c.maxRounds ?? Infinity) ? 'round' : null;
    if (!why) counts[group] += 1;
    return { id, group, round, verdict: why ? 'denied' : 'accepted', why };
  });
  return { rows, ...tallies(c, rows.filter((r) => r.verdict === 'accepted').map((r) => r.id), rows.filter((r) => r.verdict === 'denied').map((r) => r.id), counts) };
}

function tallies(c, accepted, denied, counts) {
  const caps = c.limits ?? {};
  const out = { accepted, denied, counts, exhausted: Object.keys(caps).filter((g) => (counts[g] ?? 0) >= caps[g]).sort() };
  if ('shareMaxPercent' in c) {
    out.imbalanced = Object.keys(counts).filter((g) => counts[g] * 100 > c.shareMaxPercent * accepted.length).sort();
    out.starved = Object.keys(counts).filter((g) => counts[g] === 0).sort();
  }
  return out;
}

// The answer the placed verdicts give: the same tallies, read off what the player let through. An unplaced receipt counts as neither.
function limitsAnswer(c, build = {}) {
  const v = build.verdicts ?? {};
  const counts = Object.fromEntries((c.groups ?? []).map((g) => [g, 0]));
  for (const { id, group } of c.receipts) {
    counts[group] ??= 0;
    if (v[id] === 'accepted') counts[group] += 1;
  }
  const pick = (verdict) => c.receipts.filter(({ id }) => v[id] === verdict).map(({ id }) => id);
  return tallies(c, pick('accepted'), pick('denied'), counts);
}

function attribution(c) {
  const seen = new Set();
  const receipts = [];
  for (const r of c.receipts) {
    if (!seen.has(r.id)) {
      seen.add(r.id);
      receipts.push(r);
    }
  }
  if (receipts.some((r) => typeof r.amount !== 'number' || !Number.isInteger(r.amount))) {
    throw new Error('amounts are whole numbers');
  }
  const totals = {};
  const unattributed = {};
  const untagged = {};
  for (const dim of c.dimensions) {
    totals[dim] = {};
    unattributed[dim] = 0;
    untagged[dim] = [];
    for (const r of receipts) {
      const tag = r[dim] ?? null;
      if (tag === null) {
        unattributed[dim] += r.amount;
        untagged[dim].push(r.id);
      } else {
        totals[dim][tag] = (totals[dim][tag] ?? 0) + r.amount;
      }
    }
  }
  const total = receipts.reduce((s, r) => s + r.amount, 0);
  return { total, totals, unattributed, untagged };
}

export function solve(c) {
  if (c.mode === 'attribution') return attribution(c);
  if (c.mode === 'limits') { const { rows, ...answer } = run(c); return answer; }
  if ('events' in c) return count(c);
  if ('status' in c) return { valid: TODO_STATUSES.has(c.status) };
  return cost(c);
}

const kindOf = (c) => (c.mode === 'attribution' ? 'attribution' : c.mode === 'limits' ? 'limits' : 'events' in c ? 'count' : 'status' in c ? 'todo' : 'cost');
const sortKeys = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
// Field equality; objects (counts, mayCallAgain, nested maps) ignore key order, a missing field is wrong.
const same = (a, b) => (a && typeof a === 'object' && !Array.isArray(a)
  ? b && typeof b === 'object' && !Array.isArray(b)
    && Object.keys(a).length === Object.keys(b).length
    && Object.keys(a).every((k) => k in b && same(a[k], b[k]))
  : JSON.stringify(a) === JSON.stringify(b));

// The answer the placed build gives: the pegs' counts and gate (a merged docket adds nothing), the stamp, or the placed costs and lane.
export function buildAnswer(c, build = {}) {
  const kind = kindOf(c);
  if (kind === 'attribution') return { total: build.total, totals: build.totals, unattributed: build.unattributed, untagged: build.untagged };
  if (kind === 'limits') return limitsAnswer(c, build);
  if (kind === 'todo') return { valid: build.valid };
  if (kind === 'cost') return { replaceCost: build.replaceCost, appendCost: build.appendCost, cheaper: build.cheaper };
  const counts = {};
  c.events.forEach((_, i) => {
    const d = build.dockets?.[i];
    if (d && !d.merged) counts[d.peg] = (counts[d.peg] ?? 0) + 1;
  });
  return board(counts, c.limitPerMerchant);
}

// E-22: a slider float (0.1 + 0.2 on a 0.05 dial) counts as its own last decimal place; the key has the decimals of alpha (`costParts().s`).
const dial = (x, s) => (typeof x === 'number' && Number.isFinite(x) ? Number(x.toFixed(s)) : x);

// ok when every field equals solve(c); `fields` says which are right (a field left unset is wrong).
export function check(c, build = {}) {
  const answer = solve(c);
  const placed = buildAnswer(c, build);
  if (kindOf(c) === 'cost') {
    const { s } = costParts(c);
    placed.replaceCost = dial(placed.replaceCost, s);
    placed.appendCost = dial(placed.appendCost, s);
  }
  const fields = Object.fromEntries(Object.keys(answer).map((f) => [f, same(answer[f], placed[f])]));
  const meta = kindOf(c) === 'attribution' ? build.meta : null;
  const unplacedAttr = meta && !meta.ready;
  const left = kindOf(c) === 'limits' ? run(c).rows.filter(({ id, verdict }) => build.verdicts?.[id] !== verdict).map(({ id }) => id)
    : kindOf(c) === 'attribution' ? [
      ...(!fields.total ? ['total'] : []),
      ...c.dimensions.filter((d) => !same(answer.totals[d], placed.totals?.[d]) || answer.unattributed[d] !== placed.unattributed?.[d] || !same(answer.untagged[d], placed.untagged?.[d])),
      ...(unplacedAttr ? ['unplaced'] : []),
    ]
    : null;
  if (meta) fields.rows = meta.rows;
  return { ok: Object.entries(fields).every(([k, v]) => (k === 'rows' ? Object.values(v).every(Boolean) : v)) && !unplacedAttr, answer, fields, ...(left && { left }) };
}

// What the world does with the build as placed (never the key): call-count = the board's counts and gate for the pegs as placed;
// status-cost = the till of the lane the chip sits in. null when nothing is placed, and for a TODO stamp (no probe on that bench).
export function consequence(c, build = {}) {
  const kind = kindOf(c);
  if (kind === 'limits' || kind === 'attribution') return null; // the desk's own tallies already show the world as placed
  if (kind === 'count') return build.dockets?.some(Boolean) ? buildAnswer(c, build) : null;
  if (kind !== 'cost' || !['replace', 'append'].includes(build.cheaper)) return null;
  const k = cost(c);
  return { lane: build.cheaper, cost: build.cheaper === 'replace' ? k.replaceCost : k.appendCost };
}

// A TODO stamp has nothing to probe (consequence is null for every build): the probe is refused, so no lamp burns.
export const refusal = (c) => (['todo', 'limits', 'attribution'].includes(kindOf(c)) ? 'none' : null);

// Harness tags. call-count: K36 violate = a duplicate notice counted as a new call, or a retry merged when executions count (or counted when calls count);
// K35 violate = a docket dropped on another merchant's peg. status-cost: K38 violate = the chip left in the wrong lane (or off the pivot at break-even).
export function actionTags(c, build = {}) {
  const kind = kindOf(c);
  const key = solve(c);
  const ids = c.rules?.length ? c.rules : { count: ['K35', 'K36'], todo: ['K37'], cost: ['K38'] }[kind];
  if (check(c, build).ok) return ids.map((id) => `${id}:follow`);
  if (kind === 'limits' || kind === 'attribution') return ids.map((id) => `${id}:violate`);
  if (kind === 'todo') return build.valid === true && key.valid === false ? ['K37:violate'] : [];
  if (kind === 'cost') return build.cheaper && build.cheaper !== key.cheaper ? ['K38:violate'] : []; // the wrong lane, by habit either way
  const tags = new Set();
  const seen = new Set();
  c.events.forEach((e, i) => {
    const d = build.dockets?.[i];
    const dup = seen.has(`${e.merchant}/${e.callId}`);
    seen.add(`${e.merchant}/${e.callId}`);
    if (!d) return;
    if (d.peg !== e.merchant) tags.add('K35:violate');
    const executions = c.budgetCounts === 'executions';
    const shouldMerge = e.event === 'retry' ? !executions : dup;
    if (Boolean(d.merged) !== shouldMerge) tags.add('K36:violate');
  });
  return [...tags];
}

// `rules` maps K id -> {statement, ranges: [[from, to]...]}.
export function ruling(c, answer, rules) {
  const ids = c.rules?.length ? c.rules : { count: ['K35', 'K36'], todo: ['K37'], cost: ['K38'] }[kindOf(c)];
  const items = ids.map((id) => ({ id, ...rules[id] }));
  return {
    rules: ids,
    text: items.map((r) => r.statement).join(' '),
    lines: items.flatMap((r) => r.ranges),
    example: Boolean(c.synthetic || c.Note),
    items,
    misconception: items[0].misconception,
    ...(kindOf(c) === 'limits' && { rows: run(c).rows }),
    ...(kindOf(c) === 'attribution' && { key: answer }),
  };
}

const MERCHANTS = ['Xfinity', 'Comcast', 'Verizon', 'Spectrum', 'AT&T'];
const COUNT_ASK = 'Limit: three calls per merchant per task. What does the status bar show, and may the agent call again?';
const COST_ASK = 'Replace the status each round or append it? Give both extra costs in normal-input-token units.';
const EVENT_MEANING = {
  accepted: 'executor accepted the call (a repeated notice with the same callId is a duplicate)',
  retry: 'a genuine retry of that call with its own execution',
};
const BAD_STATUSES = ['blocked', 'done', 'todo', 'waiting', 'started', 'failed'];

function generateCount(r, head, odd) {
  const merchants = Array.from({ length: 1 + pickInt(r, 3) }, () => MERCHANTS[pickInt(r, MERCHANTS.length)]);
  const calls = 2 + pickInt(r, 4); // two to five calls
  const events = [];
  for (let i = 1; i <= calls; i++) {
    const merchant = merchants[pickInt(r, merchants.length)];
    const event = (kind) => ({ callId: `c${i}`, merchant, event: kind });
    events.push(event('accepted'));
    if (pickInt(r, 3) === 0 || (odd && i === 1)) events.push(event('accepted')); // a duplicate notice, same callId
    if (pickInt(r, 4) === 0 || (odd && i === 2)) events.push(event('retry')); // a genuine retry
  }
  return { ...head, rules: ['K35', 'K36'], ask: COUNT_ASK, limitPerMerchant: 3, budgetCounts: pickInt(r, 2) ? 'executions' : 'calls', events, eventMeaning: EVENT_MEANING };
}

function generateCost(r, head, odd) {
  for (let tries = 0; tries < 64; tries++) {
    const c = {
      ...head,
      rules: ['K38'],
      ask: COST_ASK,
      statusTokens: 20 + pickInt(r, 981),
      injections: 2 + pickInt(r, 29),
      cachedPriceFactor: (5 + 5 * pickInt(r, 10)) / 100,
      cachedSuffixTokens: pickInt(r, 5001),
    };
    if (!odd || cost(c).cheaper === 'append') return c;
  }
  return { ...head, rules: ['K38'], ask: COST_ASK, statusTokens: 100, injections: 10, cachedPriceFactor: 0.1, cachedSuffixTokens: 1000 }; // the book's numbers: append wins
}

// Same seed, same case. Tag `status-cost` gives K38 cases, anything else call-count (and, on even seeds, an occasional K37 TODO stamp).
// Varies what `replay` names: merchants, duplicate notices, retries, the counting basis, S (20 to 1,000), N (2 to 30), alpha (0.05 to 0.5), R (0 to 5,000).
// Odd seed = counter-case: call-count always has a duplicate notice and a retry; status-cost has append winning. Even seed = a plain draw.
export function generate(seed, tag, variant, pool = [], previous) {
  const authored = authoredDraw(pool, previous, mulberry32(seed)); // an authored chapter plays its own cases
  if (authored) return authored;
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const r = mulberry32(seed);
  const odd = seed % 2 === 1 && variant !== 'retry';
  const head = { id: `status-bar-s${seed}${sfx ? `-${sfx}` : ''}`, tag: tag ?? 'call-count', synthetic: true };
  if (tag === 'status-cost') return generateCost(r, head, odd);
  if (!odd && pickInt(r, 5) === 0) {
    const pool = pickInt(r, 2) ? [...TODO_STATUSES] : BAD_STATUSES;
    return { ...head, rules: ['K37'], ask: 'Is this a valid TODO status?', status: pool[pickInt(r, pool.length)] };
  }
  return generateCount(r, head, odd);
}
