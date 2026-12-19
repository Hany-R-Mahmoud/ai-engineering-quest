function ratio(numerator, denominator) {
  if (denominator === 0) return 'na';
  if (numerator === 0) return '0';
  if (numerator === denominator) return '1';
  let a = numerator;
  let b = denominator;
  while (b) [a, b] = [b, a % b];
  return `${numerator / a}/${denominator / a}`;
}

function groups(c) {
  const relevant = new Set(c.relevant);
  const retrieved = new Set(c.retrieved);
  return {
    hits: [...retrieved].filter((id) => relevant.has(id)),
    extras: [...retrieved].filter((id) => !relevant.has(id)),
    misses: [...relevant].filter((id) => !retrieved.has(id)),
  };
}

export function solve(c) {
  const { hits, extras, misses } = groups(c);
  const tp = hits.length;
  const fp = extras.length;
  const fn = misses.length;
  return { tp, fp, fn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn) };
}

export function check(c, build = {}) {
  const answer = solve(c);
  const left = Object.keys(answer).filter((field) => {
    const value = field === 'precision' && build[field] === 'undefined' ? 'na' : build[field];
    return value !== answer[field];
  });
  return { ok: left.length === 0, answer, left };
}

const shownRatio = (value) => value === 'na' ? 'N/A' : value;
const ids = (group) => group.join(', ') || 'none';

export function consequence(c) {
  const { hits, extras, misses } = groups(c);
  const { tp, fp, fn, precision, recall } = solve(c);
  return [
    `TP = ${tp} (retrieved and relevant: ${ids(hits)}). FP = ${fp} (retrieved and not relevant: ${ids(extras)}). FN = ${fn} (relevant and missed: ${ids(misses)}).`,
    `Precision = TP / (TP + FP) = ${tp} / (${tp} + ${fp}) = ${shownRatio(precision)}.`,
    `Recall = TP / (TP + FN) = ${tp} / (${tp} + ${fn}) = ${shownRatio(recall)}.`,
  ];
}

export function ruling(c, _answer, chapterRules) {
  const items = c.rules.map((id) => ({ id, ...chapterRules[id] }));
  const misconception = items[0].misconception;
  return {
    rules: c.rules,
    items,
    lines: items.flatMap(({ ranges }) => ranges),
    text: items.map(({ statement }) => statement).join(' '),
    corrections: [...consequence(c), misconception],
  };
}

export function generate(seed, tag, _variant, pool = [], previous) {
  const matching = pool.filter((c) => c.tag === tag);
  const alternatives = matching.filter((c) => c.id !== previous?.id);
  const choices = alternatives.length ? alternatives : matching;
  return choices.length ? choices[(seed >>> 0) % choices.length] : undefined;
}
