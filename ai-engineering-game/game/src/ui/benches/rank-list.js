import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check } from '../../engine/families/rank-list.js';
import { nameIn, nameOf, readable } from './parameter-tuning.js';

const move = (id, to) => `rank:${id}:${to}`;

function legal({ build: { order } }) {
  return order.flatMap((id, from) => order.flatMap((_, to) => from === to ? [] : [{ id: move(id, to) }]));
}

function act(ctx, action) {
  if (!legal(ctx).some(({ id }) => id === action)) return false;
  const [, id, to] = action.split(':');
  const { order } = ctx.build;
  order.splice(Number(to), 0, ...order.splice(order.indexOf(id), 1));
  return true;
}

const value = (v) => (Array.isArray(v) ? `[${v.join(', ')}]` : String(v));

// Score items show their measured inputs (or the supplied table score), never the score the rule computes.
const measure = (name, v) => t('bench.rl.measure', { name: readable(name), value: value(v) });
function readout({ score: spec }, { id, measurements }) {
  if (spec.operation === 'table') return t('bench.rl.score', { value: value(spec.values[id]) });
  if (spec.operation === 'difference') return `${measure(spec.input, measurements[spec.input])}, ${measure(spec.subtract, measurements[spec.subtract])}`;
  return Object.entries(measurements).map(([name, v]) => measure(name, v)).join(', ');
}

function brief(c) {
  if (c.mode !== 'score') return [t('bench.rl.fused', { k: c.k }), t('bench.rl.tieAZ')].join(' ');
  const { operation, reference } = c.score;
  return [
    t(c.direction === 'descending' ? 'bench.rl.high' : 'bench.rl.low'),
    operation === 'cosine' ? t('bench.rl.compared', { ref: value(reference) }) : null,
    t(c.tieOrder === 'id-descending' ? 'bench.rl.tieZA' : 'bench.rl.tieAZ'),
    t('bench.rl.keeps', { n: c.cutoff }),
  ].filter(Boolean).join(' ');
}

function desk({ state: { case: c, build: { order } } }) {
  const score = c.mode === 'score';
  const controls = (id, index, direction, label) => {
    const to = index + direction;
    return h('button.rank-move', {
      type: 'button',
      'aria-label': t(label, { name: nameIn(c.items, id) }),
      'data-rank-direction': direction,
      'data-ga-action': move(id, to),
      disabled: to < 0 || to >= order.length,
    }, h('span', { 'aria-hidden': 'true' }, direction < 0 ? '↑' : '↓'));
  };
  const label = (item) => score
    ? [h('strong', null, nameOf(item)), h('small', null, readout(c, item))]
    : (item.text ? `${nameOf(item)}. ${item.text}` : nameOf(item));
  const rows = order.flatMap((id, index) => [
    h('li.rank-row', { 'data-rank-item': id },
      h('span.rank-number', { 'aria-hidden': 'true' }, String(index + 1)),
      h('span.rank-grip', null, label(c.items.find((item) => item.id === id))),
      controls(id, index, -1, 'bench.rl.up'), controls(id, index, 1, 'bench.rl.down')),
    score && index + 1 === c.cutoff && index + 1 < order.length
      ? h('li.rank-cutline', null, t('bench.rl.cut', { n: c.cutoff })) : null,
  ]);
  return h('section.desk.rank-desk', { 'aria-label': t('bench.rl.aria') },
    h('div.capsule.rank-capsule', null,
    h('p.rank-brief', null, brief(c)),
    ...(score ? [] : [h('div.rank-sources', null, ...(c.lists ?? c.items[0].ranks.map((_, list) => t('bench.rl.list', { n: list + 1 }))).map((name, list) => h('section', null,
      h('h3', null, name),
      h('ol', null, ...c.items.filter(({ ranks }) => ranks[list] !== null)
        .sort((a, b) => a.ranks[list] - b.ranks[list])
        .map((item) => h('li', { value: item.ranks[list] }, label(item)))))))]),
    h('h3', null, t(score ? 'bench.rl.order.score' : 'bench.rl.order.merge')),
    h('ol.rank-order', null, ...rows)),
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Rendering replaces the buttons after every move, so return focus to the moved item.
const focused = new WeakMap();
function after(root, game) {
  const desk = root.querySelector('.rank-desk');
  const previous = focused.get(game);
  focused.delete(game);
  if (!desk) return;
  if (previous && previous.case === game.state.case) {
    const row = [...desk.querySelectorAll('.rank-row')].find((el) => el.dataset.rankItem === previous.id);
    const buttons = [...(row?.querySelectorAll('button:not(:disabled)') ?? [])];
    (buttons.find((el) => el.dataset.rankDirection === previous.direction) ?? buttons[0])?.focus();
  }
  desk.addEventListener('click', (event) => {
    const button = event.target.closest('.rank-move');
    if (button && event.detail === 0) focused.set(game, {
      case: game.state.case,
      id: button.closest('.rank-row').dataset.rankItem,
      direction: button.dataset.rankDirection,
    });
  });
}

export const rankDrag = {
  sources: '.rank-grip',
  targets: '.rank-row',
  pair(src, dst) {
    const id = src.closest('.rank-row').dataset.rankItem;
    const to = [...dst.parentNode.querySelectorAll(':scope > .rank-row')].indexOf(dst);
    return id === dst.dataset.rankItem ? null : [move(id, to)];
  },
};

export default {
  init: (c) => ({ order: c.items.map(({ id }) => id) }),
  legal,
  act,
  tags: (ctx, id) => id === 'send' ? ctx.case.rules.map((rule) =>
    `${rule}:${check(ctx.case, ctx.build).ok ? 'follow' : 'violate'}`) : [],
  engineBuild: ({ build }) => build,
  maxProbes: 0,
  rulingAnswer: (result) => result,
  effects: ({ case: c }, consequence, left, { firstMismatch, order }) => firstMismatch < 0 ? [] : [
    t('bench.rl.fix', { n: firstMismatch + 1, name: nameIn(c.items, order[firstMismatch]), order: order.map((id) => nameIn(c.items, id)).join(', ') }),
  ],
  desk,
  after,
};
