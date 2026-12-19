// schedule-board: timed blocks placed on shared time lanes. The case shape is the comment at the top of oracle/families/schedule_board.py;
// this file is its port. The player's build is {schedule, flag}; `solve(c)` judges the schedule the case itself proposes.
import { mulberry32 } from '../rng.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const byText = (a, b) => (a < b ? -1 : Number(a > b));

// Split the timeline at every interval edge and sum the demand active over each piece.
function sweep(intervals) {
  const points = [...new Set(intervals.flatMap(([start, end]) => [start, end]))].sort((a, b) => a - b);
  const spans = [];
  let peak = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const [t0, t1] = [points[i], points[i + 1]];
    const active = intervals.filter(([start, end]) => start <= t0 && t1 <= end);
    const load = active.reduce((sum, [, , demand]) => sum + demand, 0);
    peak = Math.max(peak, load);
    if (active.length) spans.push([t0, t1, load, active.map(([, , , id]) => id).sort(byText)]);
  }
  return { spans, peak };
}

function overloads(spans, capacity, kind, at) {
  const found = [];
  for (const [t0, t1, load, operations] of spans) {
    if (load <= capacity) continue;
    const last = found.at(-1);
    if (last && last.interval[1] === t0 && sameList(last.operations, operations)) last.interval[1] = t1;
    else found.push({ kind, at, interval: [t0, t1], operations });
  }
  return found;
}

export function solve(c) {
  const { lanes, operations, schedule } = c;
  const laneById = new Map(lanes.map((lane) => [lane.id, lane]));
  const opIds = new Set(operations.map(({ id }) => id));
  const failures = Object.keys(schedule).sort(byText).filter((id) => !opIds.has(id)).map((id) => ({ kind: 'unknown_operation', at: id }));

  const placed = new Map();
  for (const op of operations) {
    const entry = schedule[op.id];
    if (!entry) {
      if (op.required ?? true) failures.push({ kind: 'missing_operation', at: op.id });
      continue;
    }
    const lane = entry.lane ?? null;
    const start = entry.start ?? null;
    const laneRow = laneById.get(lane);
    if (!laneRow) failures.push({ kind: 'unknown_lane', at: op.id, lane });
    else if (laneRow.allowedKinds && !laneRow.allowedKinds.includes(op.kind)) failures.push({ kind: 'lane_forbidden', at: op.id, lane });
    if (!isNum(start) || start < 0) {
      failures.push({ kind: 'invalid_start', at: op.id, lane });
      continue;
    }
    placed.set(op.id, [lane, start, start + op.duration]);
    if (start < (op.release ?? 0)) failures.push({ kind: 'before_release', at: op.id, lane });
    if (op.timestamp != null && start !== op.timestamp) failures.push({ kind: 'timestamp_mismatch', at: op.id, lane });
    if (op.deadline != null && start + op.duration > op.deadline) failures.push({ kind: 'missed_deadline', at: op.id, lane });
  }

  for (const op of operations) {
    if (!placed.has(op.id)) continue;
    const [lane, start] = placed.get(op.id);
    for (const dep of op.after ?? []) {
      const { id, from = 'end', minDelay = 0, maxDelay = null } = typeof dep === 'string' ? { id: dep } : dep;
      if (!placed.has(id)) {
        failures.push({ kind: 'missing_dependency', at: op.id, dependency: id });
        continue;
      }
      const [, depStart, depEnd] = placed.get(id);
      const delta = start - (from === 'start' ? depStart : depEnd);
      if (delta < minDelay) failures.push({ kind: 'precedence', at: op.id, dependency: id, lane });
      if (maxDelay !== null && delta > maxDelay) failures.push({ kind: 'stale_dependency', at: op.id, dependency: id, lane });
    }
  }

  const live = operations.filter(({ id, duration }) => placed.has(id) && duration > 0);
  for (const lane of lanes) {
    const ivs = live.filter(({ id, demand = 1 }) => placed.get(id)[0] === lane.id && demand > 0)
      .map((op) => [placed.get(op.id)[1], placed.get(op.id)[2], op.demand ?? 1, op.id]);
    failures.push(...overloads(sweep(ivs).spans, lane.capacity ?? 1, 'lane_capacity', lane.id));
  }
  const pool = live.filter((op) => (op.poolDemand ?? op.demand ?? 1) > 0)
    .map((op) => [placed.get(op.id)[1], placed.get(op.id)[2], op.poolDemand ?? op.demand ?? 1, op.id]);
  const all = sweep(pool);
  if (c.poolCapacity != null) failures.push(...overloads(all.spans, c.poolCapacity, 'pool_capacity', 'pool'));

  const ends = [...placed.values()].map(([, , end]) => end);
  const completion = ends.length ? Math.max(...ends) : 0;
  const waits = operations.filter(({ id }) => placed.has(id)).map((op) => Math.max(0, placed.get(op.id)[1] - (op.release ?? 0)));
  const capacityTime = lanes.reduce((sum, lane) => sum + (lane.capacity ?? 1), 0) * completion;
  const busy = operations.filter(({ id }) => placed.has(id)).reduce((sum, op) => sum + op.duration * (op.demand ?? 1), 0);
  const idle = capacityTime - busy;
  const measures = {
    completion,
    totalWait: waits.reduce((sum, w) => sum + w, 0),
    maxWait: waits.length ? Math.max(...waits) : 0,
    idle,
    utilization: capacityTime > 0 ? busy / capacityTime : 0,
    idleFraction: capacityTime > 0 ? idle / capacityTime : 0,
    peakDemand: all.peak,
    scheduledCount: placed.size,
  };

  const objectives = c.objectives ?? {};
  for (const name of Object.keys(objectives).sort(byText)) {
    const [lower, upper] = objectives[name];
    const value = measures[name];
    if ((lower !== null && value < lower) || (upper !== null && value > upper)) failures.push({ kind: 'objective', at: name, value, band: [lower, upper] });
  }
  return { accepted: failures.length === 0, failures, measures };
}

// What a claim "this schedule fails" may point at: `block:<op>`, `handoff:<dependency>:<op>`, `lane:<id>`, `pool` and `measure:<name>`.
// An overload names every block in the overlap, so pinning one of them counts.
export function culprits(outcome) {
  const keys = new Set();
  for (const { kind, at, dependency, lane, operations } of outcome.failures) {
    if (kind === 'objective') keys.add(`measure:${at}`);
    else if (kind === 'lane_capacity' || kind === 'pool_capacity') {
      keys.add(kind === 'pool_capacity' ? 'pool' : `lane:${at}`);
      operations.forEach((id) => keys.add(`block:${id}`));
    } else {
      keys.add(`block:${at}`);
      if (dependency !== undefined) keys.add(`handoff:${dependency}:${at}`);
      if (kind === 'lane_forbidden') keys.add(`lane:${lane}`);
    }
  }
  return keys;
}

const scheduleOf = ({ schedule = {} } = {}) => schedule;

// The case carries a proposed schedule and the player judges it. Without a flag the player says it holds: right when the solver accepts.
// With a flag (`build.flag`, a culprit key) the player says it fails there: right when the solver rejects and names that spot.
// The schedule the player left on the bench is what the solver judges, so a move that repairs it also wins.
export function check(c, build = {}) {
  const outcome = solve({ ...c, schedule: scheduleOf(build) });
  const named = culprits(outcome);
  const flag = build.flag ?? null;
  const ok = flag ? !outcome.accepted && named.has(flag) : outcome.accepted;
  return { ok, answer: { schedule: c.schedule }, left: outcome.failures.map(({ kind, at }) => `${kind}:${at}`), outcome, flag, named: [...named] };
}

// The probe: the failures and measures of the schedule as it stands.
export const consequence = (c, build) => solve({ ...c, schedule: scheduleOf(build) });

export const rulesOf = (c) => c.rules ?? [c.ruleId];

export function ruling(c, result, chapterRules) {
  const rules = rulesOf(c);
  const items = rules.map((id) => ({ id, ...chapterRules[id] }));
  return {
    rules,
    text: items.map(({ statement }) => statement).join(' '),
    lines: items.flatMap(({ ranges }) => ranges),
    items,
    outcome: result.outcome,
    flag: result.flag,
    named: result.named,
  };
}

// The game supplies this step's authored cases for retry and review draws. The seed only reorders the blocks.
export function generate(seed, tag, variant, pool, previous) {
  const random = mulberry32(seed);
  const ofTag = pool.filter((x) => x.tag === tag && x.id !== previous?.id);
  const choices = ofTag.length ? ofTag : pool.filter((x) => x.id !== previous?.id);
  const options = choices.length ? choices : pool;
  const c = options[Math.floor(random() * options.length)];
  const operations = [...c.operations];
  for (let i = operations.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [operations[i], operations[j]] = [operations[j], operations[i]];
  }
  return { ...c, operations };
}
