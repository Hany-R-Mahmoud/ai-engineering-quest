import { mulberry32 } from '../rng.js';

// Case shape: oracle/families/spatial_fit.py. The player's `build.placements` replaces the case's authored `placements`.
const REJECTED = { accepted: false, measures: {} };
const inBand = (value, [lower, upper]) => (lower === null || value >= lower) && (upper === null || value <= upper);
const key = (piece, name) => `${piece}\n${name}`;
const dist = (a, b) => Math.sqrt(a.reduce((sum, value, i) => sum + (value - b[i]) ** 2, 0));

function rank(points, tolerance) {
  const basis = [];
  for (let point of points) {
    for (const [pivot, vector] of basis) {
      const factor = point[pivot];
      point = point.map((value, i) => value - factor * vector[i]);
    }
    let pivot = 0;
    point.forEach((value, i) => { if (Math.abs(value) > Math.abs(point[pivot])) pivot = i; });
    if (Math.abs(point[pivot]) > tolerance) basis.push([pivot, point.map((value) => value / point[pivot])]);
  }
  return basis.length;
}

const isRef = (point) => typeof point[0] === 'string';
const placed = (c, id) => c.placements[id] !== undefined;

export function solve(c) {
  const { pieces, placements } = c;
  if (Object.keys(placements).some((id) => !pieces.some((piece) => piece.id === id))) return REJECTED;

  const moved = new Map();
  for (const piece of pieces) {
    if (piece.optional && !placed(c, piece.id)) continue;
    const transform = placed(c, piece.id) && Object.hasOwn(piece.transforms, placements[piece.id])
      ? piece.transforms[placements[piece.id]] : null;
    if (!transform) return REJECTED;
    for (const [name, original] of Object.entries(piece.points)) {
      let point = original;
      if (transform.matrix) point = transform.matrix.map((row) => row.reduce((sum, a, i) => sum + a * point[i], 0));
      if (transform.offset) point = point.map((value, i) => value + transform.offset[i]);
      moved.set(key(piece.id, name), point);
    }
  }
  const at = (point) => (isRef(point) ? moved.get(key(point[0], point[1])) : point);

  const measures = {};
  let accepted = true;
  for (const check of c.checks) {
    const basis = check.measure === 'rank' || check.measure === 'nullity';
    const points = (check.points ?? []).filter((point) => !basis || !isRef(point) || placed(c, point[0])).map(at);
    let value;
    if (check.measure === 'coordinate') value = points[0][check.axis];
    else if (check.measure === 'distance') value = dist(points[0], points[1]);
    else if (basis) {
      value = rank(points, check.tolerance);
      if (check.measure === 'nullity') value = points.length - value;
    } else if (check.measure === 'count') {
      const [center, ...samples] = points;
      const radius = Array.isArray(check.radius) ? dist(center, at(check.radius)) : check.radius;
      value = samples.filter((sample) => dist(center, sample) <= radius).length;
    } else if (check.measure === 'overlap') {
      const [a, b, p, q] = points.map((point) => point[check.axis]);
      value = Math.max(0, Math.min(Math.max(a, b), Math.max(p, q)) - Math.max(Math.min(a, b), Math.min(p, q)));
    } else {
      const ticks = pieces.map((piece) => placements[piece.id] ?? null);
      value = check.responses.find((row) => row.placements.every((tick, i) => tick === ticks[i])).value;
    }
    measures[check.id] = value;
    if (!inBand(value, check.band)) accepted = false;
  }
  return { accepted, measures };
}

const ready = (c, placements) => c.pieces.every(({ id, optional }) => optional || placements[id] !== undefined);
const reading = (check, value) => ({ id: check.id, measure: check.measure, value, band: check.band, ok: inBand(value, check.band) });

export function check(c, build = {}) {
  const placements = build.placements ?? {};
  const answer = solve({ ...c, placements });
  const left = c.checks.filter((item) => answer.measures[item.id] !== undefined && !inBand(answer.measures[item.id], item.band))
    .map((item) => reading(item, answer.measures[item.id]));
  return { ok: answer.accepted, answer, left };
}

// The probe is a dry run of the first check only; later checks (a replay lookup) are met at Send.
export function consequence(c, build = {}) {
  const placements = build.placements ?? {};
  if (!ready(c, placements)) return null;
  const [first] = c.checks;
  return { readings: [reading(first, solve({ ...c, placements, checks: [first] }).measures[first.id])] };
}

export const refusal = (c, build = {}) => (ready(c, build.placements ?? {}) ? null : 'place-all');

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
