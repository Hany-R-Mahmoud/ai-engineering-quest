import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check } from '../../engine/families/retrieval-pr.js';

const fields = {
  tp: 'True positives (TP)',
  fp: 'False positives (FP)',
  fn: 'False negatives (FN)',
  precision: 'Precision',
  recall: 'Recall',
};
const ratios = ['0', '1/3', '1/2', '2/3', '1', 'na'];
const init = () => ({});

function options(c, field) {
  return field === 'precision' || field === 'recall'
    ? ratios
    : Array.from({ length: c.records.length + 1 }, (_, i) => i);
}

const actionId = (field, value) => `measure:${field}:${value}`;

function legal(ctx) {
  return Object.keys(fields).flatMap((field) => options(ctx.case, field)
    .map((value) => ({ id: actionId(field, value) })));
}

function act(ctx, action) {
  const [kind, field] = action.split(':');
  if (kind !== 'measure' || !Object.hasOwn(fields, field)) return false;
  const value = options(ctx.case, field).find((option) => actionId(field, option) === action);
  if (value === undefined) return false;
  if (ctx.build[field] === value) return 'same';
  ctx.build[field] = value;
  return true;
}

function desk(game) {
  const { case: c, build } = game.state;
  const titles = new Map(c.records.map(({ id, title }) => [id, title]));
  const record = (id) => h('li', null, `${id} · ${titles.get(id)}`);
  return h('section.desk.rpr-desk', { 'aria-label': c.catalogue },
    h('div.capsule.rpr-capsule', null,
      h('h3', null, c.catalogue),
      h('p', null, `Query: “${c.query}”`),
      h('div.rpr-lists', null,
        h('section', null, h('h4', null, 'Retrieved records, in rank order'),
          c.retrieved.length ? h('ol', null, ...c.retrieved.map(record)) : h('p', null, 'No records retrieved.')),
        h('section', null, h('h4', null, 'Relevant records, marked by the librarian'),
          h('ul', null, ...c.relevant.map(record)))),
      ...Object.entries(fields).map(([field, label]) =>
        h('fieldset.rpr-field', null, h('legend', null, label),
          h('div.rpr-choices', null, ...options(c, field).map((value) =>
            h('button.rpr-choice', {
              type: 'button',
              'data-ga-action': actionId(field, value),
              'aria-pressed': String(build[field] === value),
            }, value === 'na' ? 'N/A' : String(value))))))),
    h('button.lever', {
      type: 'button',
      'data-ga-action': 'send',
      disabled: Object.keys(fields).some((field) => !Object.hasOwn(build, field)),
    },
    h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
    h('span.lbl', null, t('bench.send'))));
}

// Native keyboard clicks have detail 0. Restore the choice after the desk redraws.
const keyboardChoice = new WeakMap();
function after(root, game) {
  const desk = root.querySelector('.rpr-desk');
  const last = keyboardChoice.get(game);
  keyboardChoice.delete(game);
  if (!desk || game.state.phase !== 'bench') return;
  if (last && last.case === game.state.case && desk.ownerDocument.activeElement === desk.ownerDocument.body) {
    [...desk.querySelectorAll('.rpr-choice')].find((btn) => btn.dataset.gaAction === last.action)?.focus({ preventScroll: true });
  }
  desk.addEventListener('click', (event) => {
    const choice = event.target.closest('.rpr-choice');
    if (choice && event.detail === 0) keyboardChoice.set(game, { case: game.state.case, action: choice.dataset.gaAction });
  });
}

export default {
  init,
  legal,
  act,
  tags: (ctx, id) => id === 'send'
    ? ctx.case.rules.map((rule) => `${rule}:${check(ctx.case, ctx.build).ok ? 'follow' : 'violate'}`)
    : [],
  engineBuild: ({ build }) => build,
  desk,
  maxProbes: 0,
  effects: (_ctx, _consequence, _left, ruling) => ruling.corrections,
  after,
};
