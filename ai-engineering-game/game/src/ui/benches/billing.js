// Billing plugin (S036): one ticket, one of five layouts by the case's fields (a review draw changes the kind with the seed).
// type: tap-pick the ticket, drop it in a till. commission, avoided: dials. phone: tap-pick the rounding wheel, drop it before or after the adder.
// threshold: tap-pick the marker, drop it on a zone of the gauge. Every control carries data-ga-action (interface: ui/benches/index.js).
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, buildAnswer, consequence } from '../../engine/families/billing.js';

const NS = 'http://www.w3.org/2000/svg';
const MAX_DIAL = 400; // bills run to $300 in the draws
const TILLS = ['percentage_based_one_time', 'fixed_fee', 'prepayment'];
const SLOTS = ['before', 'after'];
const ZONES = ['decline', 'undefined_needs_rule', 'refundable']; // left to right on the gauge
const DROPS = { type: TILLS, phone: SLOTS, threshold: ZONES };
const PIECE = { type: 'ticket', phone: 'wheel', threshold: 'marker' };
const FIELD = { type: 'billingType', phone: 'rounding', threshold: 'mode' };
const WHOLE = [-10, -1, 1, 10];
const DIALS = { commission: [['savingsUSD', WHOLE], ['commissionUSD', [-10, -1, -0.1, 0.1, 1, 10]]], avoided: [['countedSavingsUSD', WHOLE]] };

// Same split as the engine: one kind per case, by its fields.
export const kindOf = (c) => ('taskKind' in c ? 'type' : 'oldMonthlyUSD' in c ? 'commission' : 'currentUSD' in c ? 'avoided' : 'minutes' in c ? 'phone' : 'threshold');

// build = one entry per engine field, null until the player places it (0 is a real answer). `held` = {tool} while the piece is in hand.
const init = () => ({ billingType: null, savingsUSD: null, commissionUSD: null, countedSavingsUSD: null, rounding: null, mode: null });
const engineBuild = ({ build }) => Object.fromEntries(Object.entries(build).filter(([, v]) => v !== null));

function legal({ case: c, held }) {
  const k = kindOf(c);
  if (DIALS[k]) return DIALS[k].flatMap(([f, steps]) => steps.map((n) => ({ id: `dial:${f}:${n}` })));
  return held ? [...DROPS[k].map((v) => ({ id: `put:${v}` })), { id: 'cancel' }] : [{ id: 'pick:piece' }];
}

function act(ctx, id) {
  const [verb, a, n] = id.split(':');
  const { build: b } = ctx;
  const k = kindOf(ctx.case);
  if (verb === 'dial') {
    const next = Math.min(MAX_DIAL, Math.max(0, Math.round(((b[a] ?? 0) + Number(n)) * 100) / 100));
    const same = next === b[a];
    b[a] = next;
    return same ? 'same' : true;
  }
  if (verb === 'pick') ctx.held = { tool: PIECE[k] };
  else if (verb === 'cancel') ctx.held = null;
  else if (verb === 'put' && ctx.held) {
    const same = b[FIELD[k]] === a;
    b[FIELD[k]] = a;
    ctx.held = null;
    return same ? 'same' : true;
  } else if (verb !== 'put') return false;
  return 'same'; // pick, cancel (and a drop with nothing in hand): the arrangement is unchanged, the probe slip stays
}

// K26 or K27 tags of a commit, and of a dial or drop as it would sit once placed. Pick and cancel carry none.
function tags(ctx, id) {
  const verb = id.split(':')[0];
  if (verb === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (verb !== 'dial' && verb !== 'put') return [];
  const next = { case: ctx.case, build: structuredClone(ctx.build), held: ctx.held };
  act(next, id);
  return ctx.fam.actionTags(ctx.case, engineBuild(next));
}

const money = (v) => (v == null ? t('bill.unset') : `$${Number.isInteger(v) ? v : v.toFixed(2)}`);
const gap = (v) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0'); // signed points to a line
// The gauge names the outer zones by mode and the middle one by its range: the book's word for the mode (Undefined) is only the ruling's.
const band = (v) => t(v === 'undefined_needs_rule' ? 'bill.band.between' : `bill.zone.${v}`);
const SHOW = {
  billingType: (v) => (v ? t(`bill.till.${v}`) : t('bill.unset')),
  savingsUSD: money,
  commissionUSD: money,
  countedSavingsUSD: money,
  chargedUSD: money,
  rounding: (v) => (v ? t(`bill.slot.${v}`) : t('bill.unset')),
  mode: (v) => (v ? t(`bill.zone.${v}`) : t('bill.unset')),
};

function probeLines(c, k) {
  const kind = kindOf(c);
  if (kind === 'type') return [t(`bill.probe.print.${k.print}`), t('bill.probe.charge', { charge: money(k.chargeUSD) })];
  if (kind === 'commission') return [t('bill.probe.commission', { savings: money(k.savingsUSD), commission: money(k.commissionUSD) })];
  if (kind === 'avoided') return [t(`bill.probe.clause.${k.preAgreedDefinition}`)];
  if (kind === 'phone') return [t('bill.probe.phone', { where: t(`bill.slot.${k.rounding}`).toLowerCase(), exact: money(k.exactUSD), printed: money(k.printedUSD) })];
  return [t('bill.probe.threshold', { pct: k.likelihoodPercent, gap60: gap(k.gapToRefundableLine), gap30: gap(k.gapToDeclineLine) })];
}

// Probe slip (`left` null): only what the chosen till, dial or zone prints. Ruling (`left` an array): each asked field right or wrong with its K rule.
export function effects({ case: c, build }, cons, left = null) {
  if (left === null) return cons ? probeLines(c, cons) : [];
  const eb = engineBuild({ build });
  const { fields, answer } = check(c, eb);
  const placed = buildAnswer(c, eb);
  const kind = kindOf(c);
  const rule = c.rules?.[0] ?? (kind === 'threshold' ? 'K27' : 'K26');
  const lines = Object.keys(fields).map((f) => t(fields[f] ? 'bill.right' : placed[f] === undefined ? 'bill.wrongUnset' : 'bill.wrong', { field: t(`bill.f.${f}`), rule, set: SHOW[f](placed[f]), key: SHOW[f](answer[f]) }));
  if (kind === 'phone') lines.push(t('bill.phone.note', { exact: money(answer.exactUSD), each: money(answer.wrongPerCallRoundingUSD) }));
  return lines;
}

export default {
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: 1, // route bench: one probe, always below the number of targets
  effects,
  after: (root, game) => after(root, game),
};

const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'bl-ico');
  svg.innerHTML = markup;
  return svg;
};
const ICONS = {
  percentage_based_one_time: '<circle cx="7" cy="7" r="3"/><circle cx="17" cy="17" r="3"/><path d="M19 5 5 19"/>',
  fixed_fee: '<rect x="3" y="7" width="18" height="10" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
  prepayment: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  decline: '<path d="M6 6l12 12M18 6 6 18"/>',
  undefined_needs_rule: '<path d="M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 18v.5"/>',
  refundable: '<path d="M5 12l5 5 9-10"/>',
  wheel: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16M4 12h16"/>',
};

const keep = { id: null, cap: 0, focus: null, wired: false };

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const k = kindOf(c);
  const cons = s.probe?.consequence ?? null;
  const canProbe = consequence(c, engineBuild({ build: b })) !== null && game.legal().some((a) => a.id === 'probe');
  const pct = (x) => Math.round(x * 100);

  const facts = {
    type: t(`bill.task.${c.taskKind}`),
    commission: t('bill.facts.commission', { old: c.oldMonthlyUSD, now: c.newMonthlyUSD, pct: pct(c.rate), basis: c.basis }),
    avoided: t('bill.facts.avoided', { now: c.currentUSD, later: c.possibleFutureUSD, clause: t(c.preAgreedDefinition ? 'bill.yes' : 'bill.no') }),
    phone: t('bill.facts.phone', { rate: c.usdPerMinute }),
    threshold: t('bill.facts.threshold', { pct: pct(c.successLikelihood) }),
  }[k];
  const ticket = h('section.bl-ticket', { 'aria-label': t('bill.ticket') },
    h('h3.bl-cap', null, t('bill.ticket')),
    h('p.bl-facts', null, h('b', null, facts))); // the question itself is on the customer slip above

  // the piece in hand: the ticket, the rounding wheel or the marker
  const mine = held?.tool === PIECE[k];
  const where = k === 'type' ? b.billingType && t(`bill.till.${b.billingType}`) : k === 'phone' ? b.rounding && t(`bill.slot.${b.rounding}`) : b.mode && band(b.mode);
  const piece = () => h('button.bl-piece', { type: 'button', 'data-bl': 'piece', 'data-ga-action': mine ? 'cancel' : 'pick:piece', 'aria-pressed': String(mine), 'aria-label': `${t(`bill.piece.${PIECE[k]}`)}. ${where ? t('bill.at', { where }) : t('bill.free')}` },
    h('span.bl-token', { 'aria-hidden': 'true' }), t(`bill.piece.${PIECE[k]}`),
    h('small', null, where ? t('bill.at', { where }) : t('bill.free')));
  const drop = (v, cls, label, ...more) => h(`button.${cls}`, { type: 'button', 'data-bl': `drop-${v}`, 'data-ga-action': held ? `put:${v}` : null, disabled: !held, 'aria-pressed': String(b[FIELD[k]] === v), 'aria-label': label }, ...more);
  const here = (v) => (b[FIELD[k]] === v ? h('span.bl-here', null, t('bill.here')) : null);

  const dial = ([f, steps]) => h(`div.bl-dial${steps.length > 4 ? '.wide' : ''}`, { role: 'group', 'aria-label': t(`bill.f.${f}`) },
    h('span.bl-dlabel', null, t(`bill.f.${f}`)),
    h('div.bl-dialrow', null,
      h('output.bl-read', { 'aria-label': b[f] === null ? t('bill.unset') : null }, b[f] === null ? '–' : money(b[f])),
      ...steps.map((n) => h('button.bl-step', { type: 'button', 'data-bl': `dial-${f}-${n}`, 'data-ga-action': `dial:${f}:${n}`, 'aria-label': t(n < 0 ? 'bill.minus' : 'bill.plus', { dial: t(`bill.f.${f}`), n: Math.abs(n) }) }, `${n < 0 ? '−' : '+'}${Math.abs(n)}`))));

  let work;
  if (DIALS[k]) work = h('div.bl-dials', null, ...DIALS[k].map(dial));
  else if (k === 'type') {
    work = h('div.bl-work', null, piece(), h('div.bl-tills', null, ...TILLS.map((v) => drop(v, 'bl-till', `${t(`bill.till.${v}`)}${b.billingType === v ? `. ${t('bill.here')}` : ''}`, icon(ICONS[v]), h('b', null, t(`bill.till.${v}`)), here(v)))));
  } else if (k === 'phone') {
    const slot = (v) => drop(v, 'bl-slot', `${t(`bill.slot.${v}`)}${b.rounding === v ? `. ${t('bill.here')}` : ''}`, h('small', null, t(`bill.slot.${v}`)), b.rounding === v ? h('b', null, icon(ICONS.wheel), t('bill.piece.wheel')) : h('b', null, '–'));
    work = h('div.bl-work', null, piece(), h('div.bl-flow', null,
      h('ol.bl-calls', { 'aria-label': t('bill.calls') }, ...c.minutes.map((m, i) => h('li', null, t('bill.call', { n: i + 1, m })))),
      slot('before'), h('div.bl-adder', null, t('bill.adder')), slot('after')));
  } else {
    work = h('div.bl-work', null, piece(), h('div.bl-gauge', { role: 'group', 'aria-label': t('bill.gauge', { n: pct(c.successLikelihood) }) },
      h('div.bl-zones', null, ...ZONES.map((v) => drop(v, `bl-zone.${v}`, `${band(v)}${b.mode === v ? `. ${t('bill.here')}` : ''}`, icon(ICONS[v]), h('b', null, band(v)), here(v))),
        h('span.bl-needle', { 'data-p': String(pct(c.successLikelihood)), 'aria-hidden': 'true' }, h('b', null, `${pct(c.successLikelihood)}%`))),
      h('div.bl-ticks', { 'aria-hidden': 'true' }, h('span', null, '0%'), h('span', null, '30%'), h('span', null, h('i', null, '60%'), h('i', null, '100%')))));
  }

  const note = cons ? h('div.bl-probe', { role: 'status' }, ...effects({ case: c, build: b }, cons).map((x) => h('p', null, x))) : null;
  const probeBtn = h('button.bl-go.probe', { type: 'button', 'data-bl': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('bill.probe.none') }, t('bench.probe'));
  const hint = held
    ? h('p.hint.held.bl-hint', null, t(`bill.held.${held.tool}`), h('button.putdown', { type: 'button', 'data-bl': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint.bl-hint', null, t(`bill.hint.${k}`));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.bl', null, ticket, h('div.bl-main', null, work, h('div.bl-probebar', null, probeBtn, note))),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk: keep the capsule's scroll, put the gauge needle at the case's likelihood (CSSOM, no style attribute), and give focus back.
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.bl');
  if (!cap || s.phase !== 'bench') return;
  cap.querySelectorAll('.bl-needle').forEach((n) => { n.style.left = `${n.dataset.p}%`; });
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.bl [data-bl]')?.dataset.bl ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) {
    const el = cap.querySelector(`[data-bl="${keep.focus}"]`);
    if (el && !el.disabled) el.focus({ preventScroll: true });
  }
}
