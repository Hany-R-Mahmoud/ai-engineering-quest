import { authoredDraw } from '../authored.js';
import { mulberry32 } from '../rng.js';

// Score cases ({mode: 'score', score, direction, tieOrder, cutoff, items}) mirror oracle/families/rank_list.py.
// Scores are exact fractions of the decimal text, so ties never depend on float rounding.
const ratio = (n, d = 1n) => (d < 0n ? { n: -n, d: -d } : { n, d });
const decimal = (x) => {
  const [whole, frac = ''] = (String(x).includes('e') ? Number(x).toFixed(20) : String(x)).split('.');
  return ratio(BigInt(whole + frac), 10n ** BigInt(frac.length));
};
const mul = (a, b) => ratio(a.n * b.n, a.d * b.d);
const add = (a, b) => ratio(a.n * b.d + b.n * a.d, a.d * b.d);
const dot = (u, v) => u.map((x, i) => mul(x, v[i])).reduce(add, ratio(0n));
const compare = (a, b) => {
  const diff = a.n * b.d - b.n * a.d;
  return diff === 0n ? 0 : diff > 0n ? 1 : -1;
};

function scorer({ score: spec }) {
  if (spec.operation === 'table') return ({ id }) => decimal(spec.values[id]);
  if (spec.operation === 'difference') {
    return ({ measurements: m }) => {
      const a = decimal(m[spec.input]);
      const b = decimal(m[spec.subtract]);
      return ratio(a.n * b.d - b.n * a.d, a.d * b.d);
    };
  }
  if (spec.operation === 'cosine') {
    const reference = spec.reference.map(decimal);
    const referenceNorm = dot(reference, reference);
    // Signed cosine squared keeps the order and keeps proportional vectors tied.
    return ({ measurements }) => {
      const vector = measurements[spec.input].map(decimal);
      const product = dot(vector, reference);
      const norm = dot(vector, vector);
      const signed = ratio(product.n * (product.n < 0n ? -product.n : product.n), product.d * product.d);
      return mul(signed, ratio(norm.d * referenceNorm.d, norm.n * referenceNorm.n));
    };
  }
  return ({ measurements }) => decimal(measurements[spec.input]);
}

function solveScore(c) {
  const score = scorer(c);
  const sign = c.direction === 'descending' ? -1 : 1;
  const tie = c.tieOrder === 'id-descending' ? -1 : 1;
  const ranked = c.items.map((item) => ({ id: item.id, value: score(item) }))
    .sort((a, b) => tie * (a.id < b.id ? -1 : Number(a.id > b.id)));
  ranked.sort((a, b) => sign * compare(a.value, b.value));
  return { order: ranked.map(({ id }) => id) };
}

export function solve(c) {
  if (c.mode === 'score') return solveScore(c);
  const { k, items } = c;
  if (!Number.isSafeInteger(k) || k < 0 || items.length < 4 || items.length > 6) {
    throw new Error('Expected nonnegative integer k and four to six items');
  }
  const ids = new Set();
  const ranksByList = [new Set(), new Set()];
  const scores = items.map(({ id, ranks }) => {
    if (ids.has(id) || ranks.length !== 2 || ranks.every((rank) => rank === null)) {
      throw new Error('Each item needs a unique ID and at least one rank');
    }
    ids.add(id);
    let numerator = 0n;
    let denominator = 1n;
    ranks.forEach((rank, list) => {
      if (rank === null) return;
      if (!Number.isSafeInteger(rank) || rank < 1 || ranksByList[list].has(rank)) {
        throw new Error('Each list needs unique positive integer ranks');
      }
      ranksByList[list].add(rank);
      const divisor = BigInt(k) + BigInt(rank);
      numerator = numerator * divisor + denominator;
      denominator *= divisor;
    });
    return { id, numerator, denominator };
  });
  scores.sort((a, b) => {
    const diff = b.numerator * a.denominator - a.numerator * b.denominator;
    if (diff !== 0n) return diff > 0n ? 1 : -1;
    return a.id < b.id ? -1 : Number(a.id > b.id);
  });
  return { order: scores.map(({ id }) => id) };
}

export function check(c, { order = [] } = {}) {
  const answer = solve(c);
  const firstMismatch = answer.order.findIndex((id, index) => order[index] !== id);
  const ok = firstMismatch === -1 && order.length === answer.order.length;
  return { ok, answer, firstMismatch };
}

export const consequence = () => null;

export function ruling(c, result, chapterRules) {
  const items = c.rules.map((id) => ({ id, ...chapterRules[id] }));
  return {
    rules: c.rules,
    text: items.map(({ statement }) => statement).join(' '),
    lines: items.flatMap(({ ranges }) => ranges),
    items,
    firstMismatch: result.firstMismatch,
    order: result.answer.order,
  };
}

export function generate(seed, tag, variant, pool, previous) {
  return authoredDraw(pool, previous, mulberry32(seed));
}
