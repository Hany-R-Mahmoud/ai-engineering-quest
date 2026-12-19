// status-bar, mode "attribution": deduplicate receipts once by id, then attribute each kept receipt per dimension (or mark it unattributed).
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, solve } from '../../engine/families/status-bar.js';
import { keepDesk } from './keep-desk.js';
import { mistakeLine } from './mode-plugin.js';
import { readable } from './parameter-tuning.js';

const keep = keepDesk('.mb-capsule', 'mb');
const KEEP = 'keep';
const DUP = 'dup';
const UNATTR = 'u~unattributed';
const valBay = (v) => `v~${v}`;
const dimValues = (c, dim) => [...new Set(c.receipts.map((r) => r[dim]).filter((v) => v != null))];

function keptIndices(c, place) {
  return c.receipts.flatMap((_, i) => (place[`r~${i}`] === KEEP ? [i] : []));
}

function sections(c, build) {
  const { place } = build;
  if (!c.receipts.length) return [];
  const kept = keptIndices(c, place);
  const receiptSec = {
    key: 'receipts',
    title: t('bench.attr.receiptsTitle'),
    dense: true,
    chips: c.receipts.map((r, i) => {
      const tags = c.dimensions.map((d) => `${readable(d)}: ${r[d] == null ? t('bench.attr.missing') : readable(r[d])}`);
      return { id: `r~${i}`, label: `${readable(r.id)} · ${r.amount}`, lines: tags };
    }),
    bays: [
      { id: KEEP, label: t('bench.attr.bay.keep'), hint: t('bench.attr.bayHint.keep') },
      { id: DUP, label: t('bench.attr.bay.dup'), hint: t('bench.attr.bayHint.dup') },
    ],
    where: (id) => (place[id] ? [place[id]] : []),
  };
  const dimSecs = c.dimensions.map((dim) => ({
    key: `dim-${dim}`,
    title: t('bench.attr.dimTitle', { dim: readable(dim) }),
    dense: true,
    chips: kept.map((i) => {
      const r = c.receipts[i];
      return {
        id: `d~${dim}~${i}`,
        label: `${readable(r.id)} · ${r.amount}`,
        lines: [r[dim] == null ? t('bench.attr.noTag', { dim: readable(dim) }) : `${readable(dim)}: ${readable(r[dim])}`],
      };
    }),
    bays: [
      ...dimValues(c, dim).map((v) => ({ id: valBay(v), label: readable(v), hint: null })),
      { id: UNATTR, label: t('bench.attr.bay.unattributed'), hint: t('bench.attr.bayHint.unattributed') },
    ],
    where: (id) => (place[id] ? [place[id]] : []),
  }));
  return [receiptSec, ...dimSecs];
}

function engineBuild({ case: c, build }) {
  const { place, emptyTotal } = build;
  const totals = Object.fromEntries(c.dimensions.map((d) => [d, {}]));
  const unattributed = Object.fromEntries(c.dimensions.map((d) => [d, 0]));
  const untagged = Object.fromEntries(c.dimensions.map((d) => [d, []]));
  if (!c.receipts.length) {
    return { total: emptyTotal, totals, unattributed, untagged, meta: { ready: emptyTotal !== null, rows: { total: emptyTotal === 0 } } };
  }
  const seen = new Set();
  const rows = {};
  c.receipts.forEach((r, i) => {
    const first = !seen.has(r.id);
    seen.add(r.id);
    rows[`r~${i}`] = place[`r~${i}`] === (first ? KEEP : DUP);
    for (const dim of c.dimensions) {
      if (!first) continue;
      const want = r[dim] == null ? UNATTR : valBay(r[dim]);
      rows[`d~${dim}~${i}`] = place[`d~${dim}~${i}`] === want;
    }
  });
  const kept = keptIndices(c, place);
  const total = kept.reduce((s, i) => s + c.receipts[i].amount, 0);
  for (const dim of c.dimensions) {
    for (const i of kept) {
      const r = c.receipts[i];
      const bay = place[`d~${dim}~${i}`];
      if (!bay) continue;
      if (bay === UNATTR) {
        unattributed[dim] += r.amount;
        untagged[dim].push(r.id);
      } else if (bay.startsWith('v~')) {
        const tag = bay.slice(2);
        totals[dim][tag] = (totals[dim][tag] ?? 0) + r.amount;
      }
    }
  }
  const ready = sections(c, build).every((s) => s.chips.every((x) => place[x.id]));
  return { total, totals, unattributed, untagged, meta: { ready, rows } };
}

const sectionOf = (c, build, chipId) => sections(c, build).find((s) => s.chips.some((x) => x.id === chipId));

function legal({ case: c, build, held }) {
  if (!c.receipts.length) return [-10, -1, 1, 10].map((d) => ({ id: `total:${d}` }));
  const all = sections(c, build);
  return [
    ...all.flatMap((s) => s.chips.map(({ id }) => ({ id: held === id ? 'cancel' : `pick:${id}` }))),
    ...(held ? (sectionOf(c, build, held)?.bays ?? []).map(({ id }) => ({ id: `bay:${id}` })) : []),
  ];
}

function act(ctx, action) {
  if (!legal(ctx).some((a) => a.id === action)) return false;
  const cut = action.indexOf(':');
  const [kind, arg] = cut < 0 ? [action, ''] : [action.slice(0, cut), action.slice(cut + 1)];
  const { build } = ctx;
  if (kind === 'total') {
    const next = Math.max(0, (build.emptyTotal ?? 0) + Number(arg));
    const same = build.emptyTotal === next;
    build.emptyTotal = next;
    return same ? 'same' : true;
  }
  if (kind === 'pick') ctx.held = arg;
  else if (kind === 'cancel') ctx.held = null;
  else if (kind === 'bay') {
    const id = ctx.held;
    const same = build.place[id] === arg;
    build.place[id] = arg;
    ctx.held = null;
    return same ? 'same' : true;
  }
  return 'same';
}

function effects({ case: c, build }, consequence, left, ruling) {
  const eb = engineBuild({ case: c, build });
  const { ok, answer } = check(c, eb);
  if (ok) return [t('bench.attr.right', { total: answer.total })];
  const lines = [];
  if (eb.total !== answer.total) lines.push(t('bench.attr.fix.total', { set: eb.total ?? t('bench.attr.unset'), key: answer.total }));
  for (const dim of c.dimensions.filter((d) => left.includes(d))) {
    const parts = Object.entries(answer.totals[dim]).map(([k, v]) => `${readable(k)} ${v}`).join(', ') || t('bench.attr.nothing');
    lines.push(t('bench.attr.fix.dim', { dim: readable(dim), parts, loose: answer.unattributed[dim] }));
  }
  return [...lines, ...mistakeLine(t, 'bench.mistake', ruling)];
}

function desk(game) {
  const { case: c, build, held } = game.state;
  const all = sections(c, build);
  const ready = c.receipts.length
    ? all.every((s) => s.chips.every((x) => build.place[x.id]))
    : build.emptyTotal !== null;
  const chip = (x) => h('button.mb-chip', {
    type: 'button', 'data-mb': `item-${x.id}`, 'data-ga-action': held === x.id ? 'cancel' : `pick:${x.id}`,
    'aria-pressed': String(held === x.id),
    'aria-label': t(held === x.id ? 'bench.bin.putDown' : 'bench.bin.pick', { what: [x.label, ...x.lines].join('. ') }),
  }, h('b', null, x.label), ...x.lines.map((line) => h('small', null, line)));
  const mine = held ? sectionOf(c, build, held) : null;
  const bay = (s, b) => {
    const live = mine?.key === s.key;
    return h('div.mb-bay', { 'data-mb': `bay-${b.id}` },
      h('button.mb-drop', {
        type: 'button', disabled: !live, 'data-ga-action': live ? `bay:${b.id}` : null, 'data-mb': `drop-${b.id}`,
        'aria-label': t('bench.bin.dropIn', { bay: b.label }),
      }, h('b', null, b.label), b.hint ? h('small', null, b.hint) : null),
      ...s.chips.filter((x) => s.where(x.id).includes(b.id)).map(chip));
  };
  const view = (s) => {
    const loose = s.chips.filter((x) => !s.where(x.id).length);
    return h(`section.mb-section${s.dense ? '.mb-dense' : ''}`, { 'data-mb-section': s.key },
      h('h3.mb-cap', null, s.title),
      loose.length ? h('div.mb-tray', { 'aria-label': t('bench.bin.tray') }, ...loose.map(chip)) : null,
      h('div.mb-bays', null, ...s.bays.map((b) => bay(s, b))));
  };
  const stepBtn = (d) => h('button.mb-step', { type: 'button', 'data-mb': `total-${d}`, 'data-ga-action': `total:${d}` }, d > 0 ? `+${d}` : String(d));
  const emptyDial = h('div.mb-dial', { role: 'group', 'aria-label': t('bench.attr.totalLabel') },
    h('span.mb-dlabel', null, t('bench.attr.totalLabel')),
    h('div.mb-dialrow', null, stepBtn(-10), stepBtn(-1), h('output.mb-read', null, build.emptyTotal === null ? '–' : String(build.emptyTotal)), stepBtn(1), stepBtn(10)));
  const totalShown = c.receipts.length ? keptIndices(c, build.place).reduce((s, i) => s + c.receipts[i].amount, 0) : (build.emptyTotal ?? 0);
  return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.mb-capsule', null,
      h('p.mb-brief', null, t('bench.attr.brief')),
      h('p.mb-brief', null, t('bench.attr.totalSoFar', { n: totalShown })),
      ...(c.receipts.length ? all.map(view) : [h('p.mb-none', null, t('bench.attr.empty')), emptyDial])),
    held
      ? h('p.hint.held', null, t('bench.bin.held'), h('button.putdown', { type: 'button', 'data-ga-action': 'cancel' }, t('bench.cancel')))
      : h('p.hint', null, c.receipts.length ? t('bench.bin.hint') : t('bench.attr.emptyHint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !ready },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

export default {
  init: () => ({ place: {}, emptyTotal: null }),
  legal,
  act,
  tags: (ctx, id) => (id === 'send' ? ctx.case.rules.map((r) => `${r}:${check(ctx.case, engineBuild(ctx)).ok ? 'follow' : 'violate'}`) : []),
  engineBuild,
  ask: () => t('bench.task.status-bar.attribution'),
  maxProbes: 0,
  effects,
  desk,
  after: (root, game) => keep(root, game),
};
