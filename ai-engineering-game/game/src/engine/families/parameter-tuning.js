import { mulberry32 } from '../rng.js';

// Case shape: oracle/families/parameter_tuning.py. The player's `build.settings` replaces the case's authored `settings`.
const REJECTED = { accepted: false, measures: {}, budgetUsed: null };
const inBand = (value, [lower, upper]) => (lower === null || value >= lower) && (upper === null || value <= upper);
const complete = ({ settings, controls }) =>
  Object.keys(settings).length === controls.length && controls.every(({ id, ticks }) => ticks.includes(settings[id]));
const tickVector = ({ settings, controls }) => controls.map(({ id }) => settings[id]);
const responseOf = (fixture, vector) =>
  fixture.responses.find(({ settings }) => settings.every((tick, i) => tick === vector[i])).measures;

export function solve(c) {
  if (!complete(c)) return REJECTED;
  const vector = tickVector(c);
  const budgetUsed = c.budget ? Object.entries(c.budget.costs).reduce((sum, [id, cost]) => sum + c.settings[id] * cost, 0) : null;
  let accepted = c.budget ? budgetUsed <= c.budget.cap : true;
  const measures = {};
  for (const fixture of c.fixtures) {
    const result = responseOf(fixture, vector);
    measures[fixture.id] = result;
    for (const [name, band] of Object.entries(fixture.bands)) if (!inBand(result[name], band)) accepted = false;
  }
  return { accepted, measures, budgetUsed };
}

const readings = (fixture, result) => Object.entries(fixture.bands).map(([measure, band]) => ({
  fixture: fixture.id, measure, value: result[measure], band, ok: inBand(result[measure], band),
}));

export function check(c, build = {}) {
  const run = { ...c, settings: build.settings ?? {} };
  const answer = solve(run);
  const left = !answer.accepted && complete(run)
    ? [
      ...(c.budget && answer.budgetUsed > c.budget.cap
        ? [{ kind: 'budget', used: answer.budgetUsed, cap: c.budget.cap, unit: c.budget.unit }] : []),
      ...c.fixtures.flatMap((fixture) => readings(fixture, answer.measures[fixture.id])
        .filter(({ ok }) => !ok).map((reading) => ({ kind: 'band', ...reading }))),
    ]
    : [];
  return { ok: answer.accepted, answer, left };
}

// The probe is a dry run on the first fixture only: later fixtures (a replay batch) are met at Send.
export function consequence(c, build = {}) {
  const run = { ...c, settings: build.settings ?? {} };
  if (!complete(run)) return null;
  const [fixture] = c.fixtures;
  const result = responseOf(fixture, tickVector(run));
  return {
    fixture: fixture.id,
    readings: readings(fixture, result),
    budget: c.budget ? { used: solve(run).budgetUsed, cap: c.budget.cap, unit: c.budget.unit } : null,
  };
}

export const refusal = (c, build = {}) => (complete({ ...c, settings: build.settings ?? {} }) ? null : 'set-all');

// Fixture cases carry one `ruleId`; chapter data carries a `rules` list like every other family.
export const rulesOf = (c) => c.rules ?? [c.ruleId];

export function ruling(c, result, chapterRules) {
  const rules = rulesOf(c);
  const items = rules.map((id) => ({ id, ...chapterRules[id] }));
  return {
    rules,
    text: items.map(({ statement }) => statement).join(' '),
    lines: items.flatMap(({ ranges }) => ranges),
    items,
    left: result.left,
    measures: result.answer.measures,
    budgetUsed: result.answer.budgetUsed,
    statement: items[0].statement,
    misconception: items[0].misconception,
  };
}

// The game supplies this step's authored cases; a retry or review draws another one.
export function generate(seed, tag, variant, pool, previous) {
  const same = pool.filter((c) => c.tag === tag);
  const from = (same.length ? same : pool).filter(({ id }) => id !== previous?.id);
  const choices = from.length ? from : pool;
  return choices[Math.floor(mulberry32(seed)() * choices.length)];
}
