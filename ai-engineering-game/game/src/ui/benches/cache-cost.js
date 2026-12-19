// Cache-cost plugin (S023): requests on a time rail, three wax stamps (write, read, plain), a till that the probe reads.
// Moves: tap-pick a stamp, tap a request to put it there (the stamp stays in hand for the next one); with an empty hand a tap lifts a stamp off.
// Every control carries data-ga-action (interface: ui/benches/index.js).
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check } from '../../engine/families/cache-cost.js';
import * as lat from './cache-cost-latency.js';

const isLat = (c) => c?.mode === 'latency'; // cache-cost-latency.js
const keepLat = keepDesk('.capsule.lt-capsule', 'lt');
import * as ev from './cache-cost-eval.js';
import * as rln from './cache-cost-rl.js';
import { keepDesk } from './keep-desk.js';
import { withMode, routeByCase } from './mode-plugin.js';
import estimate from './cache-cost-estimate.js';
import rates from './cache-cost-rates.js';
import tariff from './cache-cost-tariff.js';

const isEv = (c) => c?.mode === 'eval-stats'; // cache-cost-eval.js
const keepEv = keepDesk('.capsule.ev-capsule', 'ev');
const isRl = (c) => c?.mode === 'rl-numbers'; // cache-cost-rl.js
const keepRl = keepDesk('.capsule.rl-capsule', 'rl');

const STAMPS = ['write', 'read', 'plain'];
const NS = 'http://www.w3.org/2000/svg';
const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('en-US');

// build = {stamps}: one slot per request, null until a stamp is put there (an unset slot is wrong in `check`, never a default).
const init = (c) => (isLat(c) ? lat.init(c) : isEv(c) ? ev.init(c) : isRl(c) ? rln.init(c) : { stamps: c.requests.map(() => null) });
const engineBuild = ({ build }) => (build.lat ? lat.engineBuild({ build }) : build.eval ? ev.engineBuild({ build }) : build.rl ? rln.engineBuild({ build }) : { stamps: build.stamps.map((x) => x ?? undefined) });

function legal(ctx) {
  if (isLat(ctx.case)) return lat.legal(ctx);
  if (isEv(ctx.case)) return ev.legal(ctx);
  if (isRl(ctx.case)) return rln.legal(ctx);
  const { build, held } = ctx;
  const out = STAMPS.filter((x) => x !== held?.stamp).map((x) => ({ id: `pick:${x}` }));
  if (held) out.push(...build.stamps.map((_, i) => ({ id: `put:${i}` })), { id: 'cancel' });
  else build.stamps.forEach((x, i) => x && out.push({ id: `lift:${i}` }));
  return out;
}

function act(ctx, id) {
  if (isLat(ctx.case)) return lat.act(ctx, id);
  if (isEv(ctx.case)) return ev.act(ctx, id);
  if (isRl(ctx.case)) return rln.act(ctx, id);
  const [kind, a] = id.split(':');
  const { build } = ctx;
  if (kind === 'pick' && STAMPS.includes(a)) ctx.held = { stamp: a };
  else if (kind === 'cancel') ctx.held = null;
  else if (kind === 'put' && ctx.held) {
    if (build.stamps[Number(a)] === ctx.held.stamp) return 'same';
    build.stamps[Number(a)] = ctx.held.stamp;
    return true;
  } else if (kind === 'lift') build.stamps[Number(a)] = null;
  else return false;
  return kind === 'lift' ? true : 'same'; // picking and putting down change nothing on the rail
}

// K18 and K19 tags of a commit, and of a stamp as it would sit once put or lifted.
function tags(ctx, id) {
  if (isLat(ctx.case) || isEv(ctx.case) || isRl(ctx.case)) return id === 'send' ? ctx.fam.actionTags(ctx.case, engineBuild(ctx)) : [];
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'put' && kind !== 'lift') return [];
  const next = { build: structuredClone(ctx.build), held: ctx.held };
  act(next, id);
  return ctx.fam.actionTags(ctx.case, engineBuild(next));
}

// The probe slip and the ruling both read the till: the coins for the stamps as they stand against the line with no cache. Never the key.
const result = (saved) => {
  const n = Math.round(saved * 100) / 100;
  return n > 0 ? t('cost.saved', { n: fmt(n) }) : n < 0 ? t('cost.loss', { n: fmt(-n) }) : t('cost.even');
};
const tillLine = (k) => t('cost.till', { total: fmt(k.total), noCache: fmt(k.noCacheTotal), result: result(k.saved) });

// Why the key stamps a request as it does: no prefix stored yet, the stored one expired (K18), or it is still live (K19).
function why(c, key, i) {
  let at = null;
  for (let j = 0; j <= i; j += 1) {
    const m = c.requests[j].minute;
    if (j === i) {
      if (key[j].prefix === 'read') return t('cost.why.live', { at, ttl: c.timeToLiveMinutes });
      return at === null ? t('cost.why.first') : t('cost.why.expired', { at, ttl: c.timeToLiveMinutes });
    }
    if (key[j].prefix === 'write') at = m;
  }
  return '';
}

export function effects({ case: c, build }, consequence, left = null) {
  if (isLat(c)) return lat.effects({ case: c, build }, consequence, left);
  if (isEv(c)) return ev.effects({ case: c, build }, consequence, left);
  if (isRl(c)) return rln.effects({ case: c, build }, consequence, left);
  if (left === null) return consequence ? [tillLine(consequence)] : [];
  const { fields, answer, built } = check(c, engineBuild({ build }));
  const rows = answer.perRequest.map((row, i) => {
    const set = build.stamps[i];
    const word = (k) => t(`cost.k.${k}`).toLowerCase();
    const p = { n: i + 1, m: row.minute, set: set ? word(set) : '', key: word(row.prefix), why: why(c, answer.perRequest, i) };
    return t(fields.stamps[i] ? 'cost.right' : set ? 'cost.wrong' : 'cost.wrongUnset', p);
  });
  return [...rows, t('cost.yours', { line: tillLine(built) }), t('cost.keys', { line: tillLine(answer) })];
}

export default withMode({
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: ({ case: c }) => (isLat(c) || isEv(c) || isRl(c) ? 0 : 3), // a build bench: three probes, each reads the till for the stamps as they stand; the latency and eval-stats worksheets have none
  effects,
  after: (root, game) => (isLat(game.state.case) ? keepLat(root, game) : isEv(game.state.case) ? keepEv(root, game) : isRl(game.state.case) ? keepRl(root, game) : after(root, game)),
}, (c) => ['estimate', 'rate-table', 'tariff'].includes(c?.mode), routeByCase((c) => (c.mode === 'estimate' ? estimate : c.mode === 'rate-table' ? rates : tariff)));

const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  return svg;
};
const ICONS = {
  write: '<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M14 6l4 4"/>',
  read: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  plain: '<circle cx="12" cy="12" r="8"/><path d="M6 18L18 6"/>',
};

// the brace: how many minutes a request sits after the latest write stamp the player put, while that write is still inside the time to live
function braces(c, stamps) {
  let at = null;
  return c.requests.map((r, i) => {
    const age = at !== null && r.minute - at < c.timeToLiveMinutes ? r.minute - at : null;
    if (stamps[i] === 'write') at = r.minute;
    return age;
  });
}

function desk(game) {
  if (isLat(game.state.case)) return lat.desk(game);
  if (isEv(game.state.case)) return ev.desk(game);
  if (isRl(game.state.case)) return rln.desk(game);
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const k = s.probe?.consequence ?? null; // the till for the stamps as they stood when the probe ran
  const canProbe = game.legal().some((a) => a.id === 'probe');
  const ages = braces(c, b.stamps);
  const scale = k ? Math.max(...k.perRequest.map((r) => r.cost), ...c.requests.map((r) => c.prefixTokens + r.newTokens)) : 1;

  const card = (r, i) => {
    const st = b.stamps[i];
    const id = held ? `put:${i}` : st ? `lift:${i}` : null;
    const where = { n: i + 1, m: r.minute };
    const label = held ? t('cost.put', { ...where, stamp: t(`cost.k.${held.stamp}`) }) : st ? t('cost.lift', { ...where, stamp: t(`cost.k.${st}`) }) : t('cost.req', where);
    const parts = [
      h('span.cc-when', null, h('b', null, t('cost.minute', { m: r.minute })), i ? h('span.cc-gap', null, t('cost.gap', { d: r.minute - c.requests[i - 1].minute })) : null),
      h(`span.cc-slot${st ? `.${st}` : ''}`, null, ...(st ? [icon(ICONS[st]), h('span', null, t(`cost.k.${st}`))] : [h('span.cc-dash', { 'aria-hidden': 'true' }, '–')])),
      h('span.cc-new', null, t('cost.new', { n: fmt(r.newTokens) })),
      ages[i] === null ? null : h('span.cc-brace', { title: t('cost.braceLong', { age: ages[i], ttl: c.timeToLiveMinutes }) }, t('cost.brace', { age: ages[i], ttl: c.timeToLiveMinutes })),
      ...(k ? [h('b.cc-cost', null, fmt(k.perRequest[i].cost)), h('span.cc-bar', { 'aria-hidden': 'true', style: `--w:${(100 * k.perRequest[i].cost) / scale}%;--p:${(100 * (c.prefixTokens + r.newTokens)) / scale}%` })] : []),
    ];
    const text = [label, k ? t('cost.paid', { n: fmt(k.perRequest[i].cost) }) : ''].join(' ');
    return h('li', null, id
      ? h('button.cc-req.live', { type: 'button', 'data-cc': `req-${i}`, 'data-ga-action': id, 'aria-label': text }, ...parts)
      : h('div.cc-req', { role: 'group', 'aria-label': text }, ...parts));
  };

  const stamp = (kind) => h(`button.cc-stamp.${kind}`, { type: 'button', 'data-cc': `stamp-${kind}`, 'data-ga-action': held?.stamp === kind ? 'cancel' : `pick:${kind}`, 'aria-pressed': String(held?.stamp === kind), 'aria-label': t(`cost.stampAria.${kind}`), title: t(`cost.stampAria.${kind}`) },
    icon(ICONS[kind]), h('span', null, t(`cost.k.${kind}`)));
  const probeBtn = h('button.cc-go.probe', { type: 'button', 'data-cc': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('cost.probe.none') }, t('bench.probe'));

  const till = h('div.cc-till', { role: 'status' },
    h('h3.cc-cap', null, t('cost.tillCap')),
    h('p', null, k ? tillLine(k) : t('cost.tillEmpty')),
    k && k.unstamped ? h('p.cc-warn', null, t('cost.unstamped', { n: k.unstamped })) : null);

  const hint = held
    ? h('p.hint.held.cc-hint', null, t(`cost.held.${held.stamp}`), h('button.putdown', { type: 'button', 'data-cc': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t('cost.hint'));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.cc', null,
      h('div.cc-head', null, h('h3.cc-cap', null, t('cost.rail')),
        h('span.cc-terms', null, t('cost.terms', { prefix: fmt(c.prefixTokens), read: c.readPriceFactor, write: c.writePriceFactor, ttl: c.timeToLiveMinutes }))),
      h('ol.cc-rail', { 'aria-label': t('cost.railAria', { n: c.requests.length }) }, ...c.requests.map(card)),
      h('div.cc-tray', { role: 'group', 'aria-label': t('cost.tray') }, ...STAMPS.map(stamp), probeBtn),
      till),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk, so keep the capsule scroll and put focus back on the same control.
const keep = { id: null, cap: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.cc');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.cc [data-cc]')?.dataset.cc ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-cc="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.cc-till')?.scrollIntoView({ block: 'nearest' }); // show the till after a probe
  keep.probe = s.probe;
}
