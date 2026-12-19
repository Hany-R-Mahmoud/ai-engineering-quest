import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, rulesOf } from '../../engine/families/spatial-fit.js';
import { bandText, keepFocus, nameIn, nameOf, num, readable, readingLine } from './parameter-tuning.js';

const put = (piece, tick) => `put:${piece}:${tick}`;
const TRAY = 'drop:tray';

function legal(ctx) {
  const { held } = ctx;
  const piece = ctx.case.pieces.find(({ id }) => id === held);
  return [
    ...ctx.case.pieces.map(({ id }) => ({ id: held === id ? 'cancel' : `pick:${id}` })),
    ...(piece ? [...Object.keys(piece.transforms).map((tick) => ({ id: put(held, tick) })), { id: TRAY }] : []),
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
  const { placements } = ctx.build;
  const before = placements[ctx.held];
  if (action === TRAY) delete placements[ctx.held];
  else placements[ctx.held] = action.split(':')[2];
  const changed = before !== placements[ctx.held];
  ctx.held = null;
  return changed || 'same';
}

function desk(game) {
  const { case: c, build, held, probe } = game.state;
  const { placements } = build;
  const canProbe = game.legal().some(({ id }) => id === 'probe');
  const complete = c.pieces.every(({ id, optional }) => optional || placements[id] !== undefined);
  const chip = (id) => h('button.sf-piece', {
    type: 'button', 'data-hold': id, 'data-ga-action': held === id ? 'cancel' : `pick:${id}`, 'aria-pressed': String(held === id),
  }, nameIn(c.pieces, id));
  const slot = (piece, tick) => h('div.sf-slot', null,
    h('button.sf-drop', {
      type: 'button', disabled: held !== piece.id, 'data-ga-action': held === piece.id ? put(piece.id, tick) : null,
    }, readable(tick)),
    placements[piece.id] === tick ? chip(piece.id) : null);
  const lines = probe?.consequence ? probe.consequence.readings.map(readingLine(c.checks)) : [];
  const slip = probe?.consequence || probe?.refused
    ? h('div.probeslip', { role: 'status' }, h('small', null, t('bench.probeTitle')),
      h('ul', null, ...(probe.refused ? [h('li', null, t('bench.sf.refused'))] : lines.map((line) => h('li', null, line)))))
    : null;
  return h('section.desk.sf-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.sf-capsule', null,
      h('div.sf-top', null,
        h('ul.sf-bands', { 'aria-label': t('bench.pt.targets') }, ...c.checks.map((check) => h('li', null, t('bench.sf.target', { name: nameOf(check), band: bandText(check.band) })))),
        h('button.sf-probe', { type: 'button', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe }, t('bench.probe'))),
      h('div.sf-tray', null,
        h('button.sf-drop.sf-drop-tray', { type: 'button', disabled: !held, 'data-ga-action': held ? TRAY : null }, t('bench.sf.tray')),
        ...c.pieces.filter(({ id }) => placements[id] === undefined).map(({ id }) => chip(id))),
      ...c.pieces.map((piece) => h('section.sf-row', { 'aria-label': nameOf(piece) },
        h('h3.sf-name', null, nameOf(piece), piece.optional ? h('small', null, ` ${t('bench.sf.optional')}`) : null),
        h('div.sf-rail', null, ...Object.keys(piece.transforms).map((tick) => slot(piece, tick)))))),
    h('p.hint', null, t(held ? 'bench.sf.hintHeld' : 'bench.sf.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !complete },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))),
    slip);
}

function effects(ctx, consequence, left, ruling) {
  if (!left.length) return Object.entries(ruling.measures).map(([id, value]) => t('bench.sf.measured', { name: nameIn(ctx.case.checks, id), value: num(value) }));
  return [
    ...left.map(readingLine(ctx.case.checks)),
    ...(ruling.misconception ? [t('bench.mistake', { mistake: ruling.misconception })] : []),
  ];
}

export default {
  init: () => ({ placements: {} }),
  legal,
  act,
  tags: (ctx, id) => (id === 'send' ? rulesOf(ctx.case).map((rule) => `${rule}:${check(ctx.case, ctx.build).ok ? 'follow' : 'violate'}`) : []),
  engineBuild: ({ build }) => build,
  maxProbes: 1,
  rulingAnswer: (result) => result,
  effects,
  desk,
  after: (root, game) => keepFocus(root, game, '.sf-desk', '.sf-drop:not(:disabled)'),
};
