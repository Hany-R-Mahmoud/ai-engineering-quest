// pet-shop: K39 (route a question by its kind) and K40 (keep the summary current from add, remove and change events).
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/pet_shop.py.
// Build, query cases (S065 route): {route: 'record_index'|'summary'|'raw_records', answer}; answer = colour, {black, white} or a count.
// Build, events cases (tally beads): {totals: {black, white}, summaryUpdates}; summaryUpdates = events applied to the ledger one by one (0 = recounted).
import { mulberry32, pickInt } from '../rng.js';
import { authoredDraw, authoredRules } from '../authored.js';

const wallRows = (c, ctx) => ('cages' in c ? c.cages : ctx.load(c.cagesFile).cages);

function cagesOf(c, ctx) {
  return new Map(wallRows(c, ctx).map((r) => [r.cage, r.cat]));
}

function totalsOf(cages) {
  const t = { black: 0, white: 0 };
  for (const cat of cages.values()) t[cat] = (t[cat] ?? 0) + 1;
  return t;
}

// K39: a question on a new dimension goes back to the raw records; two question shapes are known.
function raw(question, cages) {
  const q = question.toLowerCase();
  const color = /\b(white|black)\b/.exec(q);
  const m = /\bcages (\d+)\s*-\s*(\d+)/.exec(q);
  let pick;
  if (m) pick = (n) => Number(m[1]) <= n && n <= Number(m[2]);
  else if (q.includes('odd-numbered')) pick = (n) => n % 2 === 1;
  else if (q.includes('even-numbered')) pick = (n) => n % 2 === 0;
  else throw new Error(`unknown question: ${question}`);
  let count = 0;
  for (const [n, cat] of cages) if (pick(n) && (!color || cat === color[1])) count += 1;
  return count;
}

export function solve(c, ctx) {
  const cages = cagesOf(c, ctx);
  if ('events' in c) {
    for (const e of c.events) {
      // K40: each add, remove or change updates the summary once
      if (e.op === 'remove') cages.delete(e.cage);
      else cages.set(e.cage, e.cat);
    }
    return { totals: totalsOf(cages), summaryUpdates: c.events.length };
  }
  const q = c.query;
  if (q.type === 'single') {
    if (!cages.has(q.cage)) throw new Error(`no cage ${q.cage}`);
    return { route: 'record_index', answer: cages.get(q.cage) };
  }
  if (q.type === 'count') return { route: 'summary', answer: totalsOf(cages) };
  return { route: 'raw_records', answer: raw(q.question, cages) };
}

export const ROUTES = ['record_index', 'summary', 'raw_records'];

// 'single' | 'count' | 'new_dimension' | 'events'
export const kind = (c) => ('events' in c ? 'events' : c.query.type);

// The wall as the case holds it, with `cages` inline (the UI resolves a `cagesFile` case once and keeps it).
export const resolve = (c, ctx) => ('cages' in c ? c : { ...c, cages: wallRows(c, ctx) });

// The question card text (the data only carries text for a new-dimension question).
export function questionText(c) {
  if (kind(c) === 'single') return `What colour is the cat in cage ${c.query.cage}?`;
  if (kind(c) === 'count') return 'How many cats of each colour are there?';
  return kind(c) === 'events' ? c.ask : c.query.question;
}

const SAME = (a, b) =>
  a && b && typeof a === 'object' && typeof b === 'object'
    ? Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => k in b && SAME(a[k], b[k]))
    : a === b;

// ok when the build equals solve(c); `fields` says which parts are right (an unset part is wrong).
export function check(c, build = {}, ctx) {
  const answer = solve(c, ctx);
  const names = kind(c) === 'events' ? ['totals', 'summaryUpdates'] : ['route', 'answer'];
  const fields = Object.fromEntries(names.map((f) => [f, SAME(build[f], answer[f])]));
  return { ok: names.every((f) => fields[f]), answer, fields };
}

// The runner's clock for the route as sent (the one probe): cards or cages read, and whether the source can answer this question at all.
// index box: one card per cage, found by cage number, so it answers a single cage in one read; ledger: totals only, one read;
// wall: any question, but the runner walks every cage. Events: one ledger touch per update, or the whole wall again when recounted.
// Never the verdict and never the value. null when no route (or no ledger updates) is placed. `ctx` is only needed for a case with `cagesFile`.
export function consequence(c, build = {}, ctx) {
  const k = kind(c);
  if (k === 'events') {
    if (!Number.isInteger(build.summaryUpdates) || build.summaryUpdates < 0) return null;
    const left = Object.values(solve(c, ctx).totals).reduce((a, b) => a + b, 0); // cages on the wall after the events
    return { kind: 'events', touches: build.summaryUpdates || left };
  }
  if (!ROUTES.includes(build.route)) return null;
  if (build.route === 'raw_records') return { kind: 'query', route: build.route, reads: wallRows(c, ctx).length, answered: true };
  return { kind: 'query', route: build.route, reads: 1, answered: build.route === { single: 'record_index', count: 'summary' }[k] };
}

// Harness tags: K39 = the source the question was routed to (follow when it is the key's), K40 = the ledger kept by events
// (follow when every event updated it once, violate when recounted or left behind). Nothing placed gives [].
export function actionTags(c, build = {}, ctx) {
  const tags = [];
  if (kind(c) === 'events') {
    if (Number.isInteger(build.summaryUpdates)) tags.push(build.summaryUpdates === c.events.length ? 'K40:follow' : 'K40:violate');
  } else if (ROUTES.includes(build.route)) {
    const id = authoredRules(c) ? c.rules[0] : 'K39';
    tags.push(`${id}:${build.route === solve(c, ctx).route ? 'follow' : 'violate'}`);
  }
  return tags;
}

// `rules` maps K id -> {statement, ranges: [[from, to]...]}. K39 explains the route cases, K40 the event cases.
export function ruling(c, answer, rules) {
  const ids = c.rules?.length ? c.rules : [kind(c) === 'events' ? 'K40' : 'K39'];
  const items = ids.map((id) => ({ id, ...rules[id] }));
  return {
    rules: ids,
    text: items.map((r) => r.statement).join(' '),
    lines: items.flatMap((r) => r.ranges),
    example: Boolean(c.synthetic || c.Note),
    items,
  };
}

const WALL = 100;
const WHITE = 10; // the book's 90/10 split
const COLORS = ['black', 'white'];
const ASK_QUERY = 'Which source answers this fastest, and what is the answer?';
const ASK_EVENTS = 'Code keeps the totals up to date on each event. What do they read after these events?';
const other = (cat) => (cat === 'white' ? 'black' : 'white');

// Fisher-Yates on 1..n
function shuffled(r, n) {
  const a = Array.from({ length: n }, (_, i) => i + 1);
  for (let i = n - 1; i > 0; i--) {
    const j = pickInt(r, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Questions keep the two shapes the solver parses: `cages A-B` or odd/even-numbered, with an optional colour.
function newDimension(r) {
  const color = pickInt(r, 2) ? ` ${COLORS[pickInt(r, 2)]}` : '';
  if (pickInt(r, 2)) return `How many${color} cats live in ${pickInt(r, 2) ? 'odd' : 'even'}-numbered cages?`;
  const a = 1 + pickInt(r, 90);
  return `How many${color} cats are in cages ${a}-${a + 1 + pickInt(r, 100 - a)}?`;
}

function randomEvents(r, cages) {
  const live = new Map(cages);
  const events = [];
  let next = WALL + 1;
  for (let i = 1 + pickInt(r, 3); i > 0; i--) {
    const op = ['change', 'add', 'remove'][pickInt(r, 3)];
    const ids = [...live.keys()];
    if (op === 'add') {
      const e = { op, cage: next++, cat: COLORS[pickInt(r, 2)] };
      live.set(e.cage, e.cat);
      events.push(e);
      continue;
    }
    const cage = ids[pickInt(r, ids.length)];
    if (op === 'remove') {
      live.delete(cage);
      events.push({ op, cage });
    } else {
      live.set(cage, other(live.get(cage)));
      events.push({ op, cage, cat: live.get(cage) });
    }
  }
  return events;
}

// Two events that leave the totals as they were: still two updates.
function cancelling(r, cages) {
  const cage = 1 + pickInt(r, WALL);
  const cat = cages.get(cage);
  const v = pickInt(r, 3);
  if (v === 0) {
    const added = COLORS[pickInt(r, 2)];
    return [{ op: 'add', cage: WALL + 1, cat: added }, { op: 'remove', cage: WALL + 1 }];
  }
  if (v === 1) return [{ op: 'change', cage, cat: other(cat) }, { op: 'change', cage, cat }];
  return [{ op: 'remove', cage }, { op: 'add', cage, cat }];
}

// Same seed, same case. Varies what the family's `replay` names: which cages hold the ten white cats (100 cages kept), the query and the events.
// Odd seed = counter-case: a totals question (the summary answers it, the wall is the tempting source) or events that cancel out
// (the totals do not move but every event is still one update). Even seed = a plain draw of any shape.
export function generate(seed, tag, variant, pool = [], previous) {
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const odd = seed % 2 === 1 && variant !== 'retry'; // counter-case: an odd seed, never on a retry draw
  const r = mulberry32(seed);
  const authored = authoredDraw(pool, previous, r);
  if (authored) return authored;
  const white = new Set(shuffled(r, WALL).slice(0, WHITE));
  const rows = Array.from({ length: WALL }, (_, i) => ({ cage: i + 1, cat: white.has(i + 1) ? 'white' : 'black' }));
  const cages = new Map(rows.map((x) => [x.cage, x.cat]));
  const k = odd ? ['count', 'cancel'][pickInt(r, 2)] : ['single', 'count', 'new_dimension', 'events'][pickInt(r, 4)];
  const base = { id: `pet-shop-s${seed}${sfx ? `-${sfx}` : ''}`, tag: tag ?? 'pet-shop', synthetic: true, cages: rows };
  if (k === 'single') return { ...base, rules: ['K39'], ask: ASK_QUERY, query: { type: 'single', cage: 1 + pickInt(r, WALL) } };
  if (k === 'count') return { ...base, rules: ['K39'], ask: ASK_QUERY, query: { type: 'count' } };
  if (k === 'new_dimension') return { ...base, rules: ['K39'], ask: ASK_QUERY, query: { type: 'new_dimension', question: newDimension(r) } };
  const events = k === 'cancel' ? cancelling(r, cages) : randomEvents(r, cages);
  return { ...base, rules: ['K40'], ask: ASK_EVENTS, events };
}
