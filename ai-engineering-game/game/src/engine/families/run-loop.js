// run-loop: K8, the loop calls the model at most `maxRounds` (eight) times; a reply without tool calls ends it.
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/run_loop.py.
// Build (what the bench sends): {modelCalls, toolMessages, totalMessages, outcome: 'answered'|'round_limit', copy?: reply[]}.
// The four counters are the placed dials and the flag lamp; `copy` is the what-if roll (a reply is "final" or {tool_calls: [name...]}).
import { mulberry32, pickInt } from '../rng.js';
import { authoredDraw } from '../authored.js';
import * as actVerify from './run-loop-act-verify.js';
import * as trace from './run-loop-trace.js';
import * as eventVerify from './run-loop-event-verify.js';

const isCall = (reply) => reply !== null && typeof reply === 'object' && !Array.isArray(reply); // python: isinstance(reply, dict)
export const isRetryTimeline = (c) => c?.mode === 'retry-timeline';

export function retryTimelineSteps(c, limit = c.maxAttempts) {
  const { tracks, outcomes, factor = 2, maxWait: cap } = c;
  const timeline = [];
  let now = 0;
  for (let n = 0; n < limit; n += 1) {
    if (n >= outcomes.length) throw new Error('an outcome is needed for every attempt made');
    let wait = n === 0 ? 0 : c.baseWait * (factor ** (n - 1));
    if (cap != null) wait = Math.min(wait, cap);
    now += wait;
    timeline.push({ attempt: n + 1, provider: tracks[n % tracks.length], outcome: outcomes[n], waitBefore: wait, at: now });
  }
  return { timeline, endsAt: now };
}

function solveRetryTimeline(c) {
  const { tracks, outcomes, factor = 2, maxWait: cap } = c;
  const timeline = [];
  let now = 0;
  let result = 'exhausted';
  for (let n = 0; n < c.maxAttempts; n += 1) {
    if (n >= outcomes.length) throw new Error('an outcome is needed for every attempt made');
    let wait = n === 0 ? 0 : c.baseWait * (factor ** (n - 1));
    if (cap != null) wait = Math.min(wait, cap);
    now += wait;
    const out = outcomes[n];
    timeline.push({ attempt: n + 1, provider: tracks[n % tracks.length], outcome: out, waitBefore: wait, at: now });
    if (typeof out === 'number' && Number.isInteger(out) && out >= 200 && out < 300) {
      result = 'success';
      break;
    }
    if (!(out === 'quality' || out === 429 || (typeof out === 'number' && Number.isInteger(out) && out >= 500 && out < 600))) {
      result = 'rejected';
      break;
    }
  }
  return { timeline, result, attempts: timeline.length, endsAt: now };
}

export function solve(c) {
  if (isRetryTimeline(c)) return solveRetryTimeline(c);
  if (actVerify.isActVerify(c)) return actVerify.solve(c);
  if (trace.isTrace(c)) return trace.solve(c);
  if (eventVerify.isEventVerify(c)) return eventVerify.solve(c);
  const roles = ['system', 'user'];
  let calls = 0;
  let tools = 0;
  let outcome = 'round_limit';
  for (const reply of c.modelReplies.slice(0, c.maxRounds)) {
    calls += 1;
    roles.push('assistant');
    if (!isCall(reply)) {
      outcome = 'answered'; // "final": no tool calls
      break;
    }
    roles.push(...reply.tool_calls.map(() => 'tool'));
    tools += reply.tool_calls.length;
  }
  return { modelCalls: calls, toolMessages: tools, totalMessages: roles.length, roles, outcome };
}

const FIELDS = ['modelCalls', 'toolMessages', 'totalMessages', 'outcome'];
const NEAR = 3; // concept: a what-if roll must be at least three replies longer or shorter than the real one

// K8: a reply without tool calls ends the loop, so an empty call list is a final reply. null when the roll is not a list of replies.
function normalize(roll) {
  if (!Array.isArray(roll)) return null;
  const out = roll.map((r) => {
    if (r === 'final') return 'final';
    if (!isCall(r) || !Array.isArray(r.tool_calls) || !r.tool_calls.every((t) => typeof t === 'string' && t)) return undefined;
    return r.tool_calls.length ? { tool_calls: [...r.tool_calls] } : 'final';
  });
  return out.includes(undefined) ? null : out;
}

// The case the build describes: the real roll, or the what-if copy when the build carries one (null: the copy is not a roll).
export function applyBuild(c, build = {}) {
  if (build.copy === undefined) return c;
  const modelReplies = normalize(build.copy);
  return modelReplies && { ...c, modelReplies };
}

// Why the what-if is refused (no lamp burns), or null: not a roll, the real roll, or fewer than three replies away from it.
export function refusal(c, build = {}) {
  const copy = applyBuild(c, build);
  if (!copy) return 'invalid';
  const real = normalize(c.modelReplies);
  if (JSON.stringify(copy.modelReplies) === JSON.stringify(real)) return 'same';
  return Math.abs(copy.modelReplies.length - real.length) < NEAR ? 'near' : null;
}

// ok when the placed dials and flag equal solve(c); `fields` says which of the four are right (a dial left unset is wrong).
export function check(c, build = {}) {
  if (isRetryTimeline(c)) {
    const answer = solve(c);
    const fields = {
      attempts: build.attempts === answer.attempts,
      result: build.result === answer.result,
      endsAt: build.endsAt === answer.endsAt,
      timeline: JSON.stringify(build.timeline ?? null) === JSON.stringify(answer.timeline),
    };
    const left = Object.keys(fields).filter((k) => !fields[k]);
    return { ok: !left.length, answer, fields, left };
  }
  if (actVerify.isActVerify(c)) return actVerify.check(c, build);
  if (trace.isTrace(c)) return trace.check(c, build);
  if (eventVerify.isEventVerify(c)) return eventVerify.check(c, build);
  const answer = solve(c);
  const fields = Object.fromEntries(FIELDS.map((f) => [f, build[f] === answer[f]]));
  return { ok: FIELDS.every((f) => fields[f]), answer, fields };
}

// What the world does with the what-if roll: the counters and the transcript of the copy, never the real roll's answer.
// null when the build has no copy; {refused} when the lane refuses it.
export function consequence(c, build = {}) {
  if (isRetryTimeline(c) || actVerify.isActVerify(c) || trace.isTrace(c) || eventVerify.isEventVerify(c)) return null;
  if (build.copy === undefined) return null;
  const refused = refusal(c, build);
  if (refused) return { refused };
  const { modelCalls, toolMessages, totalMessages, roles, outcome } = solve(applyBuild(c, build));
  return { replies: build.copy.length, modelCalls, toolMessages, totalMessages, roles, outcome };
}

// Harness tags for the build as placed: violate = ran past the cap of eight (K8's misconception), follow = kept it.
export function actionTags(c, build = {}) {
  if (isRetryTimeline(c) || actVerify.isActVerify(c) || trace.isTrace(c) || eventVerify.isEventVerify(c)) return c.rules.map((id) => `${id}:${check(c, build).ok ? 'follow' : 'violate'}`);
  const key = solve(c);
  const tags = new Set();
  if (build.modelCalls > c.maxRounds || (build.outcome === 'answered' && key.outcome === 'round_limit')) tags.add('K8:violate');
  if ((build.outcome === 'round_limit' && key.outcome === 'round_limit') || check(c, build).ok) tags.add('K8:follow');
  return [...tags];
}

// `rules` maps K id -> {statement, ranges: [[from, to]...]} (greybox: game/data/greybox.json). K8 explains every right and wrong build.
export function ruling(c, answer, rules) {
  const ids = c.rules?.length ? c.rules : ['K8'];
  const items = ids.map((id) => ({ id, ...rules[id] }));
  return {
    rules: ids,
    text: items.map((r) => r.statement).join(' '),
    lines: items.flatMap((r) => r.ranges),
    example: Boolean(c.synthetic || c.Note),
    items,
    misconception: items[0].misconception,
  };
}

const TOOLS = ['get_current_time', 'get_weather', 'find', 'read_file', 'search'];
const ASK = 'Run the loop on these scripted model replies. How many model calls, tool messages and total messages, and how does it end?';
const MAX_ROUNDS = 8;

// Same seed, same case. Varies what the family's `replay` names: tool rounds before the final reply (0 to 12), tool calls per round (1 to 4).
// Odd seed = counter-case: the final reply comes on call nine or later, so K8 stops the loop first. Even seed = a plain draw.
export function generate(seed, tag, variant, pool = [], previous) {
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const odd = seed % 2 === 1 && variant !== 'retry'; // counter-case: an odd seed, never on a retry draw
  const r = mulberry32(seed);
  const authored = authoredDraw(pool, previous, r);
  if (authored) return authored;
  const rounds = odd ? MAX_ROUNDS + pickInt(r, 5) : pickInt(r, 13);
  const modelReplies = Array.from({ length: rounds }, () => ({
    tool_calls: Array.from({ length: 1 + pickInt(r, 4) }, () => TOOLS[pickInt(r, TOOLS.length)]),
  }));
  modelReplies.push('final');
  return {
    id: `run-loop-s${seed}${sfx ? `-${sfx}` : ''}`,
    tag: tag ?? 'run-loop',
    rules: ['K8'],
    maxRounds: MAX_ROUNDS,
    ask: ASK,
    synthetic: true,
    modelReplies,
  };
}
