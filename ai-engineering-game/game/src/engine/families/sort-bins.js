import { mulberry32 } from '../rng.js';

// Default: each card goes to one bin by the fact named in `sortBy`. Mode `multi-label`: {tags: [{id, fact, values}], cards}; a card carries a tag when
// its fact (a value or a list of values) shares a value with the tag's values, so it may carry several tags or none. Answer {tags: {cardId: [tag ids in declared order]}};
// the build is {tags: {cardId: [tag ids]}}, a card not yet placed has no entry (an empty list means "no tag").
export const isMulti = (c) => c.mode === 'multi-label';

function solveMulti(c) {
  const ids = c.tags.map(({ id }) => id);
  if (new Set(ids).size !== ids.length) throw new Error('Tag IDs must be unique');
  const out = {};
  for (const { id, facts } of c.cards) {
    if (Object.hasOwn(out, id)) throw new Error('Card IDs must be unique');
    const held = new Set(c.tags.filter((t) => [facts[t.fact] ?? []].flat().some((v) => t.values.includes(v))).map((t) => t.id));
    out[id] = ids.filter((tag) => held.has(tag));
  }
  return { tags: out };
}

// The tags the player gave a card, in declared order; null while the card is unplaced.
export const tagsOf = (c, build, id) => (build.tags?.[id] ? c.tags.map((t) => t.id).filter((t) => build.tags[id].includes(t)) : null);

export function solve(c) {
  if (isMulti(c)) return solveMulti(c);
  const bins = new Set(c.bins.map(({ id }) => id));
  if (bins.size !== c.bins.length) throw new Error('Bin IDs must be unique');

  const assignments = new Map();
  for (const { id, facts } of c.cards) {
    if (assignments.has(id)) throw new Error('Card IDs must be unique');
    const value = facts[c.sortBy];
    const bin = Object.hasOwn(c.binByValue, value) ? c.binByValue[value] : undefined;
    if (!bins.has(bin)) throw new Error(`${c.id} ${id}: facts do not place card in a declared bin`);
    assignments.set(id, bin);
  }
  return { assignments: Object.fromEntries(assignments) };
}

export function check(c, build = {}) {
  const answer = solve(c);
  if (isMulti(c)) {
    const left = c.cards.filter(({ id }) => JSON.stringify(tagsOf(c, build, id)) !== JSON.stringify(answer.tags[id])).map(({ id }) => id);
    return { ok: left.length === 0, answer, left };
  }
  const left = c.cards.filter(({ id }) => build.assignments?.[id] !== answer.assignments[id]).map(({ id }) => id);
  return { ok: left.length === 0, answer, left };
}

export function consequence() {
  return null;
}

export function ruling(c, result, chapterRules) {
  const items = c.rules.map((id) => ({ id, ...chapterRules[id] }));
  return {
    rules: c.rules,
    text: items.map(({ statement }) => statement).join(' '),
    lines: items.flatMap(({ ranges }) => ranges),
    items,
    corrections: c.cards.filter(({ id }) => result.left.includes(id)).map(({ id, text }) => isMulti(c) ? ({
      card: text ?? id,
      tags: result.answer.tags[id],
      statement: items[0].statement,
      misconception: items[0].misconception,
    }) : ({
      card: text,
      bin: c.bins.find((bin) => bin.id === result.answer.assignments[id]).label,
      statement: items[0].statement,
      misconception: items[0].misconception,
    })),
  };
}

// The game supplies this step's authored cases for retry and review draws.
export function generate(seed, tag, variant, pool, previous) {
  const choices = pool.filter(({ id }) => id !== previous?.id);
  const candidates = choices.length ? choices : pool;
  const random = mulberry32(seed);
  const c = candidates[Math.floor(random() * candidates.length)];
  const cards = [...c.cards];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return { ...c, cards };
}
