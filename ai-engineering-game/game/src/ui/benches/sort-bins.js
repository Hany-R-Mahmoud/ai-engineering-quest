import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, isMulti } from '../../engine/families/sort-bins.js';
import { withMode } from './mode-plugin.js';
import multi from './sort-bins-multi.js';

const destination = (id) => `drop:${id}`;
const pick = (id) => `pick:${id}`;

function legal(ctx) {
  return [
    ...ctx.case.cards.map(({ id }) => ({ id: ctx.held === id ? 'cancel' : pick(id) })),
    ...(ctx.held ? ctx.case.bins.map(({ id }) => ({ id: destination(id) })) : []),
  ];
}

function act(ctx, action) {
  if (!legal(ctx).some(({ id }) => id === action)) return false;
  if (action === 'cancel') {
    ctx.held = null;
    return 'same';
  }
  if (action.startsWith('pick:')) {
    ctx.held = action.slice(5);
    return 'same';
  }
  const bin = action.slice(5);
  const changed = ctx.build.assignments[ctx.held] !== bin;
  ctx.build.assignments[ctx.held] = bin;
  ctx.held = null;
  return changed || 'same';
}

function desk(game) {
  const { case: c, build, held } = game.state;
  const cardsIn = (bin) => c.cards.filter(({ id }) => build.assignments[id] === bin)
    .map(({ id, text }) => h('button.sort-card', {
      type: 'button',
      'data-ga-action': held === id ? 'cancel' : pick(id),
      'aria-pressed': String(held === id),
    }, text));
  return h('section.desk.sort-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.sort-capsule', null,
      h('div.sort-cards', { 'aria-label': t('bench.sortBins.cards') }, ...cardsIn(undefined)),
      h('div.sort-bins', null, ...c.bins.map(({ id, label }) => h('div.sort-bin', null,
        h('button.sort-target', {
          type: 'button', disabled: !held, 'data-ga-action': held ? destination(id) : null,
        }, label),
        ...cardsIn(id))))),
    h('p.hint', null, t('bench.sortBins.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: c.cards.some(({ id }) => !build.assignments[id]) },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// The shared renderer replaces the desk after every move. Restore keyboard focus
// to the first bin on pick and to the moved card on drop.
const focus = new WeakMap();
function after(root, game) {
  const desk = root.querySelector('.sort-desk');
  if (!desk) {
    focus.delete(game);
    return;
  }
  const previous = focus.get(game);
  if (previous?.case === game.state.case && previous.keyboard) {
    const action = previous.action;
    const target = action.startsWith('pick:') && game.state.held
      ? desk.querySelector('.sort-target')
      : [...desk.querySelectorAll('[data-ga-action]')].find((el) =>
        el.dataset.gaAction === (previous.held ? pick(previous.held) : action));
    if (target && target.ownerDocument.activeElement === target.ownerDocument.body) target.focus();
  }
  const current = { case: game.state.case, held: game.state.held };
  focus.set(game, current);
  desk.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.dataset.gaAction) {
      current.action = event.target.dataset.gaAction;
      current.keyboard = true;
    }
  });
  desk.addEventListener('pointerdown', () => { current.keyboard = false; });
}

export default withMode({
  init: () => ({ assignments: {} }),
  legal,
  act,
  tags: (ctx, id) => id === 'send' ? ctx.case.rules.map((rule) =>
    `${rule}:${check(ctx.case, ctx.build).ok ? 'follow' : 'violate'}`) : [],
  engineBuild: ({ build }) => build,
  maxProbes: 0,
  rulingAnswer: (result) => result,
  effects: (ctx, consequence, left, ruling) => ruling.corrections.map((card) => t('bench.sortBins.correction', card)),
  ask: (c) => (c.ask ? null : t('bench.sortBins.task')),
  desk,
  after,
}, isMulti, multi);
