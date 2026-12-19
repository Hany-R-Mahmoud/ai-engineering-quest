// prompt-rules: K24 (a rule applies only inside its own tag, tag `rule-scope`) and K25 (a procedure with exits, tag `sop`).
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/prompt_rules.py (`_scope`, `_sop`). No value is rounded here (R20 does not apply).
// rule-scope build: {applies: ruleId[], copy?: {scope, kind, externalSideEffects}}; sop build: {endsAt: gate, actions: token[], copy?: {exists, isConfig, sizeMB}}.
import { mulberry32, pickInt } from '../rng.js';
import { authoredDraw } from '../authored.js';
import * as reward from './prompt-rules-reward.js';

export const REVIEW_STEPS = ['propose', 'review', 'check', 'merge', 'rebuild', 'publish'];
export const REVIEW_FACTS = ['independentCheck', 'evidencePasses', 'limitReached', 'automatedChecksPass'];
export const isKnowledgeReview = (c) => c.mode === 'knowledge-review';
export const isCancelPolicy = (c) => c.mode === 'cancel-policy';
export const isGateTable = (c) => c.mode === 'gate-table';
export const isSopChain = (c) => c.mode === 'sop';

const gcd = (a, b) => (b ? gcd(b, a % b) : (a < 0n ? -a : a));
const frac = (x) => {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(x));
  const d0 = BigInt(m[2] + (m[3] ?? ''));
  const exp = Number(m[4] ?? 0) - (m[3]?.length ?? 0);
  const s = m[1] ? -d0 : d0;
  const [n, d] = exp >= 0 ? [s * 10n ** BigInt(exp), 1n] : [s, 10n ** BigInt(-exp)];
  const g = gcd(n, d) || 1n;
  return { n: n / g, d: d / g };
};
const cmpFrac = (a, b) => {
  const x = a.n * b.d;
  const y = b.n * a.d;
  return x < y ? -1 : x > y ? 1 : 0;
};
const mulFrac = (a, b) => ({ n: a.n * b.n, d: a.d * b.d });

// gate-table: gates in force for the case's scope are tried by precedence (highest first, authored order breaks ties); every gate
// whose tests hold is matched and sets the action, and a matched gate that stops (the default) ends the run.
const present = (facts, key) => key in facts && facts[key] !== null;
const eq = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const truthy = (v) => !(v === null || v === undefined || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length));
const TESTS = {
  present: (f, { key }) => present(f, key),
  missing: (f, { key }) => !present(f, key),
  truthy: (f, { key }) => truthy(f[key]),
  falsy: (f, { key }) => !truthy(f[key]),
  eq: (f, { key, value }) => eq(f[key], value),
  ne: (f, { key, value }) => !eq(f[key], value),
  in: (f, { key, value }) => value.some((x) => eq(f[key], x)),
  not_in: (f, { key, value }) => !value.some((x) => eq(f[key], x)),
  gt: (f, { key, value }) => present(f, key) && f[key] > value,
  gte: (f, { key, value }) => present(f, key) && f[key] >= value,
  lt: (f, { key, value }) => present(f, key) && f[key] < value,
  lte: (f, { key, value }) => present(f, key) && f[key] <= value,
};
const gateScopes = (c) => (c.activeScopes ? new Set(c.activeScopes) : 'scope' in c ? new Set([c.scope]) : null);
export const gatesInForce = (c) => {
  const scopes = gateScopes(c);
  return c.gates.filter((g) => !(scopes && g.scope !== undefined && g.scope !== null && !scopes.has(g.scope)));
};
// every gate in the order they are tried
export const gateOrder = (c) => c.gates.map((g, i) => [g, i]).sort(([a, i], [b, j]) => (b.precedence ?? 0) - (a.precedence ?? 0) || i - j).map(([g]) => g);
const holds = (c, g) => [].concat(g.when ?? []).every((t) => TESTS[t.op](c.facts, t));

function gateTable(c) {
  const inForce = new Set(gatesInForce(c));
  const matched = [];
  let action = c.defaultAction ?? null;
  let stoppedAt = null;
  for (const g of gateOrder(c)) {
    if (!inForce.has(g) || !holds(c, g)) continue;
    matched.push(g.id);
    action = g.action;
    if (g.stop ?? true) {
      stoppedAt = g.id;
      break;
    }
  }
  return { matched, action, stoppedAt };
}

// What the bench sends: {fires: [gate ids]}, the gates the player says fire before the run ends. The result they would give, tried in order.
export function firedResult(c, build = {}) {
  const fires = new Set(build.fires ?? []);
  const matched = [];
  let action = c.defaultAction ?? null;
  let stoppedAt = null;
  for (const g of gateOrder(c)) {
    if (!fires.has(g.id)) continue;
    matched.push(g.id);
    action = g.action;
    if (g.stop ?? true) {
      stoppedAt = g.id;
      break;
    }
  }
  return { matched, action, stoppedAt };
}

// cancel-policy (lines 454-459, 502-506): server facts decide; the customer's reason and the model's expected_* values are only logged.
function cancelDecide(f) {
  if (f.anySegmentUsed) return 'refuse';
  if (!Number.isInteger(f.minutesSinceBooking) || f.minutesSinceBooking < 0) return 'refuse';
  if (f.minutesSinceBooking <= 1440 || f.flightStatus === 'cancelled_by_airline' || f.cabin === 'business') return 'cancel'; // 1440 minutes is inclusive
  if (f.cabin === 'economy' || f.cabin === 'basic_economy') return f.insured ? 'cancel' : 'refuse';
  return 'refuse';
}

function cancelPolicy({ requests }) {
  const decisions = {};
  const logged = [];
  for (const { id, facts, expected } of requests) {
    if (Object.hasOwn(decisions, id)) throw new Error('Request IDs must be unique');
    decisions[id] = cancelDecide(facts);
    if (expected.cabin !== facts.cabin || expected.insured !== facts.insured) logged.push(id);
  }
  return { decisions, logged };
}

function knowledgeReview({ review }) {
  if (REVIEW_FACTS.some((key) => typeof review[key] !== 'boolean')) throw new Error('Review facts must be boolean');
  if (!review.independentCheck || !review.evidencePasses) {
    return { steps: REVIEW_STEPS.slice(0, 2), outcome: review.limitReached ? 'human_review' : 'revise' };
  }
  return review.automatedChecksPass
    ? { steps: [...REVIEW_STEPS], outcome: 'publish' }
    : { steps: REVIEW_STEPS.slice(0, 3), outcome: 'fix_checks' };
}

const GATES = ['check', 'classify', 'preprocess', 'execute', 'verify']; // the five-step procedure, in order
const KINDS = ['read', 'modify', 'retry'];
const TOKENS = ['log_error_and_stop', 'backup', 'stream']; // canonical order of a sop answer's actions (the stop's log slip first)

const isSop = (c) => 'file' in c;

function scope(c) {
  const a = c.action;
  const rules = c.prompt[a.scope] ?? []; // K24: a rule applies only inside its own tag
  const kind = a.kind;
  const side = Boolean(a.externalSideEffects);
  const out = [];
  for (const r of rules) {
    const t = r.text.toLowerCase();
    let ok;
    if (t.includes('before reading')) ok = kind === 'read';
    else if (t.includes('before modifying')) ok = kind === 'modify';
    else if (t.includes('timeout')) ok = true; // every network request
    else if (t.includes('retry transient')) ok = kind === 'retry';
    else if (t.includes('external side effects')) ok = kind === 'retry' && side;
    else ok = false;
    if (ok) out.push(r.id);
  }
  return { applies: out };
}

function sop(c) {
  const f = c.file;
  if (!f.exists) return { steps: ['check'], actions: ['log_error_and_stop'], endsAt: 'check' };
  const actions = [];
  if (f.isConfig) actions.push('backup'); // at preprocessing
  if (f.sizeMB > 1) actions.push('stream'); // exactly 1 MB is not over 1 MB
  return { steps: [...GATES], actions, endsAt: 'verify' };
}

function sopCond(facts, cond) {
  if ('ref' in cond) {
    const val = facts[cond.key];
    const other = facts[cond.ref];
    if (val == null || other == null) return false;
    const c = cmpFrac(frac(val), mulFrac(frac(other), frac(cond.times ?? 1)));
    return { gt: c > 0, gte: c >= 0, lt: c < 0, lte: c <= 0, eq: c === 0, ne: c !== 0 }[cond.op];
  }
  if (cond.op === 'under' || cond.op === 'not_under') {
    const path = facts[cond.key];
    const root = cond.value.replace(/\/+$/, '');
    const inside = path != null && (path === root || path.startsWith(`${root}/`));
    return cond.op === 'under' ? inside : !inside;
  }
  return TESTS[cond.op](facts, cond);
}

export function sopChain(c) {
  const results = {};
  const passed = [];
  const stopped = [];
  let total = 0;
  for (const parcel of c.parcels) {
    const failed = [];
    let stoppedAt = null;
    let cost = 0;
    for (const gate of c.gates) {
      if (stoppedAt === null) cost += gate.cost ?? 0;
      if (gate.when.every((cond) => sopCond(parcel.facts, cond))) {
        failed.push(gate.id);
        if (stoppedAt === null && (gate.action ?? 'stop') === 'stop') stoppedAt = gate.id;
      }
    }
    results[parcel.id] = { stoppedAt, failed, cost };
    (stoppedAt === null ? passed : stopped).push(parcel.id);
    total += cost;
  }
  return { results, passed, stopped, total, ...('budget' in c && { overBudget: total > c.budget }) };
}

export function solve(c) {
  if (isSopChain(c)) return sopChain(c);
  if (isGateTable(c)) return gateTable(c);
  if (reward.isPick(c)) return reward.solve(c);
  if (isCancelPolicy(c)) return cancelPolicy(c);
  if (isKnowledgeReview(c)) return knowledgeReview(c);
  return isSop(c) ? sop(c) : scope(c);
}

// ---- rule-scope ----

// Every card on the rule wall with its tag frame, in prompt order (the player drags the ones that apply into the tray).
export function cards(c) {
  return Object.entries(c.prompt ?? {}).flatMap(([tag, rs]) => rs.map(({ id, text }) => ({ id, text, scope: tag })));
}

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// The tray as a build gives it, in wall order (never the key's order); ids not on the wall come last.
function tray(c, build) {
  const given = Array.isArray(build.applies) ? [...new Set(build.applies)] : [];
  const wall = cards(c).map((k) => k.id);
  return [...wall.filter((id) => given.includes(id)), ...given.filter((id) => !wall.includes(id))];
}

// The case the build describes: the real one, or the what-if copy (the real state with the copy's changed tags laid over it);
// null when the copy is not a valid action token / parcel.
export function applyBuild(c, build = {}) {
  if (build.copy === undefined) return c;
  const x = build.copy;
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  if (isSop(c)) {
    const f = { ...c.file, ...x };
    const ok = typeof f.exists === 'boolean' && typeof f.isConfig === 'boolean' && Number.isFinite(f.sizeMB) && f.sizeMB > 0;
    return ok ? { ...c, file: f } : null;
  }
  const a = { ...c.action, ...x };
  return c.prompt[a.scope] && KINDS.includes(a.kind) ? { ...c, action: { scope: a.scope, kind: a.kind, externalSideEffects: Boolean(a.externalSideEffects) } } : null;
}

// Why the what-if is refused (no lamp burns), or null: not a valid token, or its consequence equals the real case's (E-05: outcomes, not tags).
// sop: the copy's walk (steps, actions, stop) equals the real walk, so a missing file refuses every isConfig / sizeMB flip and "exactly 1 MB"
// refuses any size up to 1 MB. rule-scope: the copy's count equals the real count (the consequence is the count only).
// A copy with another consequence always exists: sop has a missing file against an existing one and the config / size steps in between;
// rule-scope counts run 0 (file retry), 1 (a read, a modify, a network read), 2 and 3 (network retry), so a partner exists for every case.
export function refusal(c, build = {}) {
  if (isKnowledgeReview(c) || isCancelPolicy(c) || reward.isPick(c) || isGateTable(c) || isSopChain(c)) return 'invalid';
  const copy = applyBuild(c, build);
  if (!copy) return 'invalid';
  if (isSop(c)) return JSON.stringify(solve(copy)) === JSON.stringify(solve(c)) ? 'same' : null;
  return solve(copy).applies.length === solve(c).applies.length ? 'same' : null;
}

// What a build says in the answer's own shape (null: sop build without a gate). rule-scope: the tray; sop: the gates walked and the tokens on the parcel.
export function buildAnswer(c, build = {}) {
  if (isCancelPolicy(c)) return { decisions: { ...build.decisions }, logged: [...(build.logged ?? [])] };
  if (isKnowledgeReview(c)) return { steps: build.steps, outcome: build.outcome };
  if (!isSop(c)) return { applies: tray(c, build) };
  const i = GATES.indexOf(build.endsAt);
  if (i < 0) return null;
  const given = new Set(Array.isArray(build.actions) ? build.actions : []);
  if (build.endsAt === 'check') given.add('log_error_and_stop'); // the stop at check logs its error (the log slip is the world's, not a token to place)
  const actions = [...TOKENS.filter((t) => given.has(t)), ...[...given].filter((t) => !TOKENS.includes(t))];
  return { steps: GATES.slice(0, i + 1), actions, endsAt: build.endsAt };
}

// ok when the build gives solve(c) (the tray holds exactly the applying rules; the parcel stops at the key's gate with the key's extras).
// `extra` / `missing` name the rules (rule-scope) or tokens (sop) the player put in too many or left out.
export function check(c, build = {}) {
  if (reward.isPick(c)) return reward.check(c, build);
  const answer = solve(c);
  if (isSopChain(c)) {
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const left = c.parcels.filter((p) => !same(build.results?.[p.id], answer.results[p.id])).map((p) => p.id);
    const ok = !left.length && same(build.passed, answer.passed) && same(build.stopped, answer.stopped)
      && build.total === answer.total && (!('budget' in c) || build.overBudget === answer.overBudget);
    return { ok, answer, left };
  }
  if (isGateTable(c)) {
    const got = new Set(build.fires ?? []);
    const extra = [...got].filter((id) => !answer.matched.includes(id));
    const missing = answer.matched.filter((id) => !got.has(id));
    // a gate the bench left out of both lists (`fires`, `skips`) is wrong too
    const loose = build.skips ? c.gates.map(({ id }) => id).filter((id) => !got.has(id) && !build.skips.includes(id)) : [];
    return { ok: !extra.length && !missing.length && !loose.length, answer, extra, missing, loose, placed: firedResult(c, build) };
  }
  const got = buildAnswer(c, build);
  if (isCancelPolicy(c)) {
    const wrong = c.requests.map(({ id }) => id).filter((id) => got.decisions[id] !== answer.decisions[id]);
    const logged = got.logged.length === answer.logged.length && answer.logged.every((id) => got.logged.includes(id));
    return { ok: !wrong.length && logged, answer, wrong, fields: { decisions: !wrong.length, logged } };
  }
  if (isKnowledgeReview(c)) {
    const steps = JSON.stringify(got.steps) === JSON.stringify(answer.steps);
    const outcome = got.outcome === answer.outcome;
    return { ok: steps && outcome, answer, fields: { steps, outcome } };
  }
  if (!isSop(c)) {
    if (!Array.isArray(build.applies)) return { ok: false, answer, extra: [], missing: answer.applies }; // an untouched tray (no answer given) never wins a "no rule" draw
    const extra = got.applies.filter((id) => !answer.applies.includes(id));
    const missing = answer.applies.filter((id) => !got.applies.includes(id));
    return { ok: !extra.length && !missing.length, answer, extra, missing };
  }
  const actions = got?.actions ?? [];
  const fields = { endsAt: got?.endsAt === answer.endsAt, actions: sameSet(actions, answer.actions) };
  return {
    ok: fields.endsAt && fields.actions,
    answer,
    fields,
    extra: actions.filter((t) => !answer.actions.includes(t)),
    missing: answer.actions.filter((t) => !actions.includes(t)),
  };
}

// What the world does with the what-if copy: rule-scope shows how many cards apply to it (never which); sop walks the copy down the five gates.
// Never the real state's answer. null when the build has no copy; {refused} when the lane refuses it.
export function consequence(c, build = {}) {
  if (isKnowledgeReview(c) || isCancelPolicy(c) || reward.isPick(c) || isGateTable(c) || isSopChain(c)) return null;
  if (build.copy === undefined) return null;
  const refused = refusal(c, build);
  if (refused) return { refused };
  const answer = solve(applyBuild(c, build));
  return isSop(c) ? answer : { count: answer.applies.length };
}

// Harness tags for the build as placed. violate = did what the rule forbids (a card outside the action's own rules in the tray; an extra token
// the procedure does not give; running a missing file past the check exit). follow = the key. A build that only leaves something out carries no tag.
export function actionTags(c, build = {}) {
  if (isKnowledgeReview(c) || isCancelPolicy(c) || reward.isPick(c) || isGateTable(c) || isSopChain(c)) return c.rules.map((id) => `${id}:${check(c, build).ok ? 'follow' : 'violate'}`);
  const id = isSop(c) ? 'K25' : 'K24';
  const r = check(c, build);
  const tags = new Set();
  if (r.ok) tags.add(`${id}:follow`);
  const past = isSop(c) && GATES.indexOf(build.endsAt) > GATES.indexOf(r.answer.endsAt);
  if (r.extra.length || past) tags.add(`${id}:violate`);
  return [...tags];
}

// `rules` maps K id -> {statement, ranges: [[from, to]...]} (greybox: game/data/greybox.json). K24 / K25 explain every right and wrong build.
export function ruling(c, answer, rules) {
  const ids = c.rules?.length ? c.rules : [isSop(c) ? 'K25' : 'K24'];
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

// ---- generators ----

// The family's fixed rule texts (I-10: generators keep the F1/F2/N1-N3 texts, so the solver's keyword patterns always match).
const PROMPT = {
  file_operation: [
    { id: 'F1', text: 'Check that the path exists before reading a file' },
    { id: 'F2', text: 'Save a backup before modifying an existing file' },
  ],
  network_request: [
    { id: 'N1', text: 'Set the timeout to 30 seconds' },
    { id: 'N2', text: 'Retry transient failures at most 3 times' },
    { id: 'N3', text: 'For requests with external side effects, confirm the execution status before retrying' },
  ],
};
const SCOPE_ASK = 'Which rules in the prompt apply to this action?';
const SOP_ASK = 'Walk this file through the five-step procedure. Where does it stop and what extra actions happen?';
const CONFIG_EXT = ['yaml', 'json', 'toml', 'ini'];
const PLAIN_EXT = ['log', 'csv', 'txt'];

// Odd seed = the K24 trap: file_operation + retry (no rule applies) or a network retry with side effects (N3 joins N1 and N2).
// Even seed = a plain draw: read, modify, or a network retry without side effects.
function genScope(r, odd) {
  const plain = [
    { scope: 'file_operation', kind: 'read', externalSideEffects: false },
    { scope: 'file_operation', kind: 'modify', externalSideEffects: false },
    { scope: 'network_request', kind: 'retry', externalSideEffects: false },
  ];
  const trap = [
    { scope: 'file_operation', kind: 'retry', externalSideEffects: false },
    { scope: 'network_request', kind: 'retry', externalSideEffects: true },
  ];
  const pool = odd ? trap : plain;
  return { rules: ['K24'], ask: SCOPE_ASK, prompt: structuredClone(PROMPT), action: pool[pickInt(r, pool.length)] };
}

// Odd seed = the K25 trap: a missing file, or a file of exactly 1 MB. Even seed = an existing file, 0.1 to 5 MB, never exactly 1.
function genSop(r, odd) {
  const isConfig = r() < 0.5;
  const ext = isConfig ? CONFIG_EXT : PLAIN_EXT;
  const extension = ext[pickInt(r, ext.length)];
  let tenths = 1 + pickInt(r, 50);
  let exists = true;
  if (odd) {
    if (r() < 0.5) exists = false;
    else tenths = 10;
  } else if (tenths === 10) tenths = 11;
  return { rules: ['K25'], ask: SOP_ASK, file: { exists, extension, isConfig, sizeMB: tenths / 10 } };
}

// Same seed, same case. Varies what the family's `replay` names: the action scope, kind and side effects (tag `rule-scope`), or the file's
// existence, type and size (tag `sop`). Odd seed = counter-case, even seed = plain draw (see above). Default tag `rule-scope`.
export function generate(seed, tag, variant, pool = [], previous) {
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const odd = seed % 2 === 1 && variant !== 'retry'; // counter-case: an odd seed, never on a retry draw
  const r = mulberry32(seed);
  const authored = authoredDraw(pool, previous, r);
  if (authored) return authored;
  const t = tag === 'sop' ? 'sop' : 'rule-scope';
  return {
    id: `prompt-rules-s${seed}${sfx ? `-${sfx}` : ''}`,
    tag: tag ?? t,
    synthetic: true,
    ...(t === 'sop' ? genSop(r, odd) : genScope(r, odd)),
  };
}
