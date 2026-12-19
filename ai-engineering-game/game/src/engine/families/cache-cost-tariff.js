// cache-cost, mode "tariff": place whole jobs on priced lanes and keep the cheapest legal schedule.
// Pure, no DOM. Port of oracle/families/cache_cost_tariff.py.
import { F, fixed, num } from './cache-cost-estimate.js';

export const isTariff = (c) => c?.mode === 'tariff';

function validate(c) {
  const { lanes, jobs } = c;
  if (new Set(lanes.map((x) => x.id)).size !== lanes.length || new Set(jobs.map((x) => x.id)).size !== jobs.length) {
    throw new Error('IDs must be unique');
  }
  if (lanes.length ** jobs.length > 200000) throw new Error('too many schedules to search');
}

function laneCharge(lane, placedUnits) {
  if (!placedUnits.length) return F.ZERO;
  const setup = num(lane.setup ?? 0);
  const res = num(lane.reservation ?? 0);
  const win = num(lane.window ?? 1);
  const unit = num(lane.unit ?? 0);
  return F.add(F.add(setup, F.mul(res, win)), F.mul(unit, F.sum(placedUnits)));
}

export function solve(c) {
  if (!isTariff(c)) throw new Error('only the tariff mode is defined in this file');
  validate(c);
  const { lanes, jobs } = c;
  const places = c.places ?? 4;
  const cap = lanes.map((x) => (x.capacity == null ? null : num(x.capacity)));
  const wait = lanes.map((x) => num(x.turnaround ?? 0));
  const units = jobs.map((j) => num(j.units));
  const ok = jobs.map((j) => lanes.map((_, i) => j.deadline == null || F.cmp(wait[i], num(j.deadline)) <= 0));

  let best = null;
  const pick = new Array(jobs.length);
  const laneUnits = lanes.map(() => []);

  function search(k) {
    if (k === jobs.length) {
      let total = F.ZERO;
      for (let i = 0; i < lanes.length; i += 1) {
        total = F.add(total, laneCharge(lanes[i], laneUnits[i]));
      }
      if (best === null || F.cmp(total, best.total) < 0) {
        best = { total, pick: [...pick], placed: laneUnits.map((xs) => [...xs]) };
      }
      return;
    }
    for (let i = 0; i < lanes.length; i += 1) {
      if (!ok[k][i]) continue;
      const nextLoad = F.add(F.sum(laneUnits[i]), units[k]);
      if (cap[i] !== null && F.cmp(nextLoad, cap[i]) > 0) continue;
      pick[k] = i;
      laneUnits[i].push(units[k]);
      search(k + 1);
      laneUnits[i].pop();
    }
  }

  search(0);
  if (best === null) return { feasible: false, assignment: {}, charges: {}, total: null };
  return {
    feasible: true,
    assignment: Object.fromEntries(jobs.map((j, k) => [j.id, lanes[best.pick[k]].id])),
    charges: Object.fromEntries(lanes.flatMap((l, i) => (best.placed[i].length ? [[l.id, fixed(laneCharge(l, best.placed[i]), places)]] : []))),
    total: fixed(best.total, places),
  };
}

// Evaluates a player's job -> laneId assignment: charges, total, capacity/deadline issues, and whether every job is placed.
export function evalSchedule(c, assignment = {}) {
  const places = c.places ?? 4;
  const byLane = new Map(c.lanes.map((l) => [l.id, []]));
  const dead = [];
  for (const j of c.jobs) {
    const lid = assignment[j.id];
    if (!lid || !byLane.has(lid)) continue;
    byLane.get(lid).push(j);
    const lane = c.lanes.find((l) => l.id === lid);
    if (j.deadline != null && F.cmp(num(lane.turnaround ?? 0), num(j.deadline)) > 0) dead.push({ job: j.id, lane: lid });
  }
  const over = [];
  const charges = {};
  let total = F.ZERO;
  for (const lane of c.lanes) {
    const placed = byLane.get(lane.id);
    if (!placed.length) continue;
    const load = F.sum(placed.map((j) => num(j.units)));
    if (lane.capacity != null && F.cmp(load, num(lane.capacity)) > 0) over.push({ lane: lane.id, load: fixed(load, places), capacity: lane.capacity });
    const ch = laneCharge(lane, placed.map((j) => num(j.units)));
    charges[lane.id] = fixed(ch, places);
    total = F.add(total, ch);
  }
  return {
    charges,
    total: Object.keys(charges).length ? fixed(total, places) : 0,
    over,
    dead,
    allPlaced: c.jobs.every((j) => assignment[j.id] && byLane.has(assignment[j.id])),
  };
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function check(c, build = {}) {
  const answer = solve(c);
  if (!answer.feasible) {
    const ok = build.feasible === false && !Object.keys(build.assignment ?? {}).length && !Object.keys(build.charges ?? {}).length && build.total === null;
    return { ok, answer, left: ok ? [] : ['feasible'] };
  }
  const { over, dead, allPlaced } = evalSchedule(c, build.assignment);
  const ok = build.feasible === true && allPlaced && over.length === 0 && dead.length === 0
    && same(build.assignment, answer.assignment) && same(build.charges, answer.charges) && build.total === answer.total;
  const left = c.jobs.filter((j) => build.assignment?.[j.id] !== answer.assignment[j.id]).map((j) => j.id);
  if (!left.length && !ok) left.push('total');
  return { ok, answer, left, over, dead };
}
