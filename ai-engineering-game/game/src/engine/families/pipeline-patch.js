// pipeline-patch: typed ports wired into a graph (mode wire) and work tokens replayed through it (mode flow).
// The case shape is the comment at the top of oracle/families/pipeline_patch.py; this file is its port.
// The player's build is {links: [[outId, inId], ...], flag}; `solve(c)` judges the links the case itself carries (its proposed wiring).
import { mulberry32 } from '../rng.js';

const same = (a, b) =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => same(x, b[i])) : a === b;

function broadcast(left, right) {
  const shape = [];
  for (let i = 1; i <= Math.max(left.length, right.length); i++) {
    const a = left.at(-i) ?? 1;
    const b = right.at(-i) ?? 1;
    if (a !== b && a !== 1 && b !== 1) return null;
    shape.push(a === 1 ? b : a);
  }
  return shape.reverse();
}

const OPERATIONS = {
  eq: same,
  ne: (a, b) => !same(a, b),
  lt: (a, b) => a < b,
  le: (a, b) => a <= b,
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: (a, b) => a * b,
  div: (a, b) => a / b,
  broadcast,
};

const own = (obj, key) => Object.hasOwn(obj, key);
function sameFlowValue(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => sameFlowValue(item, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => own(b, key) && sameFlowValue(a[key], b[key]));
  }
  if (typeof a === 'boolean' && typeof b === 'number') return Number(a) === b;
  if (typeof b === 'boolean' && typeof a === 'number') return a === Number(b);
  return a === b;
}

const FLOW_OPERATIONS = { ...OPERATIONS, eq: sameFlowValue, ne: (a, b) => !sameFlowValue(a, b) };

// Python truthiness: empty lists and objects are false too.
const truthy = (v) => !(v === null || v === undefined || v === false || v === 0 || v === '' ||
  (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0));

function value(expr, env, operations = OPERATIONS, observe) {
  if (Array.isArray(expr)) return expr.map((item) => value(item, env, operations, observe));
  if (expr && typeof expr === 'object') {
    if (own(expr, 'get')) {
      let result = env;
      const path = [];
      for (const part of expr.get) {
        const key = value(part, env, operations, observe);
        path.push(key);
        if (result && typeof result === 'object' && !Array.isArray(result)) result = own(result, key) ? result[key] : null;
        // Python's bool is an int: `list[True]` is item 1, and the K13 checks index a table with two comparisons.
        else if (Array.isArray(result) && (Number.isInteger(key) || typeof key === 'boolean') && key >= 0 && key < result.length) result = result[Number(key)];
        else {
          result = null;
          break;
        }
      }
      observe?.(path);
      return result;
    }
    if (own(expr, 'op')) return operations[expr.op](...expr.args.map((arg) => value(arg, env, operations, observe)));
    return Object.fromEntries(Object.entries(expr).map(([key, item]) => [key, value(item, env, operations, observe)]));
  }
  return expr;
}

const failed = (rows, env) => rows.filter((row) => !row.when.every((test) => truthy(value(test, env)))).map(({ id }) => id);

function linkError(source, target, ports, incoming) {
  const out = ports.get(source);
  const inp = ports.get(target);
  if (!out || !inp) return 'unknown-port';
  if (out.direction !== 'out' || inp.direction !== 'in') return 'direction';
  if (incoming.get(target) > 1) return 'multiple-sources';
  if (out.type !== inp.type) return 'type';
  if (inp.sources && !inp.sources.includes(source)) return 'source';
  if (inp.shape) {
    const actual = out.shape;
    if (!actual || actual.length !== inp.shape.length || inp.shape.some((b, i) => b !== null && actual[i] !== b)) return 'shape';
  }
  return null;
}

const byPair = ([a, b], [c, d]) => (a < c ? -1 : a > c ? 1 : b < d ? -1 : Number(b > d));
const byToken = (a, b) => a.tick - b.tick || (a.id < b.id ? -1 : Number(a.id > b.id)) || a.seq - b.seq;

function replay(c, nodes, routes) {
  const queue = [];
  let seq = 0;
  const enqueue = (tick, id, input, payload, path = []) => queue.push({ tick, id, input, payload, path, seq: seq++ });
  for (const token of c.fixtures) enqueue(token.tick, token.id, token.input, token.value);

  const state = { ...c.initialState };
  const tables = c.tables ?? {};
  const outputs = [];
  const trace = [];
  const paths = { trace: [], outputs: [], state: new Map(), pending: [] };
  const stopped = [];
  const usage = new Map();
  let currentTick = null;
  for (;;) {
    queue.sort(byToken);
    if (!queue.length || queue[0].tick >= c.stepLimit) break;
    const { tick, id, input, payload, path } = queue.shift();
    if (tick !== currentTick) {
      usage.clear();
      currentTick = tick;
    }
    const node = nodes.get(input);
    const record = { tick, id, input };
    let action;
    if (own(node, 'capacity') && (usage.get(node.id) ?? 0) >= node.capacity) {
      enqueue(tick + 1, id, input, payload, path);
      action = 'wait';
    } else {
      usage.set(node.id, (usage.get(node.id) ?? 0) + 1);
      if (!node.transitions) {
        outputs.push({ ...record, value: payload });
        paths.outputs.push(path);
        action = 'output';
      } else {
        const env = { token: payload, input, tick, state, tables };
        const row = node.transitions.find((r) => (r.input ?? input) === input && (r.when ?? []).every((test) => truthy(value(test, env, FLOW_OPERATIONS))));
        if (!row) action = 'blocked';
        else if (row.hold) {
          enqueue(tick + 1, id, input, payload, path);
          action = 'hold';
        } else {
          const updates = (row.set ?? []).map(([key, expr]) => [value(key, env, FLOW_OPERATIONS), value(expr, env, FLOW_OPERATIONS)]);
          action = 'consume';
          for (const send of row.send ?? []) {
            const sent = own(send, 'value') ? value(send.value, env, FLOW_OPERATIONS) : payload;
            for (const target of routes.get(send.port) ?? []) {
              enqueue(tick + (send.delay ?? 1), id, target, sent, [...path, [send.port, target]]);
              action = 'send';
            }
          }
          for (const [key, v] of updates) {
            state[key] = v;
            paths.state.set(String(key), path);
          }
        }
      }
    }
    trace.push({ ...record, action });
    paths.trace.push(path);
    if (action === 'consume' || action === 'blocked') stopped.push(path);
  }
  queue.sort(byToken);
  const pending = queue.map(({ tick, id, input, payload }) => ({ tick, id, input, value: payload }));
  paths.pending = queue.map(({ path }) => path);
  return { run: { trace, outputs, state, pending }, paths, stopped };
}

function judgeGoals(goals, run, paths, stopped) {
  const failedGoals = [];
  const causes = [];
  for (const goal of goals) {
    for (const test of goal.when) {
      const seen = new Map();
      const observe = ([field, ...rest]) => {
        if (!own(paths, field)) return;
        const rows = paths[field];
        const [key] = rest;
        let sources;
        if (field === 'state') sources = rest.length ? [rows.get(String(key)) ?? []] : rows.values();
        else if (!rest.length && (field !== 'outputs' || rows.length)) sources = rows;
        else if (Number.isInteger(key) && key >= 0 && key < rows.length) sources = [rows[key]];
        else if (field === 'outputs') sources = [...stopped, ...paths.pending];
        else sources = [];
        for (const source of sources) {
          for (const link of source) seen.set(JSON.stringify(link), link);
        }
      };
      if (!truthy(value(test, run, FLOW_OPERATIONS, observe))) {
        failedGoals.push(goal.id);
        for (const link of [...seen.values()].sort(byPair)) causes.push({ goal: goal.id, link });
        break;
      }
    }
  }
  return { failedGoals, causes };
}

export function solve(c) {
  const allPorts = c.nodes.flatMap((node) => node.ports.map((port) => [port.id, node, port]));
  const nodes = new Map(allPorts.map(([id, node]) => [id, node]));
  const ports = new Map(allPorts.map(([id, , port]) => [id, port]));
  const incoming = new Map();
  for (const [, target] of c.links) incoming.set(target, (incoming.get(target) ?? 0) + 1);
  const feeds = {};
  const invalidLinks = [];
  const routes = new Map();
  for (const [source, target] of [...c.links].sort(byPair)) {
    const reason = linkError(source, target, ports, incoming);
    if (reason) invalidLinks.push({ from: source, to: target, reason });
    else {
      feeds[target] = ports.get(source);
      routes.set(source, [...(routes.get(source) ?? []), target]);
    }
  }
  const connected = new Set([...Object.keys(feeds), ...routes.keys()]);
  const missingPorts = [...ports].filter(([id, port]) => port.required && !connected.has(id)).map(([id]) => id).sort();
  const failedChecks = invalidLinks.length || missingPorts.length ? [] : failed(c.checks ?? [], { feeds, ports: Object.fromEntries(ports) });
  const result = { valid: !(invalidLinks.length || missingPorts.length || failedChecks.length), invalidLinks, missingPorts, failedChecks };
  if (c.mode === 'flow' && result.valid) {
    const { run, paths, stopped } = replay(c, nodes, routes);
    const { failedGoals, causes } = judgeGoals(c.goals ?? [], run, paths, stopped);
    Object.assign(result, run, { valid: !failedGoals.length, failedGoals });
    if (failedGoals.length) result.causes = causes;
  }
  return result;
}

const links = ({ links: list = [] } = {}) => [...list].sort(byPair);

const portsIn = (expr, found = new Set()) => {
  if (Array.isArray(expr)) expr.forEach((item) => portsIn(item, found));
  else if (expr && typeof expr === 'object') {
    if (!own(expr, 'get')) Object.values(expr).forEach((item) => portsIn(item, found));
    else if ((expr.get[0] === 'feeds' || expr.get[0] === 'ports') && typeof expr.get[1] === 'string') found.add(expr.get[1]);
  }
  return found;
};

// What a claim "this wiring fails" may point at, as `link:<out>:<in>`, `port:<id>` and (flow, a missed goal) `node:<id>` keys.
// A missed goal can be pinned at a replay cause or at an output bay.
export function culprits(c, wired, outcome) {
  const keys = new Set();
  const port = (id) => keys.add(`port:${id}`);
  for (const { from, to } of outcome.invalidLinks) {
    keys.add(`link:${from}:${to}`);
    port(from);
    port(to);
  }
  outcome.missingPorts.forEach(port);
  for (const row of (c.checks ?? []).filter(({ id }) => outcome.failedChecks.includes(id))) {
    for (const id of portsIn(row.when)) {
      port(id);
      wired.filter(([, to]) => to === id).forEach(([from]) => keys.add(`link:${from}:${id}`));
    }
  }
  if (outcome.failedGoals?.length) {
    for (const { link: [from, to] } of outcome.causes) keys.add(`link:${from}:${to}`);
    for (const node of c.nodes.filter(({ transitions }) => !transitions)) {
      keys.add(`node:${node.id}`);
      node.ports.forEach(({ id }) => port(id));
    }
  }
  return keys;
}

// The case carries a proposed wiring and the player judges it. Without a flag the player says it holds: right when the solver
// agrees. With a flag (`build.flag`, a culprit key) the player says it fails there: right when the solver agrees and names that spot.
// The wiring the player left on the bench is what the solver judges, so a rewire that fixes the fault also wins.
export function check(c, build = {}) {
  const wired = links(build);
  const outcome = solve({ ...c, links: wired });
  const named = culprits(c, wired, outcome);
  const flag = build.flag ?? null;
  const ok = flag ? !outcome.valid && named.has(flag) : outcome.valid;
  const left = [
    ...outcome.invalidLinks.map(({ from, to }) => `${from}>${to}`),
    ...outcome.missingPorts, ...outcome.failedChecks, ...(outcome.failedGoals ?? []),
  ];
  return { ok, answer: { links: links(c) }, left, outcome, flag, named: [...named] };
}

// What the bench opens with. A case whose own wiring is valid carries its answer, so the bench opens without every link the answer
// needs (one whose removal alone breaks the wiring). The leftovers are dropped one by one if they still win, so it never opens on a win.
export function opening(c) {
  const holds = (list) => solve({ ...c, links: list }).valid;
  if (!holds(c.links)) return c.links.map((link) => [...link]);
  const kept = c.links.filter((link) => holds(c.links.filter((x) => x !== link)));
  while (kept.length && holds(kept)) kept.pop();
  return kept.map((link) => [...link]);
}

// The probe: everything the replay or the static checks say about the wiring as it stands.
export const consequence = (c, build) => solve({ ...c, links: links(build) });

// Nothing wired yet: the probe has nothing to read and costs no lamp.
export const refusal = (c, build) => (links(build).length ? null : 'empty');

export const rulesOf = (c) => c.rules ?? [c.rule];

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

// The game supplies this step's authored cases for retry and review draws. The seed only reorders the reference links.
export function generate(seed, tag, variant, pool, previous) {
  const random = mulberry32(seed);
  const ofTag = pool.filter((x) => x.tag === tag && x.id !== previous?.id);
  const choices = ofTag.length ? ofTag : pool.filter((x) => x.id !== previous?.id);
  const c = (choices.length ? choices : pool)[Math.floor(random() * (choices.length || pool.length))];
  const shuffled = [...c.links];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return { ...c, links: shuffled };
}
