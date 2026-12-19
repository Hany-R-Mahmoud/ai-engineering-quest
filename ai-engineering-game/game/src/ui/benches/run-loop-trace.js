// Run-loop, mode "trace": read the tape of events on one serial queue and set four dials: the time between start and stop, the jobs still
// queued at each end, and the jobs that finished in between. Tap-only (+/- buttons); no probe.
// build = {elapsed, pendingAtStart, pendingAtStop, completedDuring}, each null until set (0 is a real answer). Controls: trace:<field>:<delta>.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, FIELDS } from '../../engine/families/run-loop-trace.js';
import { mistakeLine } from './mode-plugin.js';
import { keepDesk } from './keep-desk.js';

const STEPS = [-5, -1, 1, 5];
const MAX = 99;
const keep = keepDesk('.mb-capsule', 'mb');

const engineBuild = ({ build }) => Object.fromEntries(Object.entries(build).filter(([, v]) => v !== null));

function legal() {
  return FIELDS.flatMap((f) => STEPS.map((n) => ({ id: `trace:${f}:${n}` })));
}

function act({ build }, id) {
  const [kind, field, delta] = id.split(':');
  if (kind !== 'trace' || !FIELDS.includes(field) || !STEPS.includes(Number(delta))) return false;
  build[field] = Math.min(MAX, Math.max(0, (build[field] ?? 0) + Number(delta)));
  return true;
}

function effects({ case: c, build }, consequence, left, ruling) {
  const { fields, answer } = check(c, engineBuild({ build }));
  const lines = FIELDS.map((f) => {
    const field = t(`bench.rlt.f.${f}`);
    if (fields[f]) return t('bench.rlt.right', { field, set: build[f] });
    if (build[f] === null) return t('bench.rlt.wrongUnset', { field });
    return t(build[f] > answer[f] ? 'bench.rlt.high' : 'bench.rlt.low', { field, set: build[f] });
  });
  return [...lines, ...(FIELDS.every((f) => fields[f]) ? [] : mistakeLine(t, 'bench.rlt.mistake', ruling))];
}

function desk(game) {
  const { case: c, build } = game.state;
  const step = (f, n) => h('button.mb-step', { type: 'button', 'data-mb': `dial-${f}-${n}`, 'data-ga-action': `trace:${f}:${n}`, 'aria-label': t(n < 0 ? 'bench.rlt.minus' : 'bench.rlt.plus', { field: t(`bench.rlt.f.${f}`), n: Math.abs(n) }) }, `${n < 0 ? '−' : '+'}${Math.abs(n)}`);
  const dial = (f) => h('div.mb-dial', { role: 'group', 'aria-label': t(`bench.rlt.f.${f}`) },
    h('span.mb-dlabel', null, t(`bench.rlt.f.${f}`)),
    h('div.mb-dialrow', null, step(f, -5), step(f, -1),
      h('output.mb-read', { 'aria-label': build[f] === null ? t('bench.rlt.unset') : null }, build[f] === null ? '–' : String(build[f])),
      step(f, 1), step(f, 5)));
  const event = ({ action, duration }, i) => h('li.mb-event', null, h('b.mb-num', null, String(i + 1)), h('span', null, t(`bench.rlt.ev.${action}`, { n: duration })));
  return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.mb-capsule', null,
      h('p.mb-brief', null, t('bench.rlt.brief')),
      h('ol.mb-tape', { 'aria-label': t('bench.rlt.tape') }, ...c.events.map(event)),
      h('div.mb-dials', null, ...FIELDS.map(dial))),
    h('p.hint', null, t('bench.rlt.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

export default {
  init: () => Object.fromEntries(FIELDS.map((f) => [f, null])),
  legal,
  act,
  tags: (ctx, id) => (id === 'send' ? ctx.fam.actionTags(ctx.case, engineBuild(ctx)) : []),
  engineBuild,
  ask: () => t('bench.task.run-loop.trace'),
  maxProbes: 0,
  effects,
  desk,
  after: (root, game) => keep(root, game),
};
