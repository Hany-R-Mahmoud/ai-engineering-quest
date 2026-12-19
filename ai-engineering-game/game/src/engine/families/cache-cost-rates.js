// cache-cost, mode "rate-table": file labelled receipts by group and read a rate or z-score per group.
// Pure, no DOM. Port of oracle/families/cache_cost_rates.py.
import { roundHalfUp } from '../num.js';
import { F, fixed, mkFrac } from './cache-cost-estimate.js';

export const isRateTable = (c) => c?.mode === 'rate-table';

function countsFor(c, rate) {
  const seen = new Set();
  const groups = new Map();
  for (const r of c.receipts) {
    if (seen.has(r.id)) throw new Error('Receipt IDs must be unique');
    seen.add(r.id);
    if (!groups.has(r.group)) groups.set(r.group, [0, 0]);
    const labels = new Set(r.labels ?? []);
    if (rate.denominator.every((l) => labels.has(l))) {
      const pair = groups.get(r.group);
      pair[0] += 1;
      if (rate.numerator.every((l) => labels.has(l))) pair[1] += 1;
    }
  }
  for (const [den] of groups.values()) {
    if (den === 0) throw new Error('a group has no receipts in the denominator');
  }
  return groups;
}

export const groupNames = (c) => [...new Set(c.receipts.map((r) => r.group))];

export function solve(c) {
  if (!isRateTable(c)) throw new Error('only the rate-table mode is defined in this file');
  const places = c.places ?? 4;
  const expression = c.expression ?? 'ratio';

  if (expression === 'zscore') {
    const gamma = Number(c.gamma);
    const scores = {};
    const flagged = {};
    for (const rate of c.rates) {
      const groups = countsFor(c, rate);
      scores[rate.id] = {};
      for (const [g, [n, nu]] of groups.entries()) {
        scores[rate.id][g] = roundHalfUp((nu - gamma * n) / Math.sqrt(gamma * (1 - gamma) * n), places);
      }
      if ('threshold' in c) {
        flagged[rate.id] = Object.entries(scores[rate.id]).filter(([, z]) => z >= c.threshold).map(([g]) => g);
      }
    }
    const out = { scores };
    if ('threshold' in c) out.flagged = flagged;
    return out;
  }

  if (expression !== 'ratio') throw new Error(`Unknown rate-table expression: ${expression}`);
  const exact = {};
  for (const rate of c.rates) {
    if (rate.id in exact) throw new Error('Rate IDs must be unique');
    const by = {};
    for (const [g, [n, nu]] of countsFor(c, rate).entries()) {
      by[g] = mkFrac(BigInt(nu), BigInt(n));
    }
    exact[rate.id] = by;
  }
  const rates = Object.fromEntries(Object.entries(exact).map(([rid, by]) => [
    rid,
    Object.fromEntries(Object.entries(by).map(([g, v]) => [g, fixed(v, places)])),
  ]));
  const equal = Object.fromEntries(Object.entries(exact).map(([rid, by]) => {
    const vals = Object.values(by);
    return [rid, vals.every((v) => F.cmp(v, vals[0]) === 0)];
  }));
  const out = { rates, equal, holds: Object.values(equal).every(Boolean) };
  if ('minus' in c) {
    const [a, b] = c.minus;
    out.gaps = Object.fromEntries(Object.entries(exact).map(([rid, by]) => [rid, fixed(F.sub(by[a], by[b]), places)]));
  }
  return out;
}

// Numeric candidate values for one (rate, group) rate/zscore or one rate's gap.
export function choices(c, kind, rateId, group) {
  const answer = solve(c);
  const places = c.places ?? 4;
  const r = (x) => (Number.isFinite(x) ? roundHalfUp(x, places) : null);
  const target = kind === 'gap' ? answer.gaps[rateId] : kind === 'zscore' ? answer.scores[rateId][group] : answer.rates[rateId][group];
  const extras = [];
  if (kind === 'gap') {
    const [a, b] = c.minus;
    const ra = answer.rates[rateId][a];
    const rb = answer.rates[rateId][b];
    extras.push(rb - ra, 0, (ra + rb) / 2);
  } else if (kind === 'zscore') {
    const rate = c.rates.find((x) => x.id === rateId);
    const [n, nu] = countsFor(c, rate).get(group);
    const gamma = Number(c.gamma);
    extras.push(
      (nu - gamma * n) / (gamma * (1 - gamma) * n),
      (nu / n - gamma) / Math.sqrt(gamma * (1 - gamma)),
      (nu - gamma * n) / Math.sqrt(n),
      -target,
    );
  } else {
    const rate = c.rates.find((x) => x.id === rateId);
    const [den, num] = countsFor(c, rate).get(group);
    const totalInGroup = c.receipts.filter((x) => x.group === group).length;
    extras.push(num / totalInGroup, den / totalInGroup, (den - num) / den, 1 - target);
  }
  const vals = [target];
  for (const x of extras) {
    const v = r(x);
    if (v !== null && !vals.includes(v)) vals.push(v);
    if (vals.length >= 4) break;
  }
  const step = 10 ** -Math.min(places, 2);
  for (let k = 1; vals.length < 4; k += 1) {
    const cand = r(target + (k % 2 ? k : -k) * Math.max(step, 0.25));
    if (cand !== null && !vals.includes(cand)) vals.push(cand);
  }
  return vals.sort((a, b) => a - b);
}

export function check(c, build = {}) {
  const answer = solve(c);
  const wrong = [];
  if ((c.expression ?? 'ratio') === 'zscore') {
    const rows = {};
    for (const rate of c.rates) {
      for (const g of groupNames(c)) {
        const sOk = build.scores?.[rate.id]?.[g] === answer.scores[rate.id][g];
        rows[`s:${rate.id}:${g}`] = sOk;
        if (!sOk) wrong.push({ kind: 'zscore', rateId: rate.id, group: g });
        if ('threshold' in c) {
          const wantFlag = answer.flagged[rate.id].includes(g);
          const gotFlag = Boolean(build.flagged?.[rate.id]?.includes(g));
          const answered = !Array.isArray(build.flaggedAnswered?.[rate.id]) || build.flaggedAnswered[rate.id].includes(g);
          rows[`f:${rate.id}:${g}`] = answered && wantFlag === gotFlag;
        }
      }
      if ('threshold' in c) {
        const got = build.flagged?.[rate.id] ?? [];
        const want = answer.flagged[rate.id];
        const missingAns = Array.isArray(build.flaggedAnswered?.[rate.id])
          && groupNames(c).some((g) => !build.flaggedAnswered[rate.id].includes(g));
        if (missingAns || JSON.stringify(got) !== JSON.stringify(want)) wrong.push({ kind: 'flagged', rateId: rate.id });
      }
    }
    return { ok: wrong.length === 0, answer, wrong, left: [...new Set(wrong.map((w) => w.rateId))], fields: { rows } };
  }
  for (const rate of c.rates) {
    for (const g of groupNames(c)) {
      if (build.rates?.[rate.id]?.[g] !== answer.rates[rate.id][g]) wrong.push({ kind: 'rate', rateId: rate.id, group: g });
    }
    if (build.equal?.[rate.id] !== answer.equal[rate.id]) wrong.push({ kind: 'equal', rateId: rate.id });
    if ('minus' in c && build.gaps?.[rate.id] !== answer.gaps[rate.id]) wrong.push({ kind: 'gap', rateId: rate.id });
  }
  if (build.holds !== answer.holds) wrong.push({ kind: 'holds', rateId: 'holds' });
  return { ok: wrong.length === 0, answer, wrong, left: [...new Set(wrong.map((w) => w.rateId))] };
}
