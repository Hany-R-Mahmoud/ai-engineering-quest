// cache-cost, mode "rl-numbers": small exact calculations from the post-training chapter. Kinds: passk (chance of at least one success in k tries and
// tries to the first success), clip (the clipped surrogate term), group (advantage of the best attempt in a group) and path (per-token weights in two turns).
// Pure, no DOM. `solve` ports oracle/families/cache_cost_rl.py with exact fractions (BigInt), so a result matches the oracle's rounded numbers.
// Build (what the bench sends): {field: {id: value}}; a number row left unset is wrong, a tick row left unset means "not ticked".
export const isRl = (c) => c?.mode === 'rl-numbers';

// ---- exact fractions: [numerator, denominator] with a positive BigInt denominator ----
const gcd = (a, b) => (b ? gcd(b, a % b) : (a < 0n ? -a : a));
const mk = (n, d) => {
  const g = gcd(n, d) || 1n;
  return d < 0n ? [-n / g, -d / g] : [n / g, d / g];
};
const num = (x) => {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error('numbers expected');
  const [whole, frac = ''] = String(x).split('.');
  return mk(BigInt(whole + frac), 10n ** BigInt(frac.length));
};
const add = (a, b) => mk(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
const sub = (a, b) => add(a, [-b[0], b[1]]);
const mul = (a, b) => mk(a[0] * b[0], a[1] * b[1]);
const div = (a, b) => mk(a[0] * b[1], a[1] * b[0]);
const lt = (a, b) => a[0] * b[1] < b[0] * a[1];
const flt = (a) => Number(a[0]) / Number(a[1]);
// Round to `dec` decimals, ties to even (Python's round on an exactly representable value).
function round(a, dec) {
  const scale = 10n ** BigInt(dec);
  let q = (a[0] * scale) / a[1];
  let r = (a[0] * scale) % a[1];
  if (r < 0n) { q -= 1n; r += a[1]; }
  if (2n * r > a[1] || (2n * r === a[1] && q % 2n !== 0n)) q += 1n;
  return Number(q) / Number(scale);
}
const fixed = (x, dec) => Number(x.toFixed(dec)) || 0; // a float result (the group's square root), correctly rounded
const unique = (rows) => {
  if (new Set(rows.map(({ id }) => id)).size !== rows.length) throw new Error('IDs must be unique');
};

function solvePassk(c) {
  unique(c.items);
  const passAtK = {};
  const firstSuccess = {};
  for (const { id, facts: { pPct: p, k } } of c.items) {
    if (!Number.isInteger(p) || !Number.isInteger(k) || p < 1 || p > 100 || k < 1) throw new Error('p must be a whole percent from 1 to 100 and k a positive whole number');
    if (100 % p) throw new Error('100 / p must be a whole number');
    passAtK[id] = round(mk(100n * (100n ** BigInt(k) - BigInt(100 - p) ** BigInt(k)), 100n ** BigInt(k)), 2);
    firstSuccess[id] = 100 / p;
  }
  return { passAtK, firstSuccess };
}

function solveClip(c) {
  unique(c.items);
  const eps = num(c.epsilon);
  const lo = sub(num(1), eps);
  const hi = add(num(1), eps);
  const term = {};
  const noMoreGain = [];
  for (const { id, facts } of c.items) {
    const adv = num(facts.advantage);
    const ratio = num(facts.ratio);
    const plain = mul(ratio, adv);
    const clipped = mul(lt(ratio, lo) ? lo : lt(hi, ratio) ? hi : ratio, adv);
    term[id] = round(lt(clipped, plain) ? clipped : plain, 2);
    if (lt(clipped, plain)) noMoreGain.push(id);
  }
  return { term, noMoreGain };
}

function groupStats(rewards) {
  if (rewards.length < 2) throw new Error('a group needs at least two attempts');
  const r = rewards.map(num);
  const mean = div(r.reduce(add, num(0)), mk(BigInt(r.length), 1n));
  const variance = div(r.reduce((s, x) => add(s, mul(sub(x, mean), sub(x, mean))), num(0)), mk(BigInt(r.length), 1n));
  const best = r.reduce((m, x) => (lt(m, x) ? x : m));
  return { mean, variance, best };
}

function solveGroup(c) {
  unique(c.items);
  const best = {};
  const noSignal = [];
  for (const { id, facts } of c.items) {
    const s = groupStats(facts.rewards);
    if (!s.variance[0]) {
      best[id] = 0;
      noSignal.push(id);
    } else best[id] = fixed(flt(sub(s.best, s.mean)) / Math.sqrt(flt(s.variance)), 2);
  }
  return { best, noSignal };
}

function solvePath(c) {
  unique(c.items);
  const weights = {};
  const opposite = [];
  for (const { id, facts: f } of c.items) {
    if (!Number.isInteger(f.batchTokens) || f.batchTokens < 1 || ![1, 2, null].includes(f.violationTurn)) throw new Error('batchTokens must be a positive whole number and violationTurn 1, 2 or none');
    const share = div(sub(num(f.outcome), num(f.mean)), mk(BigInt(f.batchTokens), 1n));
    const turns = [share, share];
    if (f.violationTurn !== null) turns[f.violationTurn - 1] = sub(share, div(num(f.penalty), mk(BigInt(f.turnTokens), 1n)));
    else if (num(f.penalty)[0]) throw new Error('a penalty needs a violating turn');
    weights[id] = turns.map((w) => round(w, 4));
    if (turns[0][0] * turns[1][0] < 0n) opposite.push(id);
  }
  return { weights, opposite };
}

const SOLVERS = { passk: solvePassk, clip: solveClip, group: solveGroup, path: solvePath };

export function solve(c) {
  if (!SOLVERS[c.kind]) throw new Error(`unknown rl-numbers kind ${c.kind}`);
  return SOLVERS[c.kind](c);
}

// field -> [kind of control, decimals]
export const FIELDS = {
  passk: [['passAtK', 'number', 2], ['firstSuccess', 'number', 0]],
  clip: [['term', 'number', 2], ['noMoreGain', 'tick', 0]],
  group: [['best', 'number', 2], ['noSignal', 'tick', 0]],
  path: [['turn1', 'number', 4], ['turn2', 'number', 4], ['opposite', 'tick', 0]],
};
export const decimals = (field) => Object.values(FIELDS).flat().find(([name]) => name === field)[2];

// Rows the player answers: [{field, id, kind: 'number'|'tick'}]
export const rows = (c) => c.items.flatMap(({ id }) => FIELDS[c.kind].map(([field, kind]) => ({ field, id, kind })));

export function want(answer, { field, id }) {
  if (field === 'turn1' || field === 'turn2') return answer.weights[id][field === 'turn1' ? 0 : 1];
  if (field === 'noMoreGain' || field === 'noSignal' || field === 'opposite') return answer[field].includes(id);
  return answer[field][id];
}

export function check(c, build = {}) {
  const answer = solve(c);
  const all = rows(c); // one list for the verdict and the per-row map
  const right = (r) => (r.kind === 'tick' ? Boolean(build[r.field]?.[r.id]) === want(answer, r) : build[r.field]?.[r.id] === want(answer, r));
  const wrong = all.filter((r) => !right(r));
  return { ok: !wrong.length, answer, wrong, fields: { rows: Object.fromEntries(all.map((r) => [`${r.field}:${r.id}`, !wrong.includes(r)])) } };
}

// Values offered for a number row, ascending; the key is among them. Every other value is what a misreading of the rule gives
// (an unclipped term, no division by the spread, the penalty spread over the whole batch, one try's chance instead of k tries, ...).
export function choices(c, { field, id }) {
  const key = want(solve(c), { field, id });
  const dec = decimals(field);
  const f = c.items.find((i) => i.id === id).facts;
  const pool = [key];
  if (c.kind === 'passk') {
    const p = f.pPct;
    pool.push(...(field === 'passAtK' ? [p, Math.min(100, p * f.k), 100 * (p / 100) ** f.k, 100 * (1 - p / 100) ** f.k] : [p, f.k, (100 / p) * f.k, 100 - p]));
  } else if (c.kind === 'clip') {
    const lo = 1 - c.epsilon;
    const hi = 1 + c.epsilon;
    const clipped = Math.min(Math.max(f.ratio, lo), hi);
    pool.push(f.ratio * f.advantage, clipped * f.advantage, Math.max(f.ratio * f.advantage, clipped * f.advantage), f.advantage, -key);
  } else if (c.kind === 'group') {
    const { mean, variance, best } = groupStats(f.rewards);
    const spread = flt(variance);
    const sample = spread * (f.rewards.length / (f.rewards.length - 1));
    const gap = flt(sub(best, mean));
    pool.push(gap, Math.max(...f.rewards), gap / Math.sqrt(sample || 1), gap / (spread || 1), -key);
  } else {
    const share = (f.outcome - f.mean) / f.batchTokens;
    const dock = f.violationTurn === null ? 0 : f.penalty;
    pool.push(share, share - dock / f.batchTokens, share - dock / f.turnTokens, share + dock / f.turnTokens, -dock / f.turnTokens, (f.outcome - f.mean) / f.turnTokens);
  }
  const out = new Set(pool.map((v) => fixed(v, dec)).filter((v) => (field === 'passAtK' ? v >= 0 && v <= 100 : field === 'firstSuccess' ? Number.isInteger(v) && v >= 1 : true)));
  const pad = Math.max(10 ** -dec, 10 ** Math.round(Math.log10(Math.abs(key) || 1) - 1)); // a collapsed list (all-equal group, no violation) is padded to four values
  for (let m = 1; m <= 8 && out.size < 4; m += 1) for (const v of [key + m * pad, key - m * pad]) if (field === 'passAtK' ? v >= 0 && v <= 100 : field === 'firstSuccess' ? v >= 1 : true) out.add(fixed(v, dec));
  return [...out].sort((x, y) => x - y);
}

// Tags: follow = every row right, violate otherwise (one rule per case).
export const actionTags = (c, build = {}) => c.rules.map((id) => `${id}:${check(c, build).ok ? 'follow' : 'violate'}`);
