// Run-loop, mode "trace" over steps. Two benches on one tape of steps:
//  - classify: sort each step into the band its measurement falls in. build = {placed: {stepId: label}}; sends {labels}.
//  - stop: find the step where the run ends and read the best action per state off that step's table. build = {stoppedAt, policy}.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { solve, check } from '../../engine/families/run-loop-trace.js';
import { twoBay } from './two-bay.js';
import { mistakeLine, words } from './mode-plugin.js';
import { keepDesk } from './keep-desk.js';

const shown = (v) => (v && typeof v === 'object' ? Object.entries(v).map(([k, n]) => `${k} ${n}`).join(', ') : String(v));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const band = (b) => (b.min !== undefined && b.max !== undefined ? t('bench.cl.range', { label: b.label, min: b.min, max: b.max })
  : b.max !== undefined ? t('bench.cl.upTo', { label: b.label, max: b.max })
    : b.min !== undefined ? t('bench.cl.from', { label: b.label, min: b.min }) : t('bench.cl.rest', { label: b.label }));

const classify = twoBay({
  prefix: 'cl',
  task: 'run-loop.classify',
  bays: (c) => c.classify.bands.map((b) => b.label),
  bayName: (label) => cap(words(label)),
  head: (c) => [t('bench.cl.brief', { field: words(c.classify.field) }), ...c.classify.bands.map(band)],
  items: (c) => c.steps.map((step) => ({ id: step.id, label: words(step.id), lines: [t('bench.cl.field', { field: words(c.classify.field), value: shown(step[c.classify.field]) })] })),
  expected: (c) => solve(c).labels,
  engineBuild: (c, placed) => ({ labels: { ...placed } }),
});

const keep = keepDesk('.mb-capsule', 'mb');
const OPS = { lt: 'below', lte: 'atMost', gt: 'above', gte: 'atLeast', eq: 'equal' };
const engineBuild = ({ build }) => ({ stoppedAt: build.stoppedAt ?? undefined, policy: build.policy });
// the step whose table the policy is read from: the placed stop, or the last step when the run never stops
const lastRun = (c, build) => (build.stoppedAt === undefined ? null : c.steps.find((s) => s.id === build.stoppedAt) ?? c.steps.at(-1));

const stop = {
  init: () => ({ stoppedAt: undefined, policy: {} }),
  legal: ({ case: c, build }) => [
    ...c.steps.map(({ id }) => ({ id: `stop:${id}` })),
    { id: 'stop:none' },
    ...(c.extractPolicy && lastRun(c, build) ? Object.entries(lastRun(c, build).qValues).flatMap(([state, acts]) => Object.keys(acts).map((a) => ({ id: `act:${state}:${a}` }))) : []),
  ],
  act({ case: c, build }, id) {
    const [kind, a, b] = id.split(':');
    if (kind === 'stop' && (a === 'none' || c.steps.some((s) => s.id === a))) {
      const same = build.stoppedAt === a;
      build.stoppedAt = a;
      if (!same) build.policy = {}; // the table the policy is read from changes with the stop
      return same ? 'same' : true;
    }
    const table = lastRun(c, build)?.qValues;
    if (kind === 'act' && table?.[a]?.[b] !== undefined) {
      const same = build.policy[a] === b;
      build.policy[a] = b;
      return same ? 'same' : true;
    }
    return false;
  },
  effects({ case: c, build }, consequence, left, ruling) {
    const { ok, fields, answer, placed } = check(c, engineBuild({ build }));
    if (build.stoppedAt === undefined) return [t('bench.stop.unset')];
    const lines = [fields.stoppedAt && fields.stepsRun ? t('bench.stop.right', { at: placed.stoppedAt ? words(placed.stoppedAt) : t('bench.stop.never') })
      : t('bench.stop.wrong', { set: placed.stoppedAt ? words(placed.stoppedAt) : t('bench.stop.never'), key: answer.stoppedAt ? words(answer.stoppedAt) : t('bench.stop.never') })];
    if (c.extractPolicy) {
      for (const [state, action] of Object.entries(answer.policy)) {
        const set = build.policy[state];
        lines.push(set === action ? t('bench.stop.actRight', { state: words(state), action }) : set ? t('bench.stop.actWrong', { state: words(state), set, key: action }) : t('bench.stop.actUnset', { state: words(state), key: action }));
      }
    }
    return [...lines, ...(ok ? [] : mistakeLine(t, 'bench.stop.mistake', ruling))];
  },
  desk(game) {
    const { case: c, build } = game.state;
    const w = c.stopWhen;
    const stepRow = (step, i) => h(`div.mb-draft${build.stoppedAt !== undefined && build.stoppedAt !== 'none' && i > c.steps.findIndex((s) => s.id === build.stoppedAt) ? '.gone' : ''}`, null,
      h('span.mb-info', null, h('b', null, t('bench.stop.step', { n: i + 1, name: words(step.id) })), h('small', null, t('bench.stop.measure', { field: words(w.field), value: shown(step[w.field]) }))),
      h('button.mb-seam', { type: 'button', 'data-mb': `stop-${step.id}`, 'data-ga-action': `stop:${step.id}`, 'aria-pressed': String(build.stoppedAt === step.id), 'aria-label': t('bench.stop.stopAria', { name: words(step.id) }) },
        h('span', { 'aria-hidden': 'true' }, build.stoppedAt === step.id ? '✓ ' : ''), t('bench.stop.stopHere')));
    const table = lastRun(c, build)?.qValues;
    const policy = c.extractPolicy && table ? [
      h('h3.mb-cap', null, t('bench.stop.policyCap', { name: words(lastRun(c, build).id) })),
      ...Object.entries(table).map(([state, acts]) => h('div.mb-dial', { role: 'group', 'aria-label': words(state) },
        h('span.mb-dlabel', null, words(state)),
        h('div.mb-dialrow.wrap', null, ...Object.entries(acts).map(([a, q]) => h('button.mb-chip', { type: 'button', 'data-mb': `act-${state}-${a}`, 'data-ga-action': `act:${state}:${a}`, 'aria-pressed': String(build.policy[state] === a) },
          h('b', null, a), h('small', null, t('bench.stop.q', { n: q }))))))),
    ] : [];
    return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
      h('div.capsule.mb-capsule', null,
        h('p.mb-brief', null, t('bench.stop.brief', { agg: w.agg ? t(`bench.stop.agg.${w.agg}`) : '', field: words(w.field), op: t(`bench.stop.op.${OPS[w.op]}`), value: w.value })),
        h('div.mb-drafts', { 'aria-label': t('bench.stop.tape') }, ...c.steps.map(stepRow),
          h('button.mb-seam', { type: 'button', 'data-mb': 'stop-none', 'data-ga-action': 'stop:none', 'aria-pressed': String(build.stoppedAt === 'none') }, h('span', { 'aria-hidden': 'true' }, build.stoppedAt === 'none' ? '✓ ' : ''), t('bench.stop.never'))),
        ...policy),
      h('p.hint', null, t('bench.stop.hint')),
      h('button.lever', { type: 'button', 'data-ga-action': 'send' },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  },
  tags: (ctx, id) => (id === 'send' ? ctx.fam.actionTags(ctx.case, engineBuild(ctx)) : []),
  engineBuild,
  ask: () => t('bench.task.run-loop.stop'),
  maxProbes: 0,
  after: (root, game) => keep(root, game),
};

export default { classify, stop };
