// Status-bar plugin, part b (S061 status-cost, K38): a tape with the old status spot and the tail, a pivot, two cost dials.
// Tap-pick the new status chip, then tap the old spot (replace), the tail (append) or the pivot (same cost); set both costs on the dials by +/- steps.
// Imported by status-bar.js, which dispatches here when the case has no `events` and no `status`. Every control carries data-ga-action.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, buildAnswer, consequence } from '../../engine/families/status-bar.js';

const NS = 'http://www.w3.org/2000/svg';
const MAX_COST = 300000; // the draws top out near 220,000 (S 1,000, N 30, alpha 0.5)
const UNITS = [10000, 1000, 100, 10, 1, 0.05]; // alpha is on a 0.05 grid, so both costs are too: 0.05 is the finest step
const SHORT = { 10000: '10k', 1000: '1k' };
const LANES = ['replace', 'append', 'equal'];
const DIALS = ['replaceCost', 'appendCost'];
const fmt = (v) => (v == null ? '–' : v.toLocaleString('en-US', { maximumFractionDigits: 2 }));

// build = {cheaper, replaceCost, appendCost}, each null until placed (0 is a real answer: R = 0 makes replacing free). `held` = {tool: 'chip'}.
export const init = () => ({ cheaper: null, replaceCost: null, appendCost: null });
export const engineBuild = ({ build }) => Object.fromEntries(Object.entries(build).filter(([, v]) => v !== null));

export function legal({ held }) {
  const dials = DIALS.flatMap((f) => UNITS.flatMap((n) => [-n, n].map((d) => ({ id: `dial:${f}:${d}` }))));
  return held ? [...LANES.map((v) => ({ id: `put:${v}` })), { id: 'cancel' }, ...dials] : [{ id: 'pick:chip' }, ...dials];
}

export function act(ctx, id) {
  const [verb, a, n] = id.split(':');
  const { build: b } = ctx;
  if (verb === 'dial') {
    const next = Math.min(MAX_COST, Math.max(0, Math.round(((b[a] ?? 0) + Number(n)) * 100) / 100));
    const same = next === b[a];
    b[a] = next;
    return same ? 'same' : true;
  }
  if (verb === 'pick') ctx.held = { tool: 'chip' };
  else if (verb === 'cancel') ctx.held = null;
  else if (verb === 'put' && ctx.held) {
    const same = b.cheaper === a;
    b.cheaper = a;
    ctx.held = null;
    return same ? 'same' : true;
  } else if (verb !== 'put') return false;
  return 'same'; // pick, cancel (and a drop with nothing in hand): the arrangement is unchanged, the probe slip stays
}

// K38 tags of a commit, and of a drop or dial as it would sit once placed. Pick and cancel carry none.
export function tags(ctx, id) {
  const verb = id.split(':')[0];
  if (verb === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (verb !== 'dial' && verb !== 'put') return [];
  const next = { case: ctx.case, build: structuredClone(ctx.build), held: ctx.held };
  act(next, id);
  return ctx.fam.actionTags(ctx.case, engineBuild(next));
}

const SHOW = {
  replaceCost: fmt,
  appendCost: fmt,
  cheaper: (v) => (v ? t(`stat.cost.lane.${v}`) : t('stat.unset')),
};

// Probe slip (`left` null): the till of the lane the chip sits in. Ruling (`left` an array): each field right or wrong with its K rule.
export function effects({ case: c, build }, cons, left = null) {
  if (left === null) return cons ? [t('stat.cost.probe', { lane: t(`stat.cost.lane.${cons.lane}`).toLowerCase(), cost: fmt(cons.cost) })] : [];
  const eb = engineBuild({ build });
  const { fields, answer } = check(c, eb);
  const placed = buildAnswer(c, eb);
  const rule = c.rules?.[0] ?? 'K38';
  return Object.keys(fields).map((f) => t(fields[f] ? 'stat.cost.right' : placed[f] == null ? 'stat.cost.wrongUnset' : 'stat.cost.wrong', { field: t(`stat.cost.f.${f}`), rule, set: SHOW[f](placed[f]), key: SHOW[f](answer[f]) }));
}

const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'st-ico');
  svg.innerHTML = markup;
  return svg;
};
const PIVOT = '<path d="M12 4 4 19h16z"/><path d="M5 19h14"/>';

export function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const cons = s.probe?.consequence ?? null;
  const canProbe = consequence(c, engineBuild({ build: b })) !== null && game.legal().some((a) => a.id === 'probe');

  const ticket = h('section.st-ticket', { 'aria-label': t('stat.ticket') },
    h('h3.st-cap', null, t('stat.ticket')),
    h('p.sc-fact', null, t('stat.cost.s'), h('b', null, fmt(c.statusTokens))),
    h('p.sc-fact', null, t('stat.cost.n'), h('b', null, fmt(c.injections))),
    h('p.sc-fact', null, t('stat.cost.alpha'), h('b', null, `×${c.cachedPriceFactor}`)),
    h('p.sc-fact', null, t('stat.cost.r'), h('b', null, fmt(c.cachedSuffixTokens))),
    h('p.sc-unit', null, t('stat.cost.unit')));

  const mine = Boolean(held);
  const where = b.cheaper ? t(`stat.cost.at.${b.cheaper}`) : t('stat.cost.free');
  const chip = h('button.sc-chip', { type: 'button', 'data-st': 'chip', 'data-ga-action': mine ? 'cancel' : 'pick:chip', 'aria-pressed': String(mine), 'aria-label': `${t('stat.cost.chip')}. ${where}` },
    h('span.st-token', { 'aria-hidden': 'true' }), t('stat.cost.chip'), h('small', null, where));

  const drop = (v, cls, ...kids) => h(`button.sc-drop.${cls}`, { type: 'button', 'data-st': `drop-${v}`, 'data-ga-action': held ? `put:${v}` : null, disabled: !held, 'aria-pressed': String(b.cheaper === v), 'aria-label': `${t(`stat.cost.drop.${v}`)}${b.cheaper === v ? `. ${t('stat.here')}` : ''}` }, ...kids);
  const here = (v) => (b.cheaper === v ? h('span.st-here', null, t('stat.here')) : null);
  const tape = h('div.sc-tape', { role: 'group', 'aria-label': t('stat.cost.tape') },
    h('div.sc-seg.task', null, t('stat.cost.task')),
    drop('replace', 'spot', h('b', null, t(b.cheaper === 'replace' ? 'stat.cost.new' : 'stat.cost.old')), h('small', null, t('stat.cost.spot')), here('replace')),
    h('div.sc-seg.cached', null, t('stat.cost.cached', { n: fmt(c.cachedSuffixTokens) })),
    drop('append', 'tail', h('b', null, b.cheaper === 'append' ? t('stat.cost.new') : '–'), h('small', null, t('stat.cost.tail')), here('append')));
  const pivot = drop('equal', 'pivot', icon(PIVOT), h('b', null, t('stat.cost.pivot')), here('equal'));

  const step = (f, n) => h(`button.sc-step.${n < 0 ? 'minus' : 'plus'}`, { type: 'button', 'data-st': `dial-${f}-${n}`, 'data-ga-action': `dial:${f}:${n}`, 'aria-label': t(n < 0 ? 'stat.cost.minus' : 'stat.cost.plus', { dial: t(`stat.cost.f.${f}`), n: fmt(Math.abs(n)) }) },
    `${n < 0 ? '−' : '+'}${SHORT[Math.abs(n)] ?? Math.abs(n)}`);
  const dial = (f) => h('div.sc-dial', { role: 'group', 'aria-label': t(`stat.cost.f.${f}`) },
    h('div.sc-dtop', null, h('span.sc-dlabel', null, t(`stat.cost.f.${f}`)), h('output.sc-read', { 'aria-label': b[f] === null ? t('stat.unset') : null }, fmt(b[f]))),
    h('div.sc-steps', null, ...UNITS.map((n) => step(f, -n)), ...UNITS.map((n) => step(f, n))));

  const note = cons ? h('div.st-note', { role: 'status' }, ...effects({ case: c, build: b }, cons).map((x) => h('p', null, x))) : null;
  const probeBar = h('div.st-probebar', null, h('button.st-go.probe', { type: 'button', 'data-st': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('stat.cost.probe.none') }, t('bench.probe')), note);
  const hint = held
    ? h('p.sc-hint.held', null, t('stat.cost.held'), h('button.sc-cancel', { type: 'button', 'data-st': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.sc-hint', null, t('stat.hint.cost')); // inside the capsule: the shared `.hint` slot is absolutely placed

  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.st.sc', null, ticket, h('div.st-main', null, hint, h('div.sc-tools', null, chip, pivot), tape, h('div.sc-dials', null, ...DIALS.map(dial)), probeBar)),
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}
