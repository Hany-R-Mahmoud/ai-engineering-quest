// cache-cost, mode "eval-stats": exact evaluation arithmetic from records. Kinds: rubric (pass and reward per attempt), elo (expected score and
// new rating per match), unit-cost (cost per attempt and per success) and paired (gains, losses and pass rates of two runs on the same tasks).
// Pure, no DOM. `solve` ports oracle/families/cache_cost_eval.py for those four kinds; every result is a whole number.
// Build (what the bench sends): {field: {id: value}} for per-row fields, {field: value} for single fields; an unset slot is absent, so it counts as wrong.
// Pick values: passed 'pass'|'fail', change 'gain'|'loss'|'same', cheapest an item id.
export const isEval = (c) => c?.mode === 'eval-stats';

const unique = (rows) => {
  if (new Set(rows.map(({ id }) => id)).size !== rows.length) throw new Error('IDs must be unique');
};
const whole = (num, den, what) => {
  if (num % den) throw new Error(`${what} is not a whole number`);
  return num / den;
};
const halfUp = (num, den) => Math.floor((2 * num + den) / (2 * den)); // half up for a positive fraction, like the oracle

function solveRubric(c) {
  unique(c.items);
  const passed = {};
  const rewardPct = {};
  for (const { id, facts: { scores, veto } } of c.items) {
    if (scores.length !== 4 || scores.some((s) => !Number.isInteger(s) || s < 1 || s > 4) || typeof veto !== 'boolean') throw new Error('Four scores from 1 to 4 and a boolean veto');
    passed[id] = !veto && scores.slice(0, 3).every((s) => s >= 3);
    rewardPct[id] = veto ? 0 : halfUp(100 * scores.reduce((n, s) => n + s - 1, 0), 12);
  }
  return { passed, rewardPct };
}

function solveElo(c) {
  unique(c.items);
  const expectedPct = {};
  const newRatingA = {};
  for (const { id, facts: f } of c.items) {
    const e = 1 / (1 + 10 ** ((f.rb - f.ra) / 400));
    const score = { A: 1, draw: 0.5, B: 0 }[f.winner];
    for (const v of [100 * e, f.ra + f.k * (score - e)]) if (Math.abs(v - Math.trunc(v) - 0.5) < 0.02) throw new Error('Result sits too close to a rounding edge');
    expectedPct[id] = Math.round(100 * e);
    newRatingA[id] = Math.round(f.ra + f.k * (score - e));
  }
  return { expectedPct, newRatingA };
}

function solveUnitCost(c) {
  unique(c.items);
  if (new Set(c.items.map((i) => i.facts.definition)).size !== 1) throw new Error('Success definitions differ, so unit costs cannot be compared');
  const perAttemptCents = {};
  const perSuccessCents = {};
  for (const { id, facts: f } of c.items) {
    perAttemptCents[id] = whole(100 * f.costYuan, f.tasks, 'cost per attempt');
    perSuccessCents[id] = whole(100 * f.costYuan, f.successes, 'cost per success');
  }
  const cheapest = Object.keys(perSuccessCents).reduce((best, id) => (perSuccessCents[id] < perSuccessCents[best] ? id : best));
  return { perAttemptCents, perSuccessCents, cheapest };
}

function solvePaired(c) {
  unique(c.tasks);
  const n = c.tasks.length;
  const a = c.tasks.reduce((s, t) => s + t.facts.a, 0);
  const b = c.tasks.reduce((s, t) => s + t.facts.b, 0);
  return {
    gains: c.tasks.filter((t) => t.facts.b > t.facts.a).map((t) => t.id).sort(),
    losses: c.tasks.filter((t) => t.facts.b < t.facts.a).map((t) => t.id).sort(),
    rateAPct: whole(100 * a, n, 'rate A'),
    rateBPct: whole(100 * b, n, 'rate B'),
    netPct: whole(100 * (b - a), n, 'net change'),
  };
}

const SOLVERS = { rubric: solveRubric, elo: solveElo, 'unit-cost': solveUnitCost, paired: solvePaired };

export function solve(c) {
  if (!SOLVERS[c.kind]) throw new Error(`unknown eval-stats kind ${c.kind}`);
  return SOLVERS[c.kind](c);
}

export const CHANGES = ['gain', 'loss', 'same'];
export const PASSES = ['pass', 'fail'];
const FIELDS = {
  rubric: [['passed', 'pick'], ['rewardPct', 'number']],
  elo: [['expectedPct', 'number'], ['newRatingA', 'number']],
  'unit-cost': [['perAttemptCents', 'number'], ['perSuccessCents', 'number']],
};

// Rows the player answers: [{field, id (row id or null), kind: 'number'|'pick'}]
export function rows(c) {
  if (c.kind === 'paired') {
    return [...c.tasks.map(({ id }) => ({ field: 'change', id, kind: 'pick' })), ...['rateAPct', 'rateBPct', 'netPct'].map((field) => ({ field, id: null, kind: 'number' }))];
  }
  const out = c.items.flatMap(({ id }) => FIELDS[c.kind].map(([field, kind]) => ({ field, id, kind })));
  return c.kind === 'unit-cost' ? [...out, { field: 'cheapest', id: null, kind: 'pick' }] : out;
}

const got = (build, { field, id }) => (id === null ? build[field] : build[field]?.[id]);
export function want(answer, { field, id }) {
  if (field === 'passed') return answer.passed[id] ? 'pass' : 'fail';
  if (field === 'change') return answer.gains.includes(id) ? 'gain' : answer.losses.includes(id) ? 'loss' : 'same';
  return id === null ? answer[field] : answer[field][id];
}

export function check(c, build = {}) {
  const answer = solve(c);
  const all = rows(c);
  const wrong = all.filter((r) => got(build, r) !== want(answer, r));
  return { ok: !wrong.length, answer, wrong, fields: { rows: Object.fromEntries(all.map((r) => [`${r.field}:${r.id ?? ''}`, !wrong.includes(r)])) } };
}

// Values offered for a row (sorted ascending for numbers; the correct one is among them). Every other number is a misreading of the rule:
// ignoring the veto, the wrong side's chance, no update, failed attempts left out, or counting only gains.
export function choices(c, { field, id }) {
  const key = solve(c);
  if (field === 'passed') return PASSES;
  if (field === 'change') return CHANGES;
  if (field === 'cheapest') return c.items.map((i) => i.id);
  let pool = [want(key, { field, id })];
  if (c.kind === 'rubric') {
    const { scores } = c.items.find((i) => i.id === id).facts;
    pool.push(halfUp(100 * scores.reduce((n, s) => n + s - 1, 0), 12), halfUp(100 * scores.slice(0, 3).reduce((n, s) => n + s - 1, 0), 9), halfUp(100 * scores.reduce((n, s) => n + s, 0), 16));
  } else if (c.kind === 'elo') {
    const { ra, k, winner } = c.items.find((i) => i.id === id).facts;
    const score = { A: 1, draw: 0.5, B: 0 }[winner];
    const e = key.expectedPct[id];
    pool = field === 'expectedPct' ? [...pool, 100 - e, 50] : [...pool, ra, Math.round(ra + k * score), Math.round(ra + k * (score - (100 - e) / 100))];
  } else if (c.kind === 'unit-cost') {
    const f = c.items.find((i) => i.id === id)?.facts;
    if (f) pool.push(key.perAttemptCents[id], key.perSuccessCents[id], ...(f.tasks > f.successes ? [halfUp(100 * f.costYuan, f.tasks - f.successes)] : []));
  } else {
    const n = c.tasks.length;
    const step = 100 / n;
    pool = field === 'netPct'
      ? [...pool, pool[0] + step, pool[0] - step, 0, (100 * key.gains.length) / n, (-100 * key.losses.length) / n]
      : [...pool, pool[0] + step, pool[0] - step, pool[0] + 2 * step, pool[0] - 2 * step];
    pool = pool.filter((v) => Number.isInteger(v) && (field === 'netPct' ? Math.abs(v) <= 100 : v >= 0 && v <= 100));
  }
  const out = new Set(pool.filter(Number.isInteger));
  const key0 = pool[0];
  const pad = Math.max(1, Math.round(Math.abs(key0) / 10)); // a misreading list can collapse onto the key (a perfect score): pad to four values
  for (let m = 1; m <= 6 && out.size < 4; m += 1) for (const v of [key0 + m * pad, key0 - m * pad]) if ((v >= 0 || field === 'netPct') && !(field.endsWith('Pct') && v > 100)) out.add(v);
  return [...out].sort((x, y) => x - y);
}

// Tags: follow = every row right, violate otherwise (one rule per case family of numbers).
export const actionTags = (c, build = {}) => c.rules.map((id) => `${id}:${check(c, build).ok ? 'follow' : 'violate'}`);
