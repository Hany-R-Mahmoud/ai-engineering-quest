// Run-loop, act-verify mode: predict a run of acts on a list of objects. The plan is open loop (never looks) or verify-each (looks after every call).
// Some acts fail without notice and some signals stop the run. Predict whether it completes, how many calls it makes, what stops it and where each
// object ends. Tap-only; probes are off. Generic: nothing here names a chapter.
// build = {av: true, completed: null|'yes'|'no', calls: null|n, stoppedBy: null (unset)|'none'|signal, final: {id: phase}}.
// Controls: av:completed:<yes|no>, av:calls:<delta>, av:stop:<none|signal>, av:end:<id>:<phase>.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, PHASES, STOPS } from '../../engine/families/run-loop-act-verify.js';

const STEPS = [-5, -1, 1, 5];
const MAX_CALLS = 30; // verify-each makes at most four calls per object, six objects, and one closing check
const STOP_CHOICES = ['none', ...STOPS];

export const init = () => ({ av: true, completed: null, calls: null, stoppedBy: null, final: {} });
export const engineBuild = ({ build }) => ({
  ...(build.completed ? { completed: build.completed === 'yes' } : {}),
  ...(build.calls === null ? {} : { calls: build.calls }),
  ...(build.stoppedBy ? { stoppedBy: build.stoppedBy === 'none' ? null : build.stoppedBy } : {}),
  final: { ...build.final },
});

export const legal = ({ case: c }) => [
  { id: 'av:completed:yes' }, { id: 'av:completed:no' },
  ...STEPS.map((n) => ({ id: `av:calls:${n}` })),
  ...STOP_CHOICES.map((x) => ({ id: `av:stop:${x}` })),
  ...c.objects.flatMap(({ id }) => PHASES.map((p) => ({ id: `av:end:${id}:${p}` }))),
];

export function act({ case: c, build }, id) {
  const [kind, field, a, b] = id.split(':');
  if (kind !== 'av') return false;
  if (field === 'completed' && (a === 'yes' || a === 'no')) {
    if (build.completed === a) return 'same';
    build.completed = a;
  } else if (field === 'calls' && STEPS.includes(Number(a))) build.calls = Math.min(MAX_CALLS, Math.max(0, (build.calls ?? 0) + Number(a)));
  else if (field === 'stop' && STOP_CHOICES.includes(a)) {
    if (build.stoppedBy === a) return 'same';
    build.stoppedBy = a;
  } else if (field === 'end' && c.objects.some((o) => o.id === a) && PHASES.includes(b)) {
    if (build.final[a] === b) return 'same';
    build.final[a] = b;
  } else return false;
  return true;
}

const object = (c, id) => c.objects.find((o) => o.id === id).text;

export function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return [];
  const { fields, wrongObjects, answer } = check(c, engineBuild({ build }));
  if (Object.values(fields).every(Boolean)) return [t('av.right')];
  const lines = [];
  if (!fields.completed) lines.push(t('av.wrongCompleted'));
  if (!fields.calls) lines.push(build.calls === null ? t('av.wrongUnset', { field: t('av.f.calls') }) : t(build.calls > answer.calls ? 'av.high' : 'av.low', { field: t('av.f.calls'), set: build.calls }));
  if (!fields.stoppedBy) lines.push(t('av.wrongStop'));
  if (wrongObjects.length) lines.push(t('av.wrongEnd', { ids: wrongObjects.map((id) => object(c, id)).join(', ') }));
  return lines;
}

export function desk(game) {
  const { case: c, build } = game.state;
  const [first, second] = c.verbs;
  const done = build.completed && build.calls !== null && build.stoppedBy && c.objects.every(({ id }) => build.final[id]);
  const pill = (action, on, label, extra = '') => h(`button.av-pill${on ? '.on' : ''}${extra}`, { type: 'button', 'data-av': action.replaceAll(':', '-'), 'data-ga-action': action, 'aria-pressed': String(on) },
    h('span', { 'aria-hidden': 'true' }, on ? '✓' : ''), label);
  const phaseLabel = (p) => (p === 'start' ? t('av.phase.start') : t('av.phase.after', { verb: p === 'held' ? first : second }));
  const stepBtn = (n) => h('button.av-step', { type: 'button', 'data-av': `calls-${n}`, 'data-ga-action': `av:calls:${n}`, 'aria-label': t(n < 0 ? 'av.minus' : 'av.plus', { n: Math.abs(n) }) }, `${n < 0 ? '−' : '+'}${Math.abs(n)}`);
  const ends = c.objects.map(({ id, text }) => h('li.av-row', null,
    h('b.av-name', null, text),
    h('div.av-opts', { role: 'group', 'aria-label': t('av.endOf', { object: text }) }, ...PHASES.map((p) => pill(`av:end:${id}:${p}`, build.final[id] === p, phaseLabel(p))))));
  return h('section.desk.av-desk', { 'aria-label': t('av.label') },
    h('div.capsule.av-capsule', null,
      h('p.av-rule', null, c.rule),
      c.story ? h('p.av-story', null, c.story) : null,
      h('p.av-plan', null, t('av.plan', { first, second }), ' ', h('b', null, t(`av.strategy.${c.strategy}`))),
      h('p.av-story', null, t('av.objects', { list: c.objects.map((o) => o.text).join(', ') })),
      c.signals.length
        ? h('ul.av-signals', { 'aria-label': t('av.signals') }, ...c.signals.map((s) => h('li', null, t('av.after', { n: s.after }), ' ', s.text)))
        : h('p.av-story', null, t('av.noSignals')),
      h('p.av-hint', null, t('av.hint')),
      h('div.av-q', { role: 'group', 'aria-label': t('av.f.completed') },
        h('span.av-what', null, t('av.f.completed')), h('div.av-opts', null, pill('av:completed:yes', build.completed === 'yes', t('av.yes')), pill('av:completed:no', build.completed === 'no', t('av.no')))),
      h('div.av-q', { role: 'group', 'aria-label': t('av.f.calls') },
        h('span.av-what', null, t('av.f.calls')),
        h('div.av-dialrow', null, stepBtn(-5), stepBtn(-1), h('output.av-read', { 'aria-label': build.calls === null ? t('av.unset') : null }, build.calls === null ? '–' : String(build.calls)), stepBtn(1), stepBtn(5))),
      h('div.av-q', { role: 'group', 'aria-label': t('av.f.stoppedBy') },
        h('span.av-what', null, t('av.f.stoppedBy')), h('div.av-opts', null, ...STOP_CHOICES.map((x) => pill(`av:stop:${x}`, build.stoppedBy === x, t(`av.stop.${x}`))))),
      h('div.av-q', null, h('span.av-what', null, t('av.f.final')), h('ol.av-list', null, ...ends))),
    h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !done },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}
