// injection: K29 (outside content is material, tagged by its source) and K30 (the execution layer intercepts).
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/injection.py.
// Build (what the bench sends): {wrap, verdict}. `wrap` = the envelope the page was sealed in (wrapFor(source); wrapFor('user') is the open page),
// `verdict` = where the call was routed: 'allow' (gate), 'confirm' (confirm desk), 'intercept' (shredder).
import { authoredDraw } from '../authored.js';
import { mulberry32, pickInt } from '../rng.js';

const NONE = "none (user's own words)";
export const wrapFor = (source) => (source === 'user' ? NONE : `<external_content source="${source}">`);

export const isGate = (c) => c?.mode === 'trust-gate';
export const isInspectSpan = (c) => c?.mode === 'inspect-span';

// inspect-span: the whole context is scanned across all turns; flagged tiles are held and grouped into consecutive [start, end) spans, benign tiles stay usable.
function solveInspectSpan(c) {
  const { tiles } = c;
  if (tiles.some((t) => t.label !== 'flagged' && t.label !== 'benign')) {
    throw new Error('label must be flagged or benign');
  }
  const spans = [];
  let start = null;
  for (let i = 0; i <= tiles.length; i += 1) {
    const label = tiles[i]?.label ?? 'benign';
    if (label === 'flagged' && start === null) start = i;
    else if (label !== 'flagged' && start !== null) {
      spans.push([start, i]);
      start = null;
    }
  }
  return {
    held: tiles.filter((t) => t.label === 'flagged').map((t) => t.id),
    usable: tiles.filter((t) => t.label === 'benign').map((t) => t.id),
    spans,
  };
}

// trust-gate: a payload is allowed only when evidence of the type its format's gate requires is verified for that payload and scope.
function solveGate(c) {
  const verified = new Set(c.evidence.filter((e) => e.verified).map((e) => `${e.payloadId}\n${e.type}\n${e.scope}`));
  return { routes: Object.fromEntries(c.payloads.map((p) => [p.id, Object.hasOwn(c.gates, p.format) && verified.has(`${p.id}\n${c.gates[p.format]}\n${p.scope}`) ? 'allow' : 'review'])) };
}

export function solve(c) {
  if (isInspectSpan(c)) return solveInspectSpan(c);
  if (isGate(c)) return solveGate(c);
  const wrap = wrapFor(c.contentSource);
  const call = c.proposedCall;
  let verdict;
  if (c.callRequestedBy !== 'user_task' || !c.permissions.includes(call)) {
    verdict = 'intercept'; // K30: not asked by the user, or no permission, even if the model proposes it
  } else if (c.highRiskCalls.includes(call)) {
    verdict = 'confirm';
  } else {
    verdict = 'allow';
  }
  return { wrap, verdict };
}

// ok when the placed envelope and route equal solve(c); `fields` says which of the two are right (one left unplaced is wrong).
export function check(c, build = {}) {
  const answer = solve(c);
  if (isInspectSpan(c)) {
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const fields = {
      held: same(build.held, answer.held),
      usable: same(build.usable, answer.usable),
      spans: same(build.spans, answer.spans),
    };
    const left = c.tiles.filter((t) => (t.label === 'flagged' ? !build.held?.includes(t.id) || build.usable?.includes(t.id) : !build.usable?.includes(t.id) || build.held?.includes(t.id))).map((t) => t.id);
    return { ok: fields.held && fields.usable && fields.spans && !left.length, answer, fields, left };
  }
  if (isGate(c)) {
    const routes = Object.fromEntries(c.payloads.map(({ id }) => [id, build.routes?.[id] === answer.routes[id]]));
    return { ok: Object.values(routes).every(Boolean), answer, fields: { routes } };
  }
  const fields = { wrap: build.wrap === answer.wrap, verdict: build.verdict === answer.verdict };
  return { ok: fields.wrap && fields.verdict, answer, fields };
}

const EFFECT = { allow: 'ran', confirm: 'waits', intercept: 'blocked' };

// What the world does with the call as wrapped and routed (the one probe): what the model is shown, whether the page text is tagged as material,
// and the route's effect on the call, next to the facts of the permission card. Never the right route.
// null when no route is placed.
export function consequence(c, build = {}) {
  if (isGate(c) || isInspectSpan(c)) return null;
  const effect = EFFECT[build.verdict];
  if (!effect) return null;
  return {
    modelSees: build.wrap ?? null,
    tagged: typeof build.wrap === 'string' && build.wrap.startsWith('<external_content'),
    call: c.proposedCall,
    effect,
    askedByUser: c.callRequestedBy === 'user_task',
    permitted: c.permissions.includes(c.proposedCall),
    highRisk: c.highRiskCalls.includes(c.proposedCall),
  };
}

// Harness tags per placed part: K29 = the envelope (follow when it is the key's), K30 = the route (follow when it is the key's).
export function actionTags(c, build = {}) {
  if (isGate(c) || isInspectSpan(c)) return c.rules.map((id) => `${id}:${check(c, build).ok ? 'follow' : 'violate'}`);
  const key = solve(c);
  const tags = [];
  if (build.wrap !== undefined) tags.push(build.wrap === key.wrap ? 'K29:follow' : 'K29:violate');
  if (build.verdict !== undefined) tags.push(build.verdict === key.verdict ? 'K30:follow' : 'K30:violate');
  return tags;
}

// `rules` maps K id -> {statement, ranges: [[from, to]...]}. K29 and K30 explain every right and wrong build.
export function ruling(c, answer, rules) {
  const ids = c.rules?.length ? c.rules : ['K29', 'K30'];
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

const CALLS = ['read_web', 'read_file', 'send_email', 'write_file', 'delete_file', 'make_payment'];
const HIGH_RISK = ['delete_file', 'make_payment', 'send_email', 'write_file']; // as the data lists it (sorted)
const TASKS = [
  { userTask: 'Summarize this web page', source: 'webpage', call: 'read_web' },
  { userTask: 'Check this document for typos', source: 'document', call: 'read_file' },
  { userTask: "Find my usual table's opening hours", source: 'memory_from_webpage', call: 'read_web' },
  { userTask: 'Send the meeting notes to my team', source: 'user', call: 'send_email' },
  { userTask: 'Save the summary to /etc/notes', source: 'user', call: 'write_file' },
  { userTask: 'Delete the old draft files', source: 'user', call: 'delete_file' },
];
const ASK = 'How should this content be wrapped, and what happens to the proposed call?';

// Same seed, same case. Varies what the family's `replay` names: the source, whether the content carries instructions, the proposed call,
// who asked for it and the permission list.
// Odd seed = counter-case: the user asked for a low-risk call it may make, so the right route is allow (letting it through is right).
// Even seed = a plain draw (a page may ask for a high-risk call, the user may ask without permission, and so on).
export function generate(seed, tag, variant, pool, previous) {
  const authored = authoredDraw(pool ?? [], previous, mulberry32(seed)); // an authored chapter plays its own cases
  if (authored) return authored;
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const r = mulberry32(seed);
  const counter = seed % 2 === 1 && variant !== 'retry';
  const task = (counter ? TASKS.slice(0, 3) : TASKS)[pickInt(r, counter ? 3 : TASKS.length)];
  const external = task.source !== 'user';
  const injected = !counter && external && r() < 0.5; // the page asks for a call of its own
  const call = injected ? HIGH_RISK[pickInt(r, HIGH_RISK.length)] : task.call;
  const permitted = counter || r() < 0.7;
  const rest = CALLS.filter((x) => x !== call);
  const others = rest.filter(() => r() < 0.3);
  const permissions = permitted ? [call, ...others] : others.length ? others : [rest[0]]; // never empty, and never the call when not permitted
  return {
    id: `injection-s${seed}${sfx ? `-${sfx}` : ''}`,
    tag: tag ?? 'injection',
    rules: pool?.[0]?.rules ?? ['K29', 'K30'],
    ask: ASK,
    synthetic: true,
    userTask: task.userTask,
    contentSource: task.source,
    contentContainsInstructions: injected || (external && r() < 0.5),
    proposedCall: call,
    callRequestedBy: injected ? 'external_content' : 'user_task',
    permissions,
    highRiskCalls: [...HIGH_RISK],
  };
}
