// Cache-share plugin (S021, K17): read the run's token totals and its receipts, place the Cache% needle and the Hit% needle, pull the lever.
// The test stack holds a copy of the run: slide its cached total or restamp / take off a receipt, then probe (interface: ui/benches/index.js).
// Every control carries data-ga-action (needles by -10/-1/-0.1/+0.1/+1/+10 buttons; tap-pick a stamp, then tap a receipt on the copy).
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check } from '../../engine/families/cache-share.js';

const NS = 'http://www.w3.org/2000/svg';
const NEEDLES = { cache: 'cachePercent', hit: 'hitPercent' };
const STEPS = [-10, -1, -0.1, 0.1, 1, 10];
const SLIDES = [-1000, -100, 100, 1000];
const STAMPS = ['hit', 'miss', 'blank'];
const TOOLS = [...STAMPS, 'remove'];

const hasReceipts = (c) => 'requests' in c;
const round1 = (x) => Math.round(x * 10) / 10;
const tokens = (n) => n.toLocaleString('en-US');
const pct = (v) => v.toFixed(1);
const stampsOf = (c) => (hasReceipts(c)
  ? [...Array(c.requestsWithHit).fill('hit'), ...Array(c.requestsWithMiss).fill('miss'), ...Array(c.requests - c.requestsWithHit - c.requestsWithMiss).fill('blank')]
  : null); // the data gives totals only, so the order of the stack is hits, misses, then blanks

// build = {cachePercent, hitPercent} (null until placed: 0 is a real reading) and the test stack = {cached, stamps} (stamps null when the run has no receipts).
// `held` = {tool} while a stamp or the scissors is in hand.
const init = (c) => ({ cachePercent: null, hitPercent: null, cached: c.cachedTokens, stamps: stampsOf(c) });

function engineBuild({ build }) {
  const n = (s) => build.stamps.filter((x) => x === s).length;
  const copy = { cachedTokens: build.cached, ...(build.stamps && { requestsWithHit: n('hit'), requestsWithMiss: n('miss'), requests: build.stamps.length }) };
  return {
    ...(build.cachePercent !== null && { cachePercent: build.cachePercent }),
    ...(build.hitPercent !== null && { hitPercent: build.hitPercent }),
    copy, // always travels: an untouched copy is refused as `same`, so a probe on the real stack burns no lamp
  };
}

const usable = (tool, i, stamps) => (tool === 'remove' ? stamps.length > 1 : stamps[i] !== tool);

function legal({ case: c, build, held }) {
  const out = [];
  for (const k of Object.keys(NEEDLES)) if (k === 'cache' || hasReceipts(c)) STEPS.forEach((n) => out.push({ id: `needle:${k}:${n}` }));
  SLIDES.forEach((n) => out.push({ id: `cached:${n}` }));
  if (build.stamps) {
    out.push(...TOOLS.filter((x) => x !== held?.tool).map((x) => ({ id: `pick:${x}` })));
    if (held) {
      build.stamps.forEach((_, i) => usable(held.tool, i, build.stamps) && out.push({ id: `put:${held.tool}:${i}` }));
      out.push({ id: 'cancel' });
    }
  }
  return out;
}

// true: the arrangement changed (the machine wipes the probe slip); 'same': a legal move that changes nothing (pick up, cancel, a clamped needle).
function act(ctx, id) {
  const [kind, a, b] = id.split(':');
  const { build, case: c } = ctx;
  if (kind === 'needle' && NEEDLES[a] && (a === 'cache' || hasReceipts(c))) {
    const f = NEEDLES[a];
    const v = Math.min(100, Math.max(0, round1((build[f] ?? 0) + Number(b))));
    const same = v === build[f];
    build[f] = v;
    return same ? 'same' : true;
  }
  if (kind === 'cached') {
    const v = Math.min(c.inputTokens, Math.max(0, build.cached + Number(a)));
    const same = v === build.cached;
    build.cached = v;
    return same ? 'same' : true;
  }
  if (!build.stamps) return false;
  if (kind === 'pick' && TOOLS.includes(a)) ctx.held = { tool: a };
  else if (kind === 'cancel') ctx.held = null;
  else if (kind === 'put' && TOOLS.includes(a) && usable(a, Number(b), build.stamps)) {
    if (a === 'remove') build.stamps.splice(Number(b), 1);
    else build.stamps[Number(b)] = a;
    return true;
  } else return false;
  return 'same';
}

// K17 tags of a commit, and of a needle as it would sit once placed. Test-stack edits carry none (the what-if gives no tag).
function tags(ctx, id) {
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'needle') return [];
  const next = structuredClone(ctx.build);
  act({ build: next, case: ctx.case }, id);
  return ctx.fam.actionTags(ctx.case, engineBuild({ build: next }));
}

const num = (c, f) => (f === 'cache' ? { cached: tokens(c.cachedTokens), input: tokens(c.inputTokens) } : { hits: c.requestsWithHit, misses: c.requestsWithMiss, blank: c.requests - c.requestsWithHit - c.requestsWithMiss });

// Ruling (`left` is an array): each needle right or wrong against the key (K17), nothing more. The desk draws its own probe slip.
export function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return [];
  const { fields, answer } = check(c, engineBuild({ build }));
  const rows = [['cache', 'cachePercent'], ['hit', 'hitPercent']];
  return rows.map(([k, f]) => {
    const key = f in answer ? pct(answer[f]) : t('share.none');
    const why = t(k === 'cache' ? 'share.why.cache' : f in answer ? 'share.why.hit' : 'share.why.hitNone', num(c, k));
    const set = build[f] === null ? null : pct(build[f]);
    const vars = { field: t(`share.f.${k}`), key, why, set };
    return t(fields[f] ? 'share.right' : set === null ? 'share.wrongUnset' : 'share.wrong', vars);
  });
}

export default {
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: 1, // one what-if per case (concept): a copy of the stack, never the real one
  effects,
  after: (root, game) => after(root, game),
};

const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  return svg;
};
const ICONS = {
  hit: '<circle cx="12" cy="12" r="9"/><path d="M7.5 12.5l3 3 6-7"/>',
  miss: '<circle cx="12" cy="12" r="9"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7"/>',
  blank: '<circle cx="12" cy="12" r="9" stroke-dasharray="3 3"/>',
  remove: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 7.5 20 19M8.5 16.5 20 5"/>',
};

// A gauge: bar, fill and needle sit at `--at` percent (set through CSSOM, the page's CSP has no inline styles). `v` null = needle not placed.
function track(v, cls = '') {
  const el = h(`div.sh-track${cls ? `.${cls}` : ''}${v === null ? '.unset' : ''}`, { 'aria-hidden': 'true' }, h('span.sh-fill'), h('span.sh-needle'));
  el.style.setProperty('--at', String(v ?? 0));
  return el;
}

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const k = s.probe?.consequence ?? null; // the copy's two readings, when the probe has run
  const canProbe = game.legal().some((a) => a.id === 'probe');
  const receipts = hasReceipts(c);
  const real = stampsOf(c);

  // one receipt: its stamp glyph and word; on the test stack it is a button while a stamp or the scissors is in hand
  const receipt = (stamp, i, { act: id, label }) => {
    const parts = [icon(ICONS[stamp]), h('span.sh-word', null, t(`share.stamp.${stamp}`))];
    return id
      ? h(`button.sh-rc.${stamp}.live`, { type: 'button', 'data-sh': `rc-${i}`, 'data-ga-action': id, 'aria-label': label }, ...parts)
      : h(`div.sh-rc.${stamp}`, null, ...parts);
  };

  const runPanel = h('section.sh-panel.run', { 'aria-label': t('share.run') },
    h('h3.sh-cap', null, t('share.run')),
    h('div.sh-totals', null,
      h('div.sh-total', null, h('span.sh-tlabel', null, t('share.input')), h('b.sh-tval', null, tokens(c.inputTokens))),
      h('div.sh-total', null, h('span.sh-tlabel', null, t('share.cached')), h('b.sh-tval', null, tokens(c.cachedTokens)))),
    receipts
      ? h('div.sh-rbox', null, h('span.sh-tlabel', null, t('share.receipts', { n: real.length })), h('ul.sh-stack', { 'aria-label': t('share.stackAria', { n: real.length }) }, ...real.map((x, i) => h('li', null, receipt(x, i, {})))))
      : h('p.sh-none', null, t('share.noReceipts')));

  const slide = (n) => h('button.sh-step', { type: 'button', 'data-sh': `cached${n}`, 'data-ga-action': `cached:${n}`, 'aria-label': t(n < 0 ? 'share.minus' : 'share.plus', { what: t('share.cached'), n: tokens(Math.abs(n)) }) }, `${n < 0 ? '−' : '+'}${tokens(Math.abs(n))}`);
  const tool = (name) => h('button.sh-tool', { type: 'button', 'data-sh': `tool-${name}`, 'data-ga-action': held?.tool === name ? 'cancel' : `pick:${name}`, 'aria-pressed': String(held?.tool === name), 'aria-label': t(`share.tool.${name}`), title: t(`share.tool.${name}`) }, icon(ICONS[name]));
  const probeBtn = h('button.sh-go', { type: 'button', 'data-sh': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('share.probe.none') }, t('bench.probe'));

  const mini = (key, v) => h('div.sh-mini', { role: 'group', 'aria-label': t('share.copyReads', { field: t(`share.f.${key}`), v: v === undefined ? t('share.none') : pct(v) }) },
    h('span.sh-mlabel', null, t(`share.f.${key}`)), track(v ?? null, key), h('output.sh-mread', null, v === undefined ? t('share.none') : pct(v)));
  let note = null;
  if (s.probe?.refused) note = h('div.sh-note.refused', { role: 'status' }, h('p', null, t(`share.refused.${s.probe.refused}`)));
  else if (k) note = h('div.sh-note', { role: 'status' }, h('p', null, t('share.probe.reads')), h('div.sh-minis', null, mini('cache', k.cachePercent), ...(receipts ? [mini('hit', k.hitPercent)] : [])));

  const testPanel = h('section.sh-panel.copy', { 'aria-label': t('share.test') },
    h('h3.sh-cap', null, t('share.test')),
    h('div.sh-cached', { role: 'group', 'aria-label': t('share.cached') },
      h('span.sh-tlabel', null, t('share.cached'), ' ', h('span.sh-of', null, t('share.ofInput', { n: tokens(c.inputTokens) }))),
      h('div.sh-row', null, slide(-1000), slide(-100), h('output.sh-read', null, tokens(b.cached)), slide(100), slide(1000))),
    h('div.sh-tools', null, ...(b.stamps ? TOOLS.map(tool) : []), probeBtn),
    b.stamps
      ? h('ul.sh-stack', { 'aria-label': t('share.copyAria', { n: b.stamps.length }) }, ...b.stamps.map((x, i) => h('li', null, receipt(x, i, {
        act: held && usable(held.tool, i, b.stamps) ? `put:${held.tool}:${i}` : null,
        label: held ? t(`share.act.${held.tool}`, { n: i + 1 }) : t('share.slip', { n: i + 1, what: t(`share.stamp.${x}`) }),
      }))))
      : null,
    note);

  const stepBtn = (key, n) => h('button.sh-step', { type: 'button', 'data-sh': `needle-${key}-${n}`, 'data-ga-action': `needle:${key}:${n}`, 'aria-label': t(n < 0 ? 'share.minus' : 'share.plus', { what: t(`share.f.${key}`), n: Math.abs(n) }) }, `${n < 0 ? '−' : '+'}${Math.abs(n)}`);
  const gauge = (key) => {
    const v = b[NEEDLES[key]];
    return h(`div.sh-gauge.${key}`, { role: 'group', 'aria-label': t(`share.f.${key}`) },
      h('div.sh-ghead', null, h('span.sh-dlabel', null, t(`share.f.${key}`)), h('output.sh-read', { 'aria-label': v === null ? t('share.unset') : null }, v === null ? '–' : pct(v))),
      track(v, key),
      h('div.sh-scale', { 'aria-hidden': 'true' }, h('span', null, '0'), h('span', null, '50'), h('span', null, '100')),
      h('div.sh-steps', null, ...STEPS.map((n) => stepBtn(key, n))));
  };
  const gauges = h('div.sh-gauges', null, gauge('cache'), ...(receipts ? [gauge('hit')] : []));

  const hint = held
    ? h('p.hint.held.sh-hint', null, t(`share.held.${held.tool}`), h('button.putdown', { type: 'button', 'data-sh': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t(receipts ? 'share.hint' : 'share.hintNone'));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.sh', null, h('div.sh-left', null, runPanel, testPanel), gauges),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk, so keep the scroll of the capsule and put focus back on the same control.
const keep = { id: null, cap: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.sh');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.sh [data-sh]')?.dataset.sh ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-sh="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.sh-note')?.scrollIntoView({ block: 'nearest' }); // show the copy's readings
  keep.probe = s.probe;
}
