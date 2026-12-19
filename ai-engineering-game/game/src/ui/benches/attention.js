// Attention plugin (S014, K11): three case kinds on one bench. Mask: lay shutters on the blocks the query cannot read. Hidden weight: set a bead
// in the gap. Matrix: set a mark on the gauge for the first-token average. A test lane beside it holds a copy for one what-if (interface: ui/benches/index.js).
// Every control carries data-ga-action: tap-pick of a tool, then the block; +/- steps on the bead, the gauge and the copy's rows.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, kindOf } from '../../engine/families/attention.js';
import { mulberry32, pickInt } from '../../engine/rng.js';
import { withMode, routeByCase } from './mode-plugin.js';
import grid from './attention-grid.js';
import v6 from './attention-v6.js';

const NS = 'http://www.w3.org/2000/svg';
const BEAD_STEPS = [-10, -5, -1, 1, 5, 10]; // hundredths of a weight
const MARK_UNITS = [1000, 100, 10, 1]; // ten-thousandths: the gauge reads four places (the key of a generated matrix has up to four)
const ROD_SCALE = 1.5; // the rod bar runs to 1.5 so a sum past the 1 mark still shows

const clamp = (v, max) => Math.min(max, Math.max(0, v));
const hash = (s) => [...s].reduce((a, ch) => Math.imul(a ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261) || 1;
const fmt = (v, places) => (v / 10 ** places).toFixed(places);
const wordOf = (c, i) => c.tokens?.[i] ?? String(i + 1);

// The what-if copies are stock: seeded from the case id, never the case's own numbers (concept near-copy limit).
function stockRow(c) {
  const n = c.weights.length;
  for (let salt = 0; ; salt += 1) {
    const r = mulberry32(hash(c.id) + salt);
    const cuts = new Set();
    while (cuts.size < n - 1) cuts.add(1 + pickInt(r, 99));
    const pts = [0, ...[...cuts].sort((a, b) => a - b), 100];
    const w = pts.slice(1).map((p, i) => (p - pts[i]) / 100);
    w[pickInt(r, n)] = null;
    if (w.filter((x, i) => x !== c.weights[i]).length >= 3) return w;
  }
}
function stockFirsts(c) { // first-token weights in tenths; row 0 is always 1
  const n = c.matrix.length;
  for (let salt = 0; ; salt += 1) {
    const r = mulberry32(hash(c.id) + salt);
    const f = Array.from({ length: n }, (_, i) => (i === 0 ? 10 : 1 + pickInt(r, 9)));
    if (f.filter((x, i) => Math.abs(x / 10 - c.matrix[i][0]) > 1e-9).length >= 2) return f;
  }
}
// a lower-triangular copy: row i keeps its first weight and puts the rest on its own diagonal
const stockMatrix = (firsts) => firsts.map((f, i) => firsts.map((_, j) => (j === 0 ? f / 10 : j === i ? (10 - f) / 10 : 0)));

// build by kind (hundredths and ten-thousandths are whole numbers; null = not placed yet, 0 is a real answer):
//   mask {masked: int[], copy: {query}}   weights {missing, copy: {weights, bead}}   matrix {mark, copy: {firsts, touched}}
function init(c) {
  const kind = kindOf(c);
  if (kind === 'mask') return { masked: [], copy: { query: c.query } };
  if (kind === 'weights') return { missing: null, copy: { weights: stockRow(c), bead: null } };
  return { mark: null, copy: { firsts: stockFirsts(c), touched: false } };
}

// The copy travels only once the player changed it; an untouched one is refused by the engine (invalid or same): no lamp burnt.
function engineBuild({ case: c, build: b }) {
  const kind = kindOf(c);
  if (kind === 'mask') return { masked: [...b.masked], copy: { query: b.copy.query } };
  if (kind === 'weights') {
    return { ...(b.missing === null ? {} : { missing: b.missing / 100 }), ...(b.copy.bead === null ? {} : { copy: { weights: b.copy.weights, bead: b.copy.bead / 100 } }) };
  }
  return { ...(b.mark === null ? {} : { firstColumnAverage: b.mark / 10000 }), ...(b.copy.touched ? { copy: { matrix: stockMatrix(b.copy.firsts) } } : {}) };
}

function legal({ case: c, build: b, held }) {
  const kind = kindOf(c);
  const out = [];
  if (kind === 'mask') {
    const blocks = c.tokens.map((_, i) => i);
    for (const tool of ['shutter', 'query']) if (held?.tool !== tool) out.push({ id: `pick:${tool}` });
    if (held?.tool === 'shutter') out.push(...blocks.map((i) => ({ id: `shut:${i}` })));
    if (held?.tool === 'query') out.push(...blocks.filter((i) => i !== b.copy.query).map((i) => ({ id: `query:${i}` })));
    if (held) out.push({ id: 'cancel' });
  } else if (kind === 'weights') {
    for (const f of ['bead', 'cbead']) out.push(...BEAD_STEPS.map((n) => ({ id: `${f}:${n}` })));
  } else {
    out.push(...MARK_UNITS.flatMap((u) => [-u, u]).map((n) => ({ id: `gauge:${n}` })));
    if (b.copy.firsts.length === c.matrix.length) out.push({ id: 'row-add' });
    for (let i = 1; i < b.copy.firsts.length; i += 1) out.push({ id: `row:${i}:-1` }, { id: `row:${i}:1` });
  }
  return out;
}

const moved = (before, after) => (before === after ? 'same' : true); // a clamped step changes nothing

function act(ctx, id) {
  const [kind, a, d] = id.split(':');
  const { build: b } = ctx;
  if (kind === 'pick') ctx.held = { tool: a };
  else if (kind === 'cancel') ctx.held = null;
  else if (kind === 'shut') {
    const i = Number(a);
    b.masked = b.masked.includes(i) ? b.masked.filter((x) => x !== i) : [...b.masked, i].sort((x, y) => x - y);
    return true;
  } else if (kind === 'query') {
    b.copy.query = Number(a);
    ctx.held = null;
    return true;
  } else if (kind === 'bead' || kind === 'cbead') {
    const key = kind === 'bead' ? [b, 'missing'] : [b.copy, 'bead'];
    const before = key[0][key[1]];
    key[0][key[1]] = clamp((before ?? 0) + Number(a), 100);
    return moved(before, key[0][key[1]]);
  } else if (kind === 'gauge') {
    const before = b.mark;
    b.mark = clamp((before ?? 0) + Number(a), 10000);
    return moved(before, b.mark);
  } else if (kind === 'row-add') {
    b.copy.firsts.push(1);
    b.copy.touched = true;
    return true;
  } else if (kind === 'row') {
    const i = Number(a);
    const before = b.copy.firsts[i];
    b.copy.firsts[i] = Math.min(10, Math.max(0, before + Number(d)));
    b.copy.touched = true;
    return moved(before, b.copy.firsts[i]);
  } else return false;
  return 'same'; // pick up and put down change no arrangement
}

// K11 tags of a commit, and of a bead or gauge step as it would sit once placed. Shutter and copy moves carry none.
function tags(ctx, id) {
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'bead' && kind !== 'gauge') return [];
  const next = structuredClone(ctx.build);
  act({ build: next }, id);
  return ctx.fam.actionTags(ctx.case, engineBuild({ case: ctx.case, build: next }));
}

const range = (list) => (list.length > 1 ? t('att.range', { a: list[0] + 1, b: list.at(-1) + 1 }) : String(list[0] + 1));

function probeLines(c, k) {
  if (k.refused) return [t(`att.refused.${k.refused}`)];
  if ('total' in k) return [t(k.total < 1 ? 'att.probe.under' : k.total > 1 ? 'att.probe.over' : 'att.probe.exact')];
  if ('visible' in k) return [t('att.probe.mask', { q: k.query + 1, lit: range(k.visible) }), k.masked.length ? t('att.probe.dark', { list: range(k.masked) }) : t('att.probe.noDark')];
  return [t('att.probe.gauge', { v: String(k.firstColumnAverage) })];
}

// Ruling (`left` is an array): every field right or wrong against the key (K11), nothing more. Probe slip (`left` null): what the copy shows.
export function effects({ case: c, build: b }, consequence, left = null, ruling = null) {
  if (left === null) return consequence ? probeLines(c, consequence) : [];
  const { fields, answer } = check(c, engineBuild({ case: c, build: b }));
  const kind = kindOf(c);
  const mistake = ruling?.misconception && !check(c, engineBuild({ case: c, build: b })).ok ? [t('att.mistake', { mistake: ruling.misconception })] : [];
  if (kind === 'mask') {
    return [...fields.positions.map((ok, i) => {
      const shut = b.masked.includes(i);
      const v = { n: i + 1, word: wordOf(c, i), state: t(shut ? 'att.s.shut' : 'att.s.open') };
      return t(ok ? 'att.blk.right' : shut ? 'att.blk.wrongShut' : 'att.blk.wrongOpen', v);
    }), ...mistake];
  }
  const weights = kind === 'weights';
  const set = weights ? b.missing : b.mark;
  const key = weights ? answer.missing : answer.firstColumnAverage;
  const what = t(weights ? 'att.f.missing' : 'att.f.mark');
  const shown = set === null ? null : String(set / (weights ? 100 : 10000));
  const ok = weights ? fields.missing : fields.firstColumnAverage;
  return [t(ok ? 'att.val.right' : shown === null ? 'att.val.unset' : 'att.val.wrong', { what, set: shown, key: String(key) }), ...mistake];
}

export default withMode({
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  ask: (c) => (c.query !== undefined ? t('att.ask.mask', { q: c.query + 1, word: wordOf(c, c.query) }) : c.ask ? null : t('bench.task.attention.matrix')),
  maxProbes: 1, // one what-if per case (concept): a copy of the row or matrix, never the real one
  effects,
  after: (root, game) => after(root, game),
}, (c) => ['grid', 'cross-attention', 'loss-mask'].includes(c?.mode), routeByCase((c) => (c.mode === 'grid' ? grid : c.mode === 'cross-attention' ? v6.cross : v6.lossMask)));

const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  return svg;
};
const ICONS = {
  shutter: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 14h18"/>',
  query: '<circle cx="18" cy="12" r="3"/><path d="M14 6 3 12l11 6"/>',
};
const frac = (el, v) => { el.style.setProperty('--at', String(v)); return el; }; // CSSOM, not a style attribute (CSP)

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const kind = kindOf(c);
  const k = s.probe?.consequence ?? null; // what the copy shows, once probed
  const canProbe = game.legal().some((a) => a.id === 'probe');

  // one labelled block on a strip: its lamp slot above (the query's lamp or empty), then the block itself (a button when a tool in hand can use it)
  const cell = (i, kids, { cls = '', label, id, act, lamp }) => h('li.at-cell', null,
    kind === 'mask' ? h(`span.at-lamp${lamp ? '' : '.off'}`, null, lamp ? icon(ICONS.query) : null) : null, // only the mask rail has a query lamp
    id
      ? h(`button.at-block.live${cls}`, { type: 'button', 'data-at': `block-${i}`, 'data-ga-action': id, 'aria-label': act }, ...kids)
      : h(`div.at-block${cls}`, { role: 'group', 'aria-label': label }, ...kids));
  const head = (i, word) => [h('span.at-n', null, String(i + 1)), h('span.at-word', null, word)];
  const labelOf = (i, ...states) => [t('att.block', { n: i + 1, word: wordOf(c, i) }), ...states.filter(Boolean)].join(', ');

  const tool = (name) => h('button.at-tool', { type: 'button', 'data-at': `tool-${name}`, 'data-ga-action': held?.tool === name ? 'cancel' : `pick:${name}`, 'aria-pressed': String(held?.tool === name), 'aria-label': t(`att.tool.${name}`), title: t(`att.tool.${name}`) }, icon(ICONS[name]));
  const probeBtn = h('button.at-go.probe', { type: 'button', 'data-at': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('att.noProbe') }, t('bench.probe'));
  const strip = (label, ...kids) => h('div.at-strip', { tabindex: 0, role: 'group', 'aria-label': label }, ...kids);
  const note = s.probe?.refused ? { lines: probeLines(c, s.probe), cls: '.refused' } : k ? { lines: probeLines(c, k), cls: '' } : null;
  const noteEl = note ? h(`div.at-note${note.cls}`, { role: 'status' }, ...note.lines.map((x) => h('p', null, x))) : null;
  const lane = (cls, cap, side, ...body) => h(`section.at-lane.${cls}`, { 'aria-label': cap },
    h('div.at-side', null, h('h3.at-cap', null, cap), ...side), h('div.at-body', null, ...body));

  // a +/- dial: steps, then a read-out that shows a dash until the player places it
  const stepBtn = (id, key, text, what, n) => h('button.at-step', { type: 'button', 'data-at': key, 'data-ga-action': id, 'aria-label': t('att.step', { what, n: text }) }, text);
  const dial = (prefix, what, value, places, field) => {
    const txt = (n) => `${n < 0 ? '−' : '+'}${(Math.abs(n) / 100).toFixed(2)}`;
    const btn = (n) => stepBtn(`${prefix}:${n}`, `${prefix}-${n}`, txt(n), what, n);
    return h('div.at-dial', { role: 'group', 'aria-label': what }, h('span.at-dlabel', null, what),
      h('div.at-dialrow', null, ...BEAD_STEPS.filter((n) => n < 0).map(btn),
        h('output.at-read', { 'aria-label': value === null ? t('att.unset') : null }, value === null ? '–' : fmt(value, places)),
        ...BEAD_STEPS.filter((n) => n > 0).map(btn)));
  };

  let lanes;
  let hintKey = `att.hint.${kind}`;
  if (kind === 'mask') {
    const n = c.tokens.length;
    const real = c.tokens.map((w, i) => {
      const shut = b.masked.includes(i);
      return cell(i, head(i, w), {
        cls: `${shut ? '.shut' : ''}${i === c.query ? '.q' : ''}`, lamp: i === c.query,
        label: labelOf(i, i === c.query && t('att.s.query'), shut && t('att.s.shut')),
        id: held?.tool === 'shutter' ? `shut:${i}` : null,
        act: t(shut ? 'att.act.lift' : 'att.act.shut', { n: i + 1, word: w }),
      });
    });
    const copy = c.tokens.map((w, i) => {
      const lit = k && 'visible' in k ? k.visible.includes(i) : false;
      const dark = k && 'visible' in k ? k.masked.includes(i) : false;
      const q = i === b.copy.query;
      return cell(i, head(i, w), {
        cls: `${lit ? '.lit' : ''}${dark ? '.dark' : ''}${q ? '.q' : ''}`, lamp: q,
        label: labelOf(i, q && t('att.s.query'), lit && t('att.s.lit'), dark && t('att.s.dark')),
        id: held?.tool === 'query' && !q ? `query:${i}` : null,
        act: t('att.act.query', { n: i + 1, word: w }),
      });
    });
    lanes = [
      lane('real', t('att.cap.row'), [tool('shutter'), h('span.at-count', null, t('att.count', { n: b.masked.length, of: n }))], strip(t('att.cap.row'), h('ol.at-row', null, ...real))),
      lane('copy', t('att.cap.lane'), [h('div.at-tools', null, tool('query'), probeBtn)], strip(t('att.cap.lane'), h('ol.at-row', null, ...copy)), noteEl),
    ];
  } else if (kind === 'weights') {
    const row = (weights, bead, tag) => h('ol.at-row', null, ...c.tokens.map((w, i) => cell(i, [...head(i, w),
      h(`span.at-w${weights[i] === null ? '.gap' : ''}`, null, weights[i] === null ? (bead === null ? '?' : fmt(bead, 2)) : weights[i].toFixed(2))], {
      cls: weights[i] === null ? '.gapblock' : '', label: [labelOf(i), weights[i] === null ? t('att.gap', { v: bead === null ? t('att.unset') : fmt(bead, 2) }) : weights[i].toFixed(2)].join(', '),
    })));
    const rod = h('div.at-rod', { role: 'img', 'aria-label': k && 'total' in k ? probeLines(c, k)[0] : t('att.rod') },
      frac(h('span.at-fill', { 'data-state': k && 'total' in k ? (k.total < 1 ? 'under' : k.total > 1 ? 'over' : 'exact') : null }), k && 'total' in k ? Math.min(k.total, ROD_SCALE) / ROD_SCALE : 0),
      h('span.at-one', null, h('b', null, '1')));
    lanes = [
      lane('real', t('att.cap.row'), [], strip(t('att.cap.row'), row(c.weights, b.missing)), dial('bead', t('att.f.missing'), b.missing, 2)),
      lane('copy', t('att.cap.lane'), [h('div.at-tools', null, probeBtn)], strip(t('att.cap.lane'), row(b.copy.weights, b.copy.bead)), h('div.at-rowcontrols', null, dial('cbead', t('att.f.bead'), b.copy.bead, 2), h('div.at-rodbox', null, rod)), noteEl),
    ];
  } else {
    const grid = (m, rows) => h('ol.at-grid', { 'aria-label': t('att.matrix') }, ...m.map((r, i) => h('li.at-mrow', { 'aria-label': t('att.row', { n: i + 1 }) },
      rows ? (i === 0 ? h('span.at-rowctl') : h('span.at-rowctl', null,
        h('button.at-step.small', { type: 'button', 'data-at': `row-${i}-m`, 'data-ga-action': `row:${i}:-1`, 'aria-label': t('att.rowDown', { n: i + 1 }) }, '−'),
        h('button.at-step.small', { type: 'button', 'data-at': `row-${i}-p`, 'data-ga-action': `row:${i}:1`, 'aria-label': t('att.rowUp', { n: i + 1 }) }, '+'))) : null,
      ...r.map((v, j) => {
        const el = h(`span.at-mc${j > i ? '.masked' : ''}${j === 0 ? '.first' : ''}`, null, j > i ? '×' : String(v));
        return frac(el, v);
      }))));
    const mark = (v) => frac(h('div.at-track', { role: 'img', 'aria-label': v === null ? t('att.unset') : t('att.gauge', { v: String(v) }) }, h('span.at-needle')), v === null ? 0 : v);
    const copyV = k && 'firstColumnAverage' in k ? k.firstColumnAverage : null;
    const wheel = (u) => stepBtn(`gauge:${u}`, `gauge-${u}`, `${u < 0 ? '−' : '+'}${(Math.abs(u) / 10000).toString()}`, t('att.f.mark'), u);
    const add = b.copy.firsts.length === c.matrix.length
      ? h('button.at-go', { type: 'button', 'data-at': 'add-row', 'data-ga-action': 'row-add' }, t('att.rowAdd'))
      : null;
    lanes = [
      lane('real', t('att.cap.matrix'), [], strip(t('att.cap.matrix'), grid(c.matrix, false)),
        h('div.at-dial.gauge', { role: 'group', 'aria-label': t('att.f.mark') }, h('span.at-dlabel', null, t('att.f.mark')),
          h('div.at-wheels', null, ...MARK_UNITS.map((u) => wheel(u)),
            h('output.at-read', { 'aria-label': b.mark === null ? t('att.unset') : null }, b.mark === null ? '–' : fmt(b.mark, 4)),
            ...MARK_UNITS.map((u) => wheel(-u))), mark(b.mark === null ? null : b.mark / 10000))),
      lane('copy', t('att.cap.lane'), [h('div.at-tools', null, add, probeBtn)], strip(t('att.cap.lane'), grid(stockMatrix(b.copy.firsts), true)),
        h('div.at-dial.gauge', { role: 'group', 'aria-label': t('att.f.gauge') }, h('span.at-dlabel', null, t('att.f.gauge')), mark(copyV)), noteEl),
    ];
  }

  const hint = held
    ? h('p.hint.held.at-hint', null, t(`att.held.${held.tool}`), h('button.putdown', { type: 'button', 'data-at': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t(hintKey));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h(`div.capsule.at.${kind}`, null, ...lanes),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk, so keep the scroll of the capsule and both strips, and put focus back on the same control.
const keep = { id: null, cap: 0, real: 0, copy: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.at');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.at [data-at]')?.dataset.at ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, real: 0, copy: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  for (const lane of ['real', 'copy']) {
    const el = cap.querySelector(`.at-lane.${lane} .at-strip`);
    el.scrollLeft = keep[lane];
    el.addEventListener('scroll', () => { keep[lane] = el.scrollLeft; });
  }
  if (document.activeElement === document.body && keep.focus) {
    const prior = cap.querySelector(`[data-at="${keep.focus}"]`);
    const next = keep.focus === 'add-row' ? cap.querySelector('.at-mrow:last-child [data-at]') : null;
    (prior ?? next)?.focus({ preventScroll: true });
  }
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.at-note')?.scrollIntoView({ block: 'nearest' }); // show the beam or the note after a probe
  keep.probe = s.probe;
}
