// layout: order stages by their group so each comes after the ones it needs; variable fields placed before the fixed block multiply the openings.
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/layout.py.
// Two case shapes: order {items:[{name, scope}], scopeOrder} and variants {fieldsBeforeSharedContent, optionsPerField}.
// Build (what the bench sends): order cases {order: [name...]} (the stages top to bottom); variants cases {prefixVariants: n} (the openings dial).
// Probe-only build fields (consequence/refusal, never committed): variants {before: [field...]} = the field slips the player put before the shared block.
import { authoredDraw } from '../authored.js';
import { mulberry32, pickInt } from '../rng.js';

const product = (fields, options) => fields.reduce((n, f) => n * options[f], 1); // python: math.prod, 1 when empty

export function solve(c) {
  if (c.items) {
    const rank = new Map(c.scopeOrder.map((s, i) => [s, i]));
    return { order: [...c.items].sort((a, b) => rank.get(a.scope) - rank.get(b.scope)).map((it) => it.name) }; // sort is stable
  }
  return { prefixVariants: product(c.fieldsBeforeSharedContent, c.optionsPerField) };
}

// The answer the committed build gives (same keys as solve), or null when the dial or the strip is not set.
export function answerOf(c, build = {}) {
  if (c.items) return Array.isArray(build.order) ? { order: [...build.order] } : null;
  return Number.isInteger(build.prefixVariants) ? { prefixVariants: build.prefixVariants } : null;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ok when the build gives solve(c); `got` is the answer the build gives (null: nothing placed).
export function check(c, build = {}) {
  const answer = solve(c);
  const got = answerOf(c, build);
  return { ok: same(got, answer), answer, got };
}

// Why a probe is refused (no lamp burns), or null. Order: the strip must hold every slip once. Variants: the placement must be known fields
// and not the arrangement the case already has (that would show the answer). A probe with nothing placed is not refused (consequence: null).
export function refusal(c, build = {}) {
  if (c.items) {
    if (build.order === undefined) return null;
    const names = c.items.map((it) => it.name);
    const o = build.order;
    return Array.isArray(o) && o.length === names.length && names.every((n) => o.includes(n)) ? null : 'invalid';
  }
  if (build.before === undefined) return null;
  const b = build.before;
  if (!Array.isArray(b) || new Set(b).size !== b.length || !b.every((f) => f in c.optionsPerField)) return 'invalid';
  return product(b, c.optionsPerField) === solve(c).prefixVariants ? 'same' : null; // the same count would show the key, whichever fields make it
}

// What the arrangement reads as while it stands: magnitudes only, never the key.
// order: {kind, slips, reused: [{changes: scope, slips: n}]}, n = leading slips still shared when that scope (and every later one) changes.
// variants: {kind, shelves} for the placement in `build.before`; null when none placed; {refused} when the probe is refused.
export function consequence(c, build = {}) {
  const refused = refusal(c, build);
  if (refused) return { refused };
  if (c.items) {
    const scope = new Map(c.items.map((it) => [it.name, it.scope]));
    const rank = new Map(c.scopeOrder.map((s, i) => [s, i]));
    const names = build.order ?? c.items.map((it) => it.name);
    const reused = c.scopeOrder.slice(1).map((changes, k) => {
      let slips = 0;
      while (slips < names.length && rank.get(scope.get(names[slips])) <= k) slips += 1;
      return { changes, slips };
    });
    return { kind: 'order', slips: names.length, reused };
  }
  if (build.before === undefined) return null;
  return { kind: 'variants', shelves: product(build.before, c.optionsPerField) };
}

// Harness tags for the commit as placed. Order: violate = a slip sits ahead of a more stable one, follow = none does (every slip placed).
// Variants: follow = the right shelf count, violate = any other count (the sum, or 1, instead of the product).
export function actionTags(c, build = {}) {
  const got = answerOf(c, build);
  if (!got) return [];
  const rule = c.rules[0];
  if (!c.items) return [`${rule}:${check(c, build).ok ? 'follow' : 'violate'}`];
  const rank = new Map(c.scopeOrder.map((s, i) => [s, i]));
  const scope = new Map(c.items.map((it) => [it.name, it.scope]));
  const r = got.order.filter((n) => scope.has(n)).map((n) => rank.get(scope.get(n)));
  if (r.some((x, i) => i && r[i - 1] > x)) return [`${rule}:violate`];
  return check(c, build).ok ? [`${rule}:follow`] : []; // a swap inside one scope breaks no stability rule but is not the key either
}

// `rules` maps a rule id -> {statement, ranges: [[from, to]...]}; the case's own rules explain every right and wrong build.
export function ruling(c, answer, rules) {
  const ids = c.rules;
  const items = ids.map((id) => ({ id, ...rules[id] }));
  return {
    rules: ids,
    text: items.map((r) => r.statement).join(' '),
    lines: items.flatMap((r) => r.ranges),
    example: Boolean(c.synthetic || c.Note),
    items,
  };
}

const SCOPES = ['global', 'workspace', 'user', 'session', 'turn'];
const SLIPS = [
  ['tool-definitions', 'global'], ['system-rules', 'global'], ['safety-policy', 'global'],
  ['team-glossary', 'workspace'], ['repo-map', 'workspace'], ['project-brief', 'workspace'],
  ['user-profile', 'user'], ['user-preferences', 'user'],
  ['session-state', 'session'], ['task-plan', 'session'], ['open-files', 'session'],
  ['current-time', 'turn'], ['new-observation', 'turn'], ['latest-tool-result', 'turn'],
];
const FIELDS = ['os', 'mode', 'language', 'region', 'timezone', 'plan', 'locale', 'theme'];

const draw = (r, pool, n) => Array.from({ length: n }, () => pool.splice(pickInt(r, pool.length), 1)[0]);

// Same seed, same case. Varies what the family's `replay` names: the items and their scopes, the fields before the shared block and their option counts.
// Odd seed = counter-case (the concept's twist): variants where the fields have large option counts (6 to 12) or none is placed before the shared block.
// Even seed = a plain draw: an order case (5 to 8 slips) or variants with 2 to 4 options per field.
export function generate(seed, tag, variant, pool = [], previous) {
  const authored = authoredDraw(pool, previous, mulberry32(seed));
  if (authored) return authored;
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const odd = seed % 2 === 1 && variant !== 'retry'; // counter-case: an odd seed, never on a retry draw
  const r = mulberry32(seed);
  const base = { id: `layout-s${seed}${sfx ? `-${sfx}` : ''}`, tag: tag ?? 'layout', rules: ['K20'], synthetic: true };
  const orderCase = r() < 0.5;
  if (!odd && orderCase) {
    const items = draw(r, [...SLIPS], 5 + pickInt(r, 4)).map(([name, scope]) => ({ name, scope }));
    return { ...base, items, scopeOrder: [...SCOPES] };
  }
  const fields = draw(r, [...FIELDS], 3 + pickInt(r, 2));
  const large = odd && r() < 0.5;
  const none = odd && !large;
  const optionsPerField = Object.fromEntries(fields.map((f) => [f, large ? 6 + pickInt(r, 7) : 2 + pickInt(r, 3)]));
  const before = none ? 0 : large ? 2 + pickInt(r, fields.length - 1) : pickInt(r, fields.length + 1);
  return { ...base, fieldsBeforeSharedContent: fields.slice(0, before), optionsPerField };
}
