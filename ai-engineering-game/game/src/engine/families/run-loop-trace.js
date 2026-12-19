// run-loop, mode "trace": events on one serial queue, in rail order. Pure, no DOM; `solve` ports _trace in oracle/families/run_loop.py.
// Case: events [{action: enqueue|advance|wait|start|stop, duration?}], one time unit. enqueue adds a job after the last one (duration);
// advance moves the clock; wait moves it to the last job's finish; start and stop bracket the measured stretch.
// Build (what the bench sends): {elapsed, pendingAtStart, pendingAtStop, completedDuring}; an unset field is absent.
export const isTrace = (c) => c?.mode === 'trace';
export const isSteps = (c) => isTrace(c) && 'steps' in c;
export const FIELDS = ['elapsed', 'pendingAtStart', 'pendingAtStop', 'completedDuring'];

// trace over steps: `classify` puts each step in the first band its field falls in; `stopWhen` ends the run at the first step whose
// field (or the max/min over a map of values) passes the test; `extractPolicy` reads the best action per state off the last step run.
const CMP = { lt: (a, b) => a < b, lte: (a, b) => a <= b, gt: (a, b) => a > b, gte: (a, b) => a >= b, eq: (a, b) => a === b };
const inBand = (v, { min, max }) => (min === undefined || v >= min) && (max === undefined || v <= max);
export const greedy = (qValues) => Object.fromEntries(Object.entries(qValues).map(([state, acts]) =>
  [state, Object.keys(acts).reduce((best, a) => (acts[a] > acts[best] || (acts[a] === acts[best] && a > best) ? a : best))]));
export const stopOf = (c) => {
  const { stopWhen: w } = c;
  const at = c.steps.findIndex((step) => {
    const raw = step[w.field];
    const metric = w.agg === 'max' ? Math.max(...Object.values(raw)) : w.agg === 'min' ? Math.min(...Object.values(raw)) : raw;
    return CMP[w.op](metric, w.value);
  });
  return at < 0 ? null : at;
};
function solveSteps(c) {
  const out = {};
  if (c.classify) out.labels = Object.fromEntries(c.steps.map((step) => [step.id, c.classify.bands.find((b) => inBand(step[c.classify.field], b))?.label]).filter(([, label]) => label !== undefined));
  let last = c.steps.at(-1);
  if (c.stopWhen) {
    const at = stopOf(c);
    if (at !== null) last = c.steps[at];
    out.stoppedAt = at === null ? null : c.steps[at].id;
    out.stepsRun = at === null ? c.steps.length : at + 1;
  }
  if (c.extractPolicy && last?.qValues) out.policy = greedy(last.qValues);
  return out;
}

// What the bench sends for a steps case: {labels: {stepId: label}} or {stoppedAt: stepId|'none', policy: {state: action}}.
function placedSteps(c, build) {
  const out = {};
  if (c.classify) out.labels = build.labels ?? {};
  if (c.stopWhen) {
    const at = c.steps.findIndex((step) => step.id === build.stoppedAt);
    out.stoppedAt = at < 0 ? (build.stoppedAt === 'none' ? null : undefined) : build.stoppedAt;
    out.stepsRun = at < 0 ? (build.stoppedAt === 'none' ? c.steps.length : undefined) : at + 1;
  }
  if (c.extractPolicy) out.policy = build.policy ?? {};
  return out;
}

export function solve(c) {
  if (isSteps(c)) return solveSteps(c);
  let clock = 0;
  let start = 0;
  let pendingAtStart = 0;
  const finishes = [];
  for (const { action, duration } of c.events) {
    if (action === 'enqueue') finishes.push(Math.max(clock, finishes.at(-1) ?? 0) + duration);
    else if (action === 'advance') clock += duration;
    else if (action === 'wait' && finishes.length) clock = Math.max(clock, finishes.at(-1));
    else if (action === 'start') {
      start = clock;
      pendingAtStart = finishes.filter((t) => t > clock).length;
    } else if (action === 'stop') {
      return {
        elapsed: clock - start,
        pendingAtStart,
        pendingAtStop: finishes.filter((t) => t > clock).length,
        completedDuring: finishes.filter((t) => t > start && t <= clock).length,
      };
    }
  }
  throw new Error('A trace needs a stop event');
}

// ok when every placed number equals solve(c); `fields` says which are right (a number left unset is wrong).
export function check(c, build = {}) {
  const answer = solve(c);
  if (isSteps(c)) {
    const placed = placedSteps(c, build);
    const sort = (v) => (v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);
    const fields = Object.fromEntries(Object.keys(answer).map((k) => [k, placed[k] !== undefined && JSON.stringify(sort(placed[k])) === JSON.stringify(sort(answer[k]))]));
    return { ok: Object.values(fields).every(Boolean), answer, fields, placed };
  }
  const fields = Object.fromEntries(FIELDS.map((f) => [f, build[f] === answer[f]]));
  return { ok: FIELDS.every((f) => fields[f]), answer, fields };
}
