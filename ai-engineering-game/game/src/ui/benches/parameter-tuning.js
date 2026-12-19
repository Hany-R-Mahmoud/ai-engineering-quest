import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, rulesOf } from '../../engine/families/parameter-tuning.js';

// Shared with the spatial-fit bench: number and band wording, and keyboard focus that survives the full re-render after each move.
export const num = (value) => String(Number(value.toFixed(3)));
// Ids and measure names read as plain words: dashes, underscores and camelCase become spaces.
export const readable = (id) => String(id).replace(/[-_]/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').split(' ')
  .map((w) => (/^[A-Z\d]+$/.test(w) ? w : w.toLowerCase())).join(' ');
// What the player reads for a control, piece, fixture or item: the case's own label, else its id as words.
export const nameOf = (x) => x.label ?? x.name ?? readable(x.id);
export const nameIn = (list, id) => nameOf(list.find((x) => x.id === id) ?? { id });
export const bandText = ([lower, upper]) => {
  if (lower !== null && lower === upper) return t('bench.pt.exactly', { n: num(lower) });
  if (lower === null) return t('bench.pt.atMost', { n: num(upper) });
  return upper === null ? t('bench.pt.atLeast', { n: num(lower) }) : t('bench.pt.range', { lower: num(lower), upper: num(upper) });
};
// `list` is the case's fixtures (parameter-tuning) or checks (spatial-fit): the readings name them by their display label.
export const readingLine = (list) => ({ fixture, id, measure, value, band, ok }) => t('bench.pt.reading', {
  name: nameIn(list, fixture ?? id), measure: readable(measure), value: num(value), band: bandText(band), state: t(ok ? 'bench.pt.inside' : 'bench.pt.outside'),
});

let last = null;
export function keepFocus(root, game, deskSelector, liveSelector) {
  const desk = root.querySelector(deskSelector);
  const key = last;
  last = null;
  if (!desk) return;
  if (key?.case === game.state.case && desk.ownerDocument.activeElement === desk.ownerDocument.body) {
    const target = key.action.startsWith('pick:') && game.state.held
      ? desk.querySelector(liveSelector)
      : desk.querySelector(`[data-hold="${key.held ?? key.action.slice(5)}"]`);
    target?.focus();
  }
  desk.addEventListener('keydown', (event) => {
    const action = event.target.dataset?.gaAction;
    if ((event.key === 'Enter' || event.key === ' ') && action) last = { case: game.state.case, action, held: game.state.held };
  });
}

const stop = (control, tick) => `set:${control}:${tick}`;

function legal(ctx) {
  const { held } = ctx;
  return [
    ...ctx.case.controls.map(({ id }) => ({ id: held === id ? 'cancel' : `pick:${id}` })),
    ...(held ? ctx.case.controls.find(({ id }) => id === held).ticks.map((tick) => ({ id: stop(held, tick) })) : []),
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
  const [, control, tick] = action.split(':');
  const changed = ctx.build.settings[control] !== Number(tick);
  ctx.build.settings[control] = Number(tick);
  ctx.held = null;
  return changed || 'same';
}

function desk(game) {
  const { case: c, build, held, probe } = game.state;
  const complete = c.controls.every(({ id }) => build.settings[id] !== undefined);
  const canProbe = game.legal().some(({ id }) => id === 'probe');
  const { budget } = c;
  const used = budget ? Object.entries(budget.costs).reduce((sum, [id, cost]) => sum + (build.settings[id] ?? 0) * cost, 0) : 0;
  const knob = (id) => h('button.pt-knob', {
    type: 'button', 'data-hold': id, 'data-ga-action': held === id ? 'cancel' : `pick:${id}`, 'aria-pressed': String(held === id),
  }, nameIn(c.controls, id));
  const row = ({ id, ticks }) => h('section.pt-row', { 'aria-label': nameIn(c.controls, id) },
    h('h3.pt-name', null, nameIn(c.controls, id), budget?.costs[id] ? h('small', null, ` ${t('bench.pt.perStep', { cost: num(budget.costs[id]), unit: budget.unit })}`) : null),
    h('div.pt-rail', null,
      build.settings[id] === undefined ? h('div.pt-park', null, knob(id)) : null,
      ...ticks.map((tick) => h('div.pt-slot', null,
        h('button.pt-stop', {
          type: 'button', disabled: held !== id, 'data-ga-action': held === id ? stop(id, tick) : null,
        }, num(tick), budget?.costs[id] ? h('small', null, t('bench.pt.stopCost', { cost: num(tick * budget.costs[id]), unit: budget.unit })) : null),
        build.settings[id] === tick ? knob(id) : null))));
  const lines = probe?.consequence ? probe.consequence.readings.map(readingLine(c.fixtures)) : [];
  const slip = probe?.consequence || probe?.refused
    ? h('div.probeslip', { role: 'status' }, h('small', null, t('bench.probeTitle')),
      h('ul', null, ...(probe.refused ? [h('li', null, t('bench.pt.refused'))] : lines.map((line) => h('li', null, line)))))
    : null;
  return h('section.desk.pt-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.pt-capsule', null,
      h('div.pt-top', null,
        h('ul.pt-bands', { 'aria-label': t('bench.pt.targets') }, ...c.fixtures.flatMap((fixture) => Object.entries(fixture.bands).map(([measure, band]) =>
          h('li', null, t('bench.pt.target', { name: nameOf(fixture), measure: readable(measure), band: bandText(band) }))))),
        h('button.pt-probe', { type: 'button', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe }, t('bench.probe'))),
      budget ? h('div.pt-budget', null,
        h('meter', { min: 0, max: Math.max(budget.cap, used), high: budget.cap, optimum: 0, value: used, 'aria-label': t('bench.pt.budgetUsed') }),
        h('span', null, t(used > budget.cap ? 'bench.pt.budgetOver' : 'bench.pt.budget', { used: num(used), cap: num(budget.cap), unit: budget.unit }))) : null,
      ...c.controls.map(row)),
    h('p.hint', null, t(held ? 'bench.pt.hintHeld' : 'bench.pt.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !complete },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))),
    slip);
}

function effects(ctx, consequence, left, ruling) {
  if (!left.length) {
    return Object.entries(ruling.measures).map(([fixture, measures]) => t('bench.pt.measured', {
      name: nameIn(ctx.case.fixtures, fixture),
      list: Object.entries(measures).map(([name, value]) => `${readable(name)} ${num(value)}`).join(', '),
    }));
  }
  return [
    ...left.map((item) => (item.kind === 'budget'
      ? t('bench.pt.overBudget', { used: num(item.used), cap: num(item.cap), unit: item.unit })
      : readingLine(ctx.case.fixtures)(item))),
    ...(ruling.misconception ? [t('bench.mistake', { mistake: ruling.misconception })] : []),
  ];
}

export default {
  init: () => ({ settings: {} }),
  legal,
  act,
  tags: (ctx, id) => (id === 'send' ? rulesOf(ctx.case).map((rule) => `${rule}:${check(ctx.case, ctx.build).ok ? 'follow' : 'violate'}`) : []),
  engineBuild: ({ build }) => build,
  maxProbes: 1,
  rulingAnswer: (result) => result,
  effects,
  desk,
  after: (root, game) => keepFocus(root, game, '.pt-desk', '.pt-stop:not(:disabled)'),
};
