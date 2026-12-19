// retry-ledger: replay timed-out submissions against a server that remembers idempotency keys.
// A request with no key creates an order. A key younger than retentionHours replays the first result when the arguments
// match and is rejected when they differ. A key at least retentionHours old is purged, so the request is new.
// Port of oracle/families/retry_ledger.py. Answer: {outcomes: {requestId: outcome}, orders}.
// Mode `recovery` also has three shapes with no requests (see `shapeOf`):
//   handles {events: persist | release | crash} -> {handles: {handle: 'resolves'|'lost'}}; build {handles: {handle: 'resolves'|'lost'}}
//   budget {attempts, budget} -> {outcomes: {attempt: 'sent'|'blocked'}, left}; build {outcomes: {attempt: 'sent'|'blocked'}} (what is left is read off the sent ones)
//   resume {steps, completed, persisted | threads, lease?, now?, stepCost?, awaitingHuman?} -> {skipped, rerun, resumeFrom, claim?, redoCost?, workerReleased?};
//     build {lanes: {step: 'skipped'|'rerun'}, claim?: 'granted'|'denied', released?: boolean}
import { authoredDraw } from '../authored.js';
import { mulberry32 } from '../rng.js';

export const OUTCOMES = ['created', 'replayed', 'rejected'];
export const isTimeoutPolicy = (c) => c?.mode === 'timeout-policy';
export const shapeOf = (c) => (isTimeoutPolicy(c) ? 'timeout-policy' : c.requests ? 'requests' : c.events ? 'handles' : c.attempts ? 'budget' : 'resume');

// Arguments may be objects; equal means the same keys and values in any order.
const canon = (v) => (v && typeof v === 'object' ? (Array.isArray(v) ? v.map(canon) : Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]))) : v);
const sameArgs = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

function run({ retentionHours: limit, requests }) {
  const ledger = new Map();
  const rows = [];
  let last = null;
  for (const { id, key, args, hour } of requests) {
    if (rows.some((r) => r.id === id) || !Number.isInteger(hour) || (last !== null && hour < last)) {
      throw new Error('Requests need unique IDs and non-decreasing integer hours');
    }
    last = hour;
    const seen = key === null ? undefined : ledger.get(key);
    const age = seen ? hour - seen.hour : null;
    if (seen && age < limit) {
      const same = sameArgs(seen.args, args);
      rows.push({ id, outcome: same ? 'replayed' : 'rejected', why: same ? 'sameKey' : 'otherArgs', age });
    } else {
      rows.push({ id, outcome: 'created', why: key === null ? 'noKey' : seen ? 'purged' : 'newKey', age });
      if (key !== null) ledger.set(key, { args, hour });
    }
  }
  return rows;
}

// handles: a handle is judged at the first crash after its release, or at the end when none follows; it resolves when its task was persisted by then.
function handles({ events }) {
  const durable = new Set();
  let waiting = {};
  const out = {};
  const judge = () => { for (const [h, task] of Object.entries(waiting)) out[h] = durable.has(task) ? 'resolves' : 'lost'; waiting = {}; };
  for (const e of events) {
    if (e.op === 'persist') durable.add(e.task);
    else if (e.op === 'release') waiting[e.handle] = e.task;
    else judge();
  }
  judge();
  return out;
}

// budget: retries and fallbacks draw on one shared budget; a first attempt is free.
export const costOf = (a) => (a.kind === 'first' ? 0 : a.cost ?? 1);
function budget({ attempts, budget: total }) {
  let left = total;
  const outcomes = {};
  for (const a of attempts) {
    if (costOf(a) <= left) { left -= costOf(a); outcomes[a.id] = 'sent'; } else outcomes[a.id] = 'blocked';
  }
  return { outcomes, left };
}

// resume: "checkpoint" (default) resumes after the latest persisted completed step; "log" replays every persisted completed step and reruns the rest.
export const savedOf = (c) => (c.threads ? c.threads[c.thread] : c.persisted);
export const leaseHeld = (c) => 'lease' in c && c.now < c.lease.expiresAt;
function resume(c) {
  if (leaseHeld(c)) return { claim: 'denied', skipped: [], rerun: [], resumeFrom: null };
  const saved = c.steps.filter((s) => c.completed.includes(s) && savedOf(c).includes(s));
  const skipped = c.resume === 'log' ? saved : c.steps.slice(0, saved.length ? c.steps.indexOf(saved.at(-1)) + 1 : 0);
  const rerun = c.steps.filter((s) => !skipped.includes(s));
  return derive(c, skipped, rerun, 'granted');
}
// What the lanes say once the claim is granted: the first rerun step, what rerunning completed steps costs again, whether the worker is released.
function derive(c, skipped, rerun, claim) {
  return {
    skipped, rerun, resumeFrom: rerun[0] ?? null,
    ...('lease' in c && { claim }),
    ...('stepCost' in c && { redoCost: rerun.filter((s) => c.completed.includes(s)).reduce((n, s) => n + c.stepCost[s], 0) }),
    ...('awaitingHuman' in c && { workerReleased: c.awaitingHuman }),
  };
}

function timeoutPolicy(c) {
  const retry = [];
  const withheld = [];
  const reasons = {};
  for (const call of c.calls) {
    if (call.outcome !== 'timeout') continue;
    const { committed } = call;
    const why = call.idempotent ? 'idempotent' : committed === false ? 'not-committed' : committed ? 'committed' : 'commit-unknown';
    reasons[call.id] = why;
    (why === 'idempotent' || why === 'not-committed' ? retry : withheld).push(call.id);
  }
  return { retry, withheld, reasons };
}

export function solve(c) {
  if (isTimeoutPolicy(c)) return timeoutPolicy(c);
  if (c.mode === 'recovery' && !c.requests) {
    if (c.events) return { handles: handles(c) };
    if (c.attempts) return budget(c);
    return resume(c);
  }
  const rows = run(c);
  return { outcomes: Object.fromEntries(rows.map(({ id, outcome }) => [id, outcome])), orders: rows.filter((r) => r.outcome === 'created').length };
}

// The answer a recovery build gives, in the key's shape. A lane or verdict not placed stays out of its list or map.
export function answerOf(c, build = {}) {
  const kind = shapeOf(c);
  if (kind === 'handles') return { handles: build.handles ?? {} };
  if (kind === 'budget') {
    const outcomes = build.outcomes ?? {};
    const sentCost = c.attempts.filter(({ id }) => outcomes[id] === 'sent').reduce((n, a) => n + costOf(a), 0);
    return { outcomes, left: c.budget - sentCost };
  }
  if (build.claim === 'denied') return { claim: 'denied', skipped: [], rerun: [], resumeFrom: null };
  const lane = (name) => c.steps.filter((s) => build.lanes?.[s] === name);
  const out = derive(c, lane('skipped'), lane('rerun'), build.claim);
  if ('awaitingHuman' in c) out.workerReleased = build.released;
  return out;
}

// Maps compare without regard to key order, lists with it.
const norm = (v) => JSON.stringify(v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);
// recovery: `left` lists the handles, attempts or steps the build has wrong, and `claim` or `workerReleased` when those are.
function checkRecovery(c, build) {
  const answer = solve(c);
  const got = answerOf(c, build);
  const kind = shapeOf(c);
  const left = [];
  if (kind === 'handles') left.push(...Object.keys(answer.handles).filter((h) => got.handles[h] !== answer.handles[h]));
  else if (kind === 'budget') left.push(...c.attempts.filter(({ id }) => got.outcomes[id] !== answer.outcomes[id]).map(({ id }) => id));
  else {
    const lane = (r, s) => (r.skipped.includes(s) ? 'skipped' : r.rerun.includes(s) ? 'rerun' : null);
    if (answer.claim !== 'denied' && got.claim !== 'denied') left.push(...c.steps.filter((s) => lane(answer, s) !== lane(got, s)));
    if ('claim' in answer && got.claim !== answer.claim) left.push('claim');
    if ('workerReleased' in answer && got.workerReleased !== answer.workerReleased) left.push('workerReleased');
  }
  return { ok: Object.keys(answer).every((k) => norm(answer[k]) === norm(got[k])), answer, left };
}

export function check(c, build = {}) {
  if (isTimeoutPolicy(c)) {
    const answer = solve(c);
    const hasSkipped = Array.isArray(build.skipped);
    const ok = norm(build.retry ?? []) === norm(answer.retry)
      && norm(build.withheld ?? []) === norm(answer.withheld)
      && norm(build.reasons ?? {}) === norm(answer.reasons);
    const left = c.calls.filter((call) => {
      if (call.outcome !== 'timeout') {
        const badPlace = build.retry?.includes(call.id) || build.withheld?.includes(call.id) || call.id in (build.reasons ?? {});
        return badPlace || (hasSkipped && !build.skipped.includes(call.id));
      }
      const inRetry = answer.retry.includes(call.id);
      return build.reasons?.[call.id] !== answer.reasons[call.id]
        || Boolean(build.retry?.includes(call.id)) !== inRetry
        || Boolean(build.withheld?.includes(call.id)) !== !inRetry;
    }).map((call) => call.id);
    const rows = hasSkipped
      ? Object.fromEntries(c.calls.map((call) => [call.id, !left.includes(call.id)]))
      : undefined;
    return { ok: ok && !left.length, answer, left, ...(rows && { fields: { rows } }) };
  }
  if (shapeOf(c) !== 'requests') return checkRecovery(c, build);
  const { outcomes = {}, orders = null } = build;
  const answer = solve(c);
  const left = c.requests.filter(({ id }) => outcomes[id] !== answer.outcomes[id]).map(({ id }) => id);
  if (orders !== answer.orders) left.push('orders');
  return { ok: left.length === 0, answer, left };
}

export const consequence = () => null;

export function ruling(c, result, chapterRules) {
  const items = c.rules.map((id) => ({ id, ...chapterRules[id] }));
  return {
    rules: c.rules,
    text: items.map(({ statement }) => statement).join(' '),
    lines: items.flatMap(({ ranges }) => ranges),
    items,
    misconception: items[0]?.misconception,
    ...(shapeOf(c) === 'requests' ? { rows: run(c), orders: result.orders } : { key: result }),
  };
}

export function generate(seed, tag, variant, pool, previous) {
  return authoredDraw(pool, previous, mulberry32(seed));
}
