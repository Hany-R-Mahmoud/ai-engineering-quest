// cache-cost, mode "rate-table": file labelled receipts by group and read a rate or z-score per group.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, choices, groupNames, solve } from '../../engine/families/cache-cost-rates.js';
import { keepDesk } from './keep-desk.js';
import { mistakeLine } from './mode-plugin.js';
import { readable } from './parameter-tuning.js';

const keep = keepDesk('.mb-capsule', 'mb');
const isZ = (c) => c.expression === 'zscore';

function init(c) {
  return { vals: {}, equal: {}, flagged: {} };
}

function engineBuild({ case: c, build }) {
  if (isZ(c)) {
    const scores = {};
    const flagged = {};
    const flaggedAnswered = {};
    for (const rate of c.rates) {
      scores[rate.id] = {};
      for (const g of groupNames(c)) {
        const v = build.vals[`zscore:${rate.id}:${g}`];
        if (v !== undefined) scores[rate.id][g] = v;
      }
      if ('threshold' in c) {
        flagged[rate.id] = groupNames(c).filter((g) => build.flagged[`${rate.id}:${g}`] === true);
        flaggedAnswered[rate.id] = groupNames(c).filter((g) => build.flagged[`${rate.id}:${g}`] !== undefined);
      }
    }
    return { scores, ...('threshold' in c && { flagged, flaggedAnswered }) };
  }
  const rates = {};
  const equal = {};
  const gaps = {};
  for (const rate of c.rates) {
    rates[rate.id] = {};
    for (const g of groupNames(c)) {
      const v = build.vals[`rate:${rate.id}:${g}`];
      if (v !== undefined) rates[rate.id][g] = v;
    }
    if (build.equal[rate.id] !== undefined) equal[rate.id] = build.equal[rate.id];
    if ('minus' in c && build.vals[`gap:${rate.id}:-`] !== undefined) gaps[rate.id] = build.vals[`gap:${rate.id}:-`];
  }
  const holds = c.rates.every((r) => equal[r.id] === true);
  return { rates, equal, holds, ...('minus' in c && { gaps }) };
}

function legal({ case: c }) {
  const groups = groupNames(c);
  if (isZ(c)) {
    return [
      ...c.rates.flatMap((r) => groups.flatMap((g) => choices(c, 'zscore', r.id, g).map((v) => ({ id: `val:zscore:${r.id}:${g}:${v}` })))),
      ...('threshold' in c ? c.rates.flatMap((r) => groups.flatMap((g) => [{ id: `flag:${r.id}:${g}:yes` }, { id: `flag:${r.id}:${g}:no` }])) : []),
    ];
  }
  return [
    ...c.rates.flatMap((r) => groups.flatMap((g) => choices(c, 'rate', r.id, g).map((v) => ({ id: `val:rate:${r.id}:${g}:${v}` })))),
    ...c.rates.flatMap((r) => [{ id: `eq:${r.id}:yes` }, { id: `eq:${r.id}:no` }]),
    ...('minus' in c ? c.rates.flatMap((r) => choices(c, 'gap', r.id, '-').map((v) => ({ id: `val:gap:${r.id}:-:${v}` }))) : []),
  ];
}

function act({ case: c, build }, action) {
  const [kind, a, b, d, e] = action.split(':');
  if (kind === 'val') {
    const v = Number(e);
    if (!choices(c, a, b, d).includes(v)) return false;
    const key = `${a}:${b}:${d}`;
    const same = build.vals[key] === v;
    build.vals[key] = v;
    return same ? 'same' : true;
  }
  if (kind === 'eq' && c.rates.some((r) => r.id === a) && (b === 'yes' || b === 'no')) {
    const next = b === 'yes';
    const same = build.equal[a] === next;
    build.equal[a] = next;
    return same ? 'same' : true;
  }
  if (kind === 'flag' && c.rates.some((r) => r.id === a) && groupNames(c).includes(b) && (d === 'yes' || d === 'no')) {
    const key = `${a}:${b}`;
    const next = d === 'yes';
    const same = build.flagged[key] === next;
    build.flagged[key] = next;
    return same ? 'same' : true;
  }
  return false;
}

function effects({ case: c, build }, consequence, left, ruling) {
  const { ok, wrong, answer } = check(c, engineBuild({ case: c, build }));
  if (ok) return [t('bench.rt.right')];
  const lines = wrong.map((w) => {
    if (w.kind === 'holds') return t('bench.rt.fix.holds');
    if (w.kind === 'equal') return t(answer.equal[w.rateId] ? 'bench.rt.fix.eqYes' : 'bench.rt.fix.eqNo', { rate: readable(w.rateId) });
    if (w.kind === 'flagged') return t('bench.rt.fix.flagged', { rate: readable(w.rateId), list: answer.flagged[w.rateId].map(readable).join(', ') || t('bench.rt.none') });
    if (w.kind === 'gap') return t('bench.rt.fix.gap', { rate: readable(w.rateId), val: answer.gaps[w.rateId] });
    const val = isZ(c) ? answer.scores[w.rateId][w.group] : answer.rates[w.rateId][w.group];
    return t('bench.rt.fix.val', { rate: readable(w.rateId), group: readable(w.group), val });
  });
  return [...new Set(lines), ...mistakeLine(t, 'bench.mistake', ruling)];
}

function desk(game) {
  const { case: c, build } = game.state;
  const groups = groupNames(c);
  const chip = (action, label, pressed) => h('button.mb-chip', { type: 'button', 'data-mb': action.replaceAll(':', '-'), 'data-ga-action': action, 'aria-pressed': String(pressed) }, h('b', null, label));
  const ready = isZ(c)
    ? c.rates.every((r) => groups.every((g) => build.vals[`zscore:${r.id}:${g}`] !== undefined && (!('threshold' in c) || build.flagged[`${r.id}:${g}`] !== undefined)))
    : c.rates.every((r) => build.equal[r.id] !== undefined && groups.every((g) => build.vals[`rate:${r.id}:${g}`] !== undefined) && (!('minus' in c) || build.vals[`gap:${r.id}:-`] !== undefined));

  const groupRows = groups.map((g) => {
    const mine = c.receipts.filter((r) => r.group === g);
    const counts = new Map();
    for (const r of mine) {
      const tag = (r.labels ?? []).map(readable).join(' + ') || t('bench.rt.unlabelled');
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    const summary = [...counts.entries()].map(([lbl, n]) => `${n}× ${lbl}`).join(' · ');
    return h('p.mb-brief', null, h('b', null, readable(g)), ` (${mine.length}): ${summary}`);
  });

  const rateBlocks = c.rates.map((r) => {
    const def = isZ(c)
      ? t('bench.rt.zDef', { num: r.numerator.map(readable).join(' + ') || t('bench.rt.all'), gamma: c.gamma, ...(c.threshold !== undefined ? { threshold: c.threshold } : {}) })
      : t('bench.rt.rateDef', { num: r.numerator.map(readable).join(' + ') || t('bench.rt.all'), den: r.denominator.map(readable).join(' + ') || t('bench.rt.all') });
    return h('section.mb-dial', { 'aria-label': readable(r.id) },
      h('span.mb-dlabel', null, readable(r.id)),
      h('p.mb-brief', null, def),
      ...groups.map((g) => h('div.mb-dial', { role: 'group', 'aria-label': `${readable(r.id)} ${readable(g)}` },
        h('span.mb-tag', null, readable(g)),
        h('div.mb-dialrow.wrap', null, ...choices(c, isZ(c) ? 'zscore' : 'rate', r.id, g).map((v) => chip(`val:${isZ(c) ? 'zscore' : 'rate'}:${r.id}:${g}:${v}`, String(v), build.vals[`${isZ(c) ? 'zscore' : 'rate'}:${r.id}:${g}`] === v))),
        isZ(c) && 'threshold' in c ? h('div.mb-dialrow.wrap', null,
          chip(`flag:${r.id}:${g}:yes`, t('bench.rt.flaggedYes'), build.flagged[`${r.id}:${g}`] === true),
          chip(`flag:${r.id}:${g}:no`, t('bench.rt.flaggedNo'), build.flagged[`${r.id}:${g}`] === false)) : null)),
      !isZ(c) ? h('div.mb-dial', { role: 'group', 'aria-label': t('bench.rt.eqLabel') },
        h('span.mb-tag', null, t('bench.rt.eqLabel')),
        h('div.mb-dialrow.wrap', null,
          chip(`eq:${r.id}:yes`, t('bench.rt.eqYes'), build.equal[r.id] === true),
          chip(`eq:${r.id}:no`, t('bench.rt.eqNo'), build.equal[r.id] === false))) : null,
      !isZ(c) && 'minus' in c ? h('div.mb-dial', { role: 'group', 'aria-label': t('bench.rt.gapLabel', { a: readable(c.minus[0]), b: readable(c.minus[1]) }) },
        h('span.mb-tag', null, t('bench.rt.gapLabel', { a: readable(c.minus[0]), b: readable(c.minus[1]) })),
        h('div.mb-dialrow.wrap', null, ...choices(c, 'gap', r.id, '-').map((v) => chip(`val:gap:${r.id}:-:${v}`, String(v), build.vals[`gap:${r.id}:-`] === v)))) : null);
  });

  return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.mb-capsule', null,
      h('p.mb-brief', null, t(isZ(c) ? 'bench.rt.zBrief' : 'bench.rt.brief')),
      ...groupRows,
      ...rateBlocks),
    h('p.hint', null, t('bench.rt.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !ready },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

export default {
  init,
  legal,
  act,
  tags: (ctx, id) => (id === 'send' ? ctx.case.rules.map((r) => `${r}:${check(ctx.case, engineBuild(ctx)).ok ? 'follow' : 'violate'}`) : []),
  engineBuild,
  ask: (c) => t(isZ(c) ? 'bench.task.cache-cost.rate-table.zscore' : 'bench.task.cache-cost.rate-table.ratio'),
  maxProbes: 0,
  effects,
  desk,
  after: (root, game) => keep(root, game),
};
