// cache-cost, mode "estimate": named measurements evaluated on named inputs, rounded half up.
// Pure, no DOM. Port of oracle/families/cache_cost_estimate.py.
import { roundHalfUp } from '../num.js';

export const isEstimate = (c) => c?.mode === 'estimate';

const gcd = (a, b) => (b ? gcd(b, a % b) : (a < 0n ? -a : a));
export const mkFrac = (n, d) => {
  const g = gcd(n, d) || 1n;
  return d < 0n ? { n: -n / g, d: -d / g } : { n: n / g, d: d / g };
};

export function num(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('numbers expected');
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!m) throw new Error(`invalid number: ${value}`);
  const digits = BigInt(m[2] + (m[3] ?? ''));
  const exp = Number(m[4] ?? 0) - (m[3]?.length ?? 0);
  const signed = m[1] ? -digits : digits;
  return exp >= 0 ? mkFrac(signed * 10n ** BigInt(exp), 1n) : mkFrac(signed, 10n ** BigInt(-exp));
}

export const F = {
  ZERO: { n: 0n, d: 1n },
  ONE: { n: 1n, d: 1n },
  add: (a, b) => mkFrac(a.n * b.d + b.n * a.d, a.d * b.d),
  sub: (a, b) => mkFrac(a.n * b.d - b.n * a.d, a.d * b.d),
  mul: (a, b) => mkFrac(a.n * b.n, a.d * b.d),
  div: (a, b) => mkFrac(a.n * b.d, a.d * b.n),
  cmp: (a, b) => {
    const x = a.n * b.d;
    const y = b.n * a.d;
    return x < y ? -1 : x > y ? 1 : 0;
  },
  sum: (xs) => xs.reduce((s, x) => F.add(s, x), F.ZERO),
  flt: (a) => Number(a.n) / Number(a.d),
};

export function fixed(value, places) {
  const scale = 10n ** BigInt(places);
  const absN = value.n < 0n ? -value.n : value.n;
  const scaled = (2n * absN * scale + value.d) / (2n * value.d);
  const q = value.n < 0n ? -scaled : scaled;
  if (places === 0) return Number(q);
  return q === 0n ? 0 : Number(`${q}e-${places}`);
}

const merge = (c, item) => ({ ...(c.inputs ?? {}), ...(item.inputs ?? {}) });
const uniqueIds = (items) => {
  const ids = items.map((x) => x.id);
  if (new Set(ids).size !== ids.length) throw new Error('IDs must be unique');
};
const each = (c, fn) => {
  uniqueIds(c.items);
  return Object.fromEntries(c.items.map((item) => [item.id, fn(merge(c, item))]));
};
const need = (inputs, ...names) => names.map((n) => {
  if (!(n in inputs)) throw new Error(`missing input: ${n}`);
  return inputs[n];
});

export function solve(c) {
  if (!isEstimate(c)) throw new Error('only the estimate mode is defined in this file');
  const places = c.places ?? 4;
  const m = c.measure;

  if (m === 'gold-peak') {
    let best = c.items[0];
    for (const item of c.items.slice(1)) {
      if (F.cmp(num(item.gold), num(best.gold)) > 0) best = item;
    }
    const gold = num(best.gold);
    const proxy = num(best.proxy);
    return { stopAt: best.id, gold: fixed(gold, places), proxy: fixed(proxy, places), gap: fixed(F.sub(proxy, gold), places) };
  }

  if (m === 'spec-speedup') {
    return {
      values: each(c, (i) => {
        const [k, a, e] = need(i, 'draftLength', 'acceptance', 'overhead').map(num);
        return fixed(F.div(F.add(F.ONE, F.mul(k, a)), F.add(F.ONE, e)), places);
      }),
    };
  }

  if (m === 'bandwidth-ceiling') {
    return {
      values: each(c, (i) => {
        const [b, w] = need(i, 'bandwidthGBps', 'weightGB').map(num);
        if (F.cmp(w, F.ZERO) <= 0) throw new Error('weight size must be positive');
        return fixed(F.div(b, w), places);
      }),
    };
  }

  if (m === 'dpo-loss') {
    const margins = each(c, (i) => {
      const beta = F.flt(num(i.beta));
      const win = Math.log(F.flt(num(i.policyWin)) / F.flt(num(i.refWin)));
      const lose = Math.log(F.flt(num(i.policyLose)) / F.flt(num(i.refLose)));
      return beta * (win - lose);
    });
    return {
      margins: Object.fromEntries(Object.entries(margins).map(([k, v]) => [k, roundHalfUp(v, places)])),
      values: Object.fromEntries(Object.entries(margins).map(([k, v]) => [k, roundHalfUp(Math.log1p(Math.exp(-v)), places)])),
    };
  }

  if (m === 'weighted-rate') {
    uniqueIds(c.items);
    const values = {};
    const before = {};
    const raised = [];
    for (const item of c.items) {
      const { bands } = merge(c, item);
      const outputs = F.sum(bands.map((b) => num(b.outputs)));
      const top = F.sum(bands.map((b) => F.mul(num(b.weight), num(b.outputs))));
      if (F.cmp(outputs, F.ZERO) <= 0 || F.cmp(top, F.ZERO) <= 0) throw new Error('bands need outputs and weight');
      const share = F.div(F.sum(bands.map((b) => F.mul(num(b.weight), num(b.flagged)))), top);
      const base = F.div(F.sum(bands.map((b) => num(b.flagged))), outputs);
      values[item.id] = fixed(share, places);
      before[item.id] = fixed(base, places);
      if (F.cmp(share, base) > 0) raised.push(item.id);
    }
    return { values, before, raised };
  }

  if (m === 'recovered-gap') {
    return {
      values: each(c, (i) => {
        const [weak, tuned, ceiling] = need(i, 'weak', 'tuned', 'ceiling').map(num);
        if (F.cmp(ceiling, weak) === 0) throw new Error('ceiling equals weak: the gap is empty');
        return fixed(F.div(F.sub(tuned, weak), F.sub(ceiling, weak)), places);
      }),
    };
  }

  if (m === 'clipped-update') {
    const cuts = each(c, (i) => {
      const clip = num(i.clip);
      const bars = i.bars.map(num);
      if (F.cmp(clip, F.ZERO) <= 0 || bars.some((b) => F.cmp(b, F.ZERO) < 0)) {
        throw new Error('clip must be positive and bars non-negative');
      }
      return {
        bars: bars.map((b) => (F.cmp(b, clip) < 0 ? b : clip)),
        noise: num(i.noise ?? 0),
      };
    });
    return {
      clipped: Object.fromEntries(Object.entries(cuts).map(([k, { bars }]) => [k, bars.map((b) => fixed(b, places))])),
      sums: Object.fromEntries(Object.entries(cuts).map(([k, { bars }]) => [k, fixed(F.sum(bars), places)])),
      values: Object.fromEntries(Object.entries(cuts).map(([k, { bars, noise }]) => [k, fixed(F.add(F.sum(bars), noise), places)])),
    };
  }

  if (m === 'lr-schedule') {
    return {
      values: each(c, (i) => {
        const { step, warmup, total } = i;
        const hi = num(i.lrMax);
        const lo = num(i.lrMin);
        if (!(0 < warmup && warmup < total && step >= 0)) throw new Error('need 0 < warmup < total and step >= 0');
        if (step < warmup) return fixed(F.mul(hi, mkFrac(BigInt(step), BigInt(warmup))), places);
        if (step >= total) return fixed(lo, places);
        const cosine = (1 + Math.cos((Math.PI * (step - warmup)) / (total - warmup))) / 2;
        return roundHalfUp(F.flt(lo) + (F.flt(hi) - F.flt(lo)) * cosine, places);
      }),
    };
  }

  if (m === 'accumulated-loss') {
    const tiles = each(c, (i) => {
      const steps = i.accumSteps;
      const losses = i.losses.map(num);
      if (steps !== losses.length || steps < 1) throw new Error('accumSteps must equal the number of microbatch losses');
      const d = mkFrac(BigInt(steps), 1n);
      return losses.map((x) => F.div(x, d));
    });
    return {
      tiles: Object.fromEntries(Object.entries(tiles).map(([k, ts]) => [k, ts.map((t) => fixed(t, places))])),
      values: Object.fromEntries(Object.entries(tiles).map(([k, ts]) => [k, fixed(F.sum(ts), places)])),
    };
  }

  if (m === 'patch-work') {
    uniqueIds(c.items);
    const tokens = {};
    const work = {};
    const detailKept = {};
    for (const item of c.items) {
      const i = merge(c, item);
      const { width: w, height: h, patch: p } = i;
      if (p < 1 || w % p || h % p) throw new Error('the patch size must divide the image');
      const n = (w / p) * (h / p);
      tokens[item.id] = n;
      work[item.id] = n * n;
      if ('detailPx' in i) detailKept[item.id] = i.detailPx >= p;
    }
    const out = { tokens, work };
    if (Object.keys(detailKept).length) out.detailKept = detailKept;
    return out;
  }

  throw new Error(`Unknown estimate measure: ${m}`);
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Rows that require numeric gauge selection in the bench (measures with bespoke actions like gold-peak, clipped-update, accumulated-loss use their own rows).
export function rows(c) {
  const m = c.measure;
  if (m === 'dpo-loss') {
    return c.items.flatMap(({ id }) => [{ field: 'margins', id }, { field: 'values', id }]);
  }
  if (m === 'weighted-rate') {
    return c.items.flatMap(({ id }) => [{ field: 'before', id }, { field: 'values', id }]);
  }
  if (m === 'patch-work') {
    return c.items.flatMap(({ id }) => [{ field: 'tokens', id }, { field: 'work', id }]);
  }
  if (['spec-speedup', 'bandwidth-ceiling', 'recovered-gap', 'lr-schedule'].includes(m)) {
    return c.items.map(({ id }) => ({ field: 'values', id }));
  }
  return [];
}

// Deterministic candidate numbers for a numeric gauge row: the answer plus misconception values, deduplicated and sorted ascending.
export function choices(c, row) {
  const answer = solve(c);
  const target = answer[row.field][row.id];
  const places = c.places ?? 4;
  const item = c.items.find((x) => x.id === row.id);
  const i = merge(c, item);
  const r = (v) => (Number.isFinite(v) ? roundHalfUp(v, places) : null);
  const extras = [];
  const m = c.measure;
  if (m === 'spec-speedup') {
    const { draftLength: K, acceptance: a, overhead: e } = i;
    extras.push(1 + K * a, (K * a) / (1 + e), K * a, (1 + K) / (1 + e));
  } else if (m === 'bandwidth-ceiling') {
    const { bandwidthGBps: b, weightGB: w, npuTokPerSec } = i;
    if (npuTokPerSec !== undefined) extras.push(npuTokPerSec);
    extras.push(b * w, w / b, b / (w * 2));
  } else if (m === 'dpo-loss') {
    const { beta, policyWin: pw, refWin: rw, policyLose: pl, refLose: rl } = i;
    const noRef = beta * (Math.log(pw) - Math.log(pl));
    const margin = answer.margins[row.id];
    if (row.field === 'margins') extras.push(noRef, -margin, Math.log(pw / rw) - Math.log(pl / rl));
    else extras.push(Math.log1p(Math.exp(-noRef)), Math.log1p(Math.exp(margin)), Math.exp(-margin));
  } else if (m === 'weighted-rate') {
    const { bands } = i;
    const outputs = bands.reduce((s, b) => s + b.outputs, 0);
    const flagged = bands.reduce((s, b) => s + b.flagged, 0);
    const wFlag = bands.reduce((s, b) => s + b.weight * b.flagged, 0);
    const wOut = bands.reduce((s, b) => s + b.weight * b.outputs, 0);
    if (row.field === 'before') extras.push(answer.values[row.id], flagged / bands.length, 1 - target);
    else extras.push(answer.before[row.id], wFlag / outputs, flagged / wOut);
  } else if (m === 'recovered-gap') {
    const { weak, tuned, ceiling } = i;
    extras.push((tuned - weak) / ceiling, tuned / ceiling, (ceiling - tuned) / (ceiling - weak));
  } else if (m === 'lr-schedule') {
    const { step, warmup, total, lrMax, lrMin } = i;
    extras.push(
      lrMax * (step / total),
      lrMin + (lrMax - lrMin) * (1 - (step - warmup) / (total - warmup)),
      (lrMax * (1 + Math.cos((Math.PI * (step - warmup)) / (total - warmup)))) / 2,
      (lrMax + lrMin) / 2,
      lrMax,
      lrMin,
    );
  } else if (m === 'patch-work') {
    const { width: w, height: h, patch: p } = i;
    const gw = w / p;
    const gh = h / p;
    if (row.field === 'tokens') extras.push(gw + gh, gw, target * 2, Math.max(1, Math.floor(target / 2)));
    else extras.push(answer.tokens[row.id], answer.tokens[row.id] * p, answer.tokens[row.id] * 2);
  }

  const vals = [target];
  for (const x of extras) {
    const v = r(x);
    if (v !== null && !vals.includes(v)) vals.push(v);
    if (vals.length >= 4) break;
  }
  const step = 10 ** -Math.min(places, 2);
  for (let k = 1; vals.length < 4; k += 1) {
    const cand = r(target === 0 ? k * step : target + (k % 2 ? k : -k) * Math.max(step, Math.abs(target) * 0.25));
    if (cand !== null && !vals.includes(cand)) vals.push(cand);
  }
  return vals.sort((a, b) => a - b);
}

export function check(c, build = {}) {
  const answer = solve(c);
  const m = c.measure;
  if (m === 'gold-peak') {
    const fields = Object.fromEntries(Object.keys(answer).map((k) => [k, build[k] === answer[k]]));
    const left = fields.stopAt ? [] : ['stopAt'];
    return { ok: Object.values(fields).every(Boolean), answer, fields, left };
  }
  const keys = Object.keys(answer);
  const wrong = [];
  for (const field of keys) {
    const aVal = answer[field];
    const bVal = build[field];
    if (Array.isArray(aVal)) {
      const aSet = [...aVal].sort();
      const bSet = Array.isArray(bVal) ? [...bVal].sort() : null;
      if (!same(aSet, bSet)) {
        for (const { id } of c.items) {
          if (aVal.includes(id) !== Boolean(bVal?.includes(id))) wrong.push({ field, id });
        }
      }
      if (field === 'raised' && Array.isArray(build.raisedAnswered)) {
        for (const { id } of c.items) {
          if (!build.raisedAnswered.includes(id) && !wrong.some((w) => w.field === 'raised' && w.id === id)) {
            wrong.push({ field: 'raised', id });
          }
        }
      }
    } else {
      for (const id of Object.keys(aVal)) {
        if (!same(aVal[id], bVal?.[id])) wrong.push({ field, id });
      }
    }
  }
  const left = [...new Set(wrong.map((w) => w.id))];
  return { ok: wrong.length === 0, answer, wrong, left };
}
