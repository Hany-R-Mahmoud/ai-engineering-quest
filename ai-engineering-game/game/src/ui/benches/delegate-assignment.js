// delegate, mode assignment: hand each task packet to a worker and a wave, or leave it on the held shelf.
// Tap-pick a packet, then tap a worker's wave cell (or the held shelf, or the pile to take it back); a packet in a cell is picked up again by a tap.
// build = {placed: {taskId: {worker, wave}}, held: [taskId]}; `held` (the machine's) is the task id in hand.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check } from '../../engine/families/delegate.js';
import { keepDesk } from './keep-desk.js';
import { nameOf, readable } from './parameter-tuning.js';

const keep = keepDesk('.as-capsule', 'as');
const cell = (worker, wave) => `drop:${worker}:${wave}`;

function legal({ case: c, build, held }) {
  const out = c.tasks.map(({ id }) => ({ id: held === id ? 'cancel' : `pick:${id}` }));
  if (held) {
    out.push(...c.workers.flatMap((w) => c.tasks.map((_, wave) => ({ id: cell(w.id, wave) }))), { id: 'drop:held' });
    if (build.placed[held] || build.held.includes(held)) out.push({ id: 'drop:pile' });
  }
  return out;
}

function act(ctx, id) {
  if (!legal(ctx).some((a) => a.id === id)) return false;
  const [kind, a, b] = id.split(':');
  const { build } = ctx;
  if (kind === 'pick') ctx.held = a;
  else if (kind === 'cancel') ctx.held = null;
  else {
    const task = ctx.held;
    const before = JSON.stringify([build.placed[task], build.held.includes(task)]);
    delete build.placed[task];
    build.held = build.held.filter((x) => x !== task);
    if (a === 'held') build.held.push(task);
    else if (a !== 'pile') build.placed[task] = { worker: a, wave: Number(b) };
    ctx.held = null;
    return JSON.stringify([build.placed[task], build.held.includes(task)]) === before ? 'same' : true;
  }
  return 'same';
}

const facts = (c, task) => [
  ...(task.kind ? [t('bench.asg.kind', { kind: readable(task.kind) })] : []),
  ...(task.owner ? [t('bench.asg.owner', { worker: nameOf(c.workers.find((w) => w.id === task.owner) ?? { id: task.owner }) })] : []),
  ...(task.needs?.length ? [t('bench.asg.needs', { list: task.needs.map(readable).join(', ') })] : []),
  ...(task.paths?.length ? [t('bench.asg.paths', { list: task.paths.join(', ') })] : []),
  ...(c.requiredFields ? [t('bench.asg.carries', { list: (task.fields ?? []).map(readable).join(', ') || t('bench.asg.nothing') })] : []),
];

function desk(game) {
  const { case: c, build, held } = game.state;
  const where = (id) => build.placed[id];
  const chip = (task) => h('button.mb-chip', {
    type: 'button', 'data-as': `task-${task.id}`, 'data-ga-action': held === task.id ? 'cancel' : `pick:${task.id}`, 'aria-pressed': String(held === task.id),
    'aria-label': t(held === task.id ? 'bench.bin.putDown' : 'bench.bin.pick', { what: [nameOf(task), ...facts(c, task)].join('. ') }),
  }, h('b', null, nameOf(task)), ...facts(c, task).map((line) => h('small', null, line)));
  const target = (action, label, extra) => h('button.mb-drop.as-drop', {
    type: 'button', disabled: !held, 'data-ga-action': held ? action : null, 'data-as': action.replace(':', '-'), 'aria-label': t('bench.bin.dropIn', { bay: extra ?? label }),
  }, h('b', null, label));

  const loose = c.tasks.filter(({ id }) => !where(id) && !build.held.includes(id));
  const load = (w) => c.tasks.filter(({ id }) => where(id)?.worker === w.id).length;
  const heads = c.workers.map((w) => h('div.as-head', null,
    h('b', null, nameOf(w)),
    ...(w.accepts ? [h('small', null, t('bench.asg.accepts', { list: w.accepts.map(readable).join(', ') }))] : []),
    ...(w.maxTasks ? [h('small', null, t('bench.asg.max', { n: w.maxTasks }))] : []),
    h('small', null, t('bench.asg.load', { n: load(w) }))));
  const rows = c.tasks.flatMap((_, wave) => c.workers.map((w) => h('div.as-cell', null,
    target(cell(w.id, wave), t('bench.asg.wave', { n: wave + 1 }), t('bench.asg.cellAria', { worker: nameOf(w), n: wave + 1 })),
    ...c.tasks.filter(({ id }) => where(id)?.worker === w.id && where(id).wave === wave).map(chip))));
  const shelf = c.tasks.filter(({ id }) => build.held.includes(id));
  const lines = [
    ...(c.process === 'sequential' ? [t('bench.asg.sequential')] : []),
    ...(c.requiredFields ? [t('bench.asg.required', { list: c.requiredFields.map(readable).join(', ') })] : []),
    t('bench.asg.rule'),
  ];
  return h('section.desk.as-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.as-capsule', null,
      ...lines.map((line) => h('p.mb-brief', null, line)),
      h('div.mb-tray.as-pile', { 'aria-label': t('bench.asg.pile') }, h('h3.mb-cap', null, t('bench.asg.pile')),
        ...(loose.length ? loose.map(chip) : [h('p.mb-none', null, t('bench.asg.pileEmpty'))]),
        held && !loose.some(({ id }) => id === held) ? target('drop:pile', t('bench.asg.back')) : null),
      h(`div.as-board.as-cols-${Math.min(c.workers.length, 5)}`, null, ...heads, ...rows),
      h('div.mb-bay.as-shelf', null, h('h3.mb-cap', null, t('bench.asg.shelf')), target('drop:held', t('bench.asg.shelfDrop')), ...shelf.map(chip))),
    held
      ? h('p.hint.held', null, t('bench.bin.held'), h('button.putdown', { type: 'button', 'data-ga-action': 'cancel' }, t('bench.cancel')))
      : h('p.hint', null, t('bench.asg.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: c.tasks.some(({ id }) => !where(id) && !build.held.includes(id)) },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

const lacksText = (lacks) => lacks.map((l) => (l.startsWith('needs ') ? t('bench.asg.needsHeld', { task: readable(l.slice(6)) }) : t('bench.asg.lacksField', { field: readable(l) }))).join('; ');

function effects({ case: c }, consequence, left, ruling) {
  const key = ruling.key;
  const lines = c.tasks.filter(({ id }) => left.includes(id)).map((task) => {
    if (key.held[task.id]) return t('bench.asg.fix.held', { task: nameOf(task), why: lacksText(key.held[task.id]) });
    const worker = nameOf(c.workers.find((w) => w.id === key.assignments[task.id]));
    const wave = key.waves[task.id];
    return t('bench.asg.fix.place', {
      task: nameOf(task), worker, n: wave + 1,
      who: t(task.owner ? 'bench.asg.why.owner' : 'bench.asg.why.least'),
      when: t(wave === 0 ? 'bench.asg.why.free' : c.process === 'sequential' ? 'bench.asg.why.sequential' : 'bench.asg.why.waits'),
    });
  });
  return [...lines, ...(left.length && ruling.items[0].misconception ? [t('bench.mistake', { mistake: ruling.items[0].misconception })] : [])];
}

export default {
  init: () => ({ placed: {}, held: [] }),
  legal,
  act,
  tags: (ctx, id) => (id === 'send' ? ctx.case.rules.map((rule) => `${rule}:${check(ctx.case, ctx.build).ok ? 'follow' : 'violate'}`) : []),
  engineBuild: ({ build }) => ({ placed: build.placed, held: build.held }),
  ask: () => t('bench.task.delegate.assignment'),
  maxProbes: 0,
  effects,
  desk,
  after: (root, game) => keep(root, game),
};
