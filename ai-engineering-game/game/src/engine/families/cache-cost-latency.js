// cache-cost, mode "latency": add up the waits of serial voice stages (kind serial), mean time in a queue (queue) and the wait of a
// hand-off route (handoff). Pure, no DOM. `solve` ports oracle/families/cache_cost_latency.py; all times are whole milliseconds.
// Build (what the bench sends): serial {backendMs, heardMs, longest}; queue {totalMs: {id: n}, queueMs: {id: n}}; handoff {waitMs: {id: n}, slowest}.
// An unset slot is simply absent, so it counts as wrong.
export const isLatency = (c) => c?.mode === 'latency';

const unique = (rows) => {
  if (new Set(rows.map(({ id }) => id)).size !== rows.length) throw new Error('IDs must be unique');
};
const first = (rows, score) => rows.reduce((best, row) => (score(row) > score(best) ? row : best)); // first maximum, like Python max

const ROUTES = {
  direct: (lf, lb, tool) => 2 * lf + tool,
  delegated: (lf, lb, tool) => 2 * lf + 2 * lb + tool,
  context: (lf, lb, tool) => lf + tool,
  prefetched: (lf) => lf,
};

function queueTotal({ serviceMs, utilizationPct }) {
  if (!Number.isInteger(serviceMs) || !Number.isInteger(utilizationPct) || utilizationPct < 0 || utilizationPct >= 100) {
    throw new Error('Service must be whole milliseconds and utilization from 0 to 99 percent');
  }
  if ((serviceMs * 100) % (100 - utilizationPct)) throw new Error('Result is not a whole number of milliseconds');
  return (serviceMs * 100) / (100 - utilizationPct);
}

function handoffWait(c, { route, toolMs = 0 }) {
  if (!Object.hasOwn(ROUTES, route)) throw new Error(`unknown route ${route}`);
  return ROUTES[route](c.lfMs, c.lbMs, toolMs);
}

export function solve(c) {
  if (c.kind === 'serial') {
    unique(c.stages);
    if (c.stages.some((s) => !['backend', 'edge'].includes(s.where) || !Number.isInteger(s.ms))) throw new Error('Each stage needs whole milliseconds and where backend or edge');
    const sum = (rows) => rows.reduce((n, s) => n + s.ms, 0);
    return { backendMs: sum(c.stages.filter((s) => s.where === 'backend')), heardMs: sum(c.stages), longest: first(c.stages, (s) => s.ms).id };
  }
  unique(c.items);
  if (c.kind === 'queue') {
    const totalMs = {};
    const queueMs = {};
    for (const { id, facts } of c.items) {
      totalMs[id] = queueTotal(facts);
      queueMs[id] = totalMs[id] - facts.serviceMs;
    }
    return { totalMs, queueMs };
  }
  if (c.kind === 'handoff') {
    const waitMs = Object.fromEntries(c.items.map(({ id, facts }) => [id, handoffWait(c, facts)]));
    return { waitMs, slowest: first(c.items, ({ id }) => waitMs[id]).id };
  }
  throw new Error(`unknown latency kind ${c.kind}`);
}

// The numbers a row could plausibly come to; the correct one is among them. The bench offers these as answers (never labelled), sorted ascending.
// Every other value is a misreading of the rule: a wrong stage subset, the service time alone, a hand-off route the item did not take.
export function choices(c, field, id) {
  const key = solve(c);
  let pool = [];
  if (c.kind === 'serial') {
    const edge = c.stages.filter((s) => s.where === 'edge').reduce((n, s) => n + s.ms, 0);
    const longest = c.stages.find((s) => s.id === key.longest).ms;
    pool = [key.backendMs, key.heardMs, edge, key.heardMs - longest];
  } else if (c.kind === 'queue') {
    const { serviceMs: s, utilizationPct: u } = c.items.find((i) => i.id === id).facts;
    const whole = (n) => (Number.isInteger(n) ? [n] : []);
    pool = field === 'totalMs'
      ? [key.totalMs[id], s, ...whole((s * (100 + u)) / 100), ...whole(u ? (s * 100) / u : 0)]
      : [key.queueMs[id], key.totalMs[id], s, ...whole((s * u) / 100)];
  } else {
    const { toolMs = 0 } = c.items.find((i) => i.id === id).facts;
    pool = Object.values(ROUTES).map((f) => f(c.lfMs, c.lbMs, toolMs));
  }
  return [...new Set(pool)].sort((a, b) => a - b);
}

// Rows the player answers: [{field, id (row id or null), kind: 'number'|'pick'}]
export function rows(c) {
  if (c.kind === 'serial') return [{ field: 'backendMs', id: null, kind: 'number' }, { field: 'heardMs', id: null, kind: 'number' }, { field: 'longest', id: null, kind: 'pick' }];
  const field = c.kind === 'queue' ? ['totalMs', 'queueMs'] : ['waitMs'];
  const out = c.items.flatMap(({ id }) => field.map((f) => ({ field: f, id, kind: 'number' })));
  return c.kind === 'handoff' ? [...out, { field: 'slowest', id: null, kind: 'pick' }] : out;
}

const got = (build, { field, id }) => (id === null ? build[field] : build[field]?.[id]);
const want = (answer, { field, id }) => (id === null ? answer[field] : answer[field][id]);

export function check(c, build = {}) {
  const answer = solve(c);
  const all = rows(c); // one list: `wrong` holds these same objects, so the per-row field is right
  const wrong = all.filter((r) => got(build, r) !== want(answer, r));
  return { ok: !wrong.length, answer, wrong, fields: { rows: Object.fromEntries(all.map((r) => [`${r.field}:${r.id ?? ''}`, !wrong.includes(r)])) } };
}
