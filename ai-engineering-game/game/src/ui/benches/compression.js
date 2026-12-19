// Compression plugin, part a (S068 compress-trigger, K41 and K42): the press. The case kind (engine `kind`) picks the panel:
//   threshold  a window gauge with a painted line and one press handle (pull or hold)
//   usage      request tiles added to a running-total dial, one handle on the total and one on the latest request
//   tagged     jars tapped into the press (a tagged jar bounces back)
//   ratio      a one-decimal dial
// Part b (S070 compress-keep: keep, layer, fact) lives in compression-keep.js: a case of those kinds (see `bench.isKeep`) is handed to it; the hint, probe slip and lever stay here.
// Interface: ui/benches/index.js.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, chunks, kind as kindOf } from '../../engine/families/compression.js';
import * as bench from './compression-keep.js';
import { withMode, routeByCase } from './mode-plugin.js';
import fragments from './compression-fragments.js';
import records from './compression-records.js';

const NS = 'http://www.w3.org/2000/svg';
const TRIGGER = ['threshold', 'usage', 'tagged', 'ratio'];
const HANDLES = { press: 'compress', total: 'cumulativeTriggers', latest: 'latestTriggers' }; // handle -> build field (pull = true, hold = false)
const RATIO_STEPS = [-10, -1, -0.1, 0.1, 1, 10];
const FIELD_RULE = { compress: 'K41', summarizeTogether: 'K41', cumulative: 'K42', cumulativeTriggers: 'K42', latestTriggers: 'K42', ratioPercent: 'K42' };
const FIELD_ORDER = ['compress', 'cumulative', 'cumulativeTriggers', 'latestTriggers', 'summarizeTogether', 'ratioPercent'];

const fmt = (n) => Number(n).toLocaleString('en-US');
const isTrigger = (c) => TRIGGER.includes(kindOf(c));
const chunkField = (c) => ({ 'chunk-overlap': 'wholeIn', 'chunk-prefix': 'prefixFields' })[kindOf(c)];
const chunkOptions = (c) => c.mode === 'chunk-overlap'
  ? chunks(c).map(({ id, left, right }) => ({ id, left, right, text: `Chunk ${id} · tokens ${left}–${right}` }))
  : c.fields;
const lineOf = (c) => Math.round(c.budget * c.thresholdShare);
const totalOf = (c, b) => (b.tiles.length ? b.tiles.reduce((a, i) => a + c.requestInputs[i], 0) : null);
const handles = (w) => ['pull', 'hold'].map((p) => ({ id: `handle:${w}:${p}` }));

// build per shape (null = not placed yet: a dial never starts at 0 or at the answer; a handle starts unset)
const init = (c) => (bench.isKeep(c) ? bench.init(c) : {
  threshold: { compress: null },
  usage: { tiles: [], cumulativeTriggers: null, latestTriggers: null },
  tagged: { summarizeTogether: [] }, // shortcut: [] is the key only when every jar is tagged (never on a first-pass case); upgrade if the lead wants an explicit "press nothing" stop
  ratio: { ratioPercent: null },
  'chunk-overlap': { wholeIn: [] },
  'chunk-prefix': { prefixFields: [] },
}[kindOf(c)] ?? {});

const placed = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
function engineBuild(ctx) {
  const { case: c, build: b } = ctx;
  if (chunkField(c)) return b;
  if (bench.isKeep(c)) return bench.engineBuild(ctx);
  switch (kindOf(c)) {
    case 'threshold': return placed({ compress: b.compress });
    case 'usage': return placed({ cumulative: totalOf(c, b), cumulativeTriggers: b.cumulativeTriggers, latestTriggers: b.latestTriggers });
    case 'tagged': return { summarizeTogether: [...b.summarizeTogether] };
    case 'ratio': return placed({ ratioPercent: b.ratioPercent });
    default: return {};
  }
}

function legal(ctx) {
  const c = ctx.case;
  if (chunkField(c)) return chunkOptions(c).map(({ id }) => ({ id: `chunk:${id}` }));
  if (bench.isKeep(c)) return bench.legal(ctx);
  switch (kindOf(c)) {
    case 'threshold': return handles('press');
    case 'usage': return [...c.requestInputs.map((_, i) => ({ id: `tile:${i}` })), ...handles('total'), ...handles('latest')];
    case 'tagged': return c.toolResults.map((r) => ({ id: `jar:${r.id}` }));
    case 'ratio': return RATIO_STEPS.map((n) => ({ id: `dial:${n}` }));
    default: return [];
  }
}

const toggle = (list, x) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
function act(ctx, id) {
  const field = chunkField(ctx.case);
  if (field) {
    const options = chunkOptions(ctx.case);
    const option = options.find((item) => id === `chunk:${item.id}`);
    if (!option) return false;
    const selected = toggle(ctx.build[field], option.id);
    ctx.build[field] = options.map((item) => item.id).filter((key) => selected.includes(key));
    return true;
  }
  if (bench.isKeep(ctx.case)) return bench.act(ctx, id);
  const { build: b } = ctx;
  const [kind, a, p] = id.split(':');
  if (kind === 'handle' && HANDLES[a]) {
    const same = b[HANDLES[a]] === (p === 'pull');
    b[HANDLES[a]] = p === 'pull';
    return same ? 'same' : true; // 'same': legal, nothing moved (the probe slip stays)
  }
  if (kind === 'tile') b.tiles = toggle(b.tiles, Number(a)).sort((x, y) => x - y);
  else if (kind === 'jar') b.summarizeTogether = toggle(b.summarizeTogether, a);
  else if (kind === 'dial') {
    const next = Math.min(100, Math.max(0, Math.round(((b.ratioPercent ?? 0) + Number(a)) * 10) / 10)); // first tap from unset starts at 0 plus the step
    const same = next === b.ratioPercent;
    b.ratioPercent = next;
    return same ? 'same' : true;
  } else return false;
  return true;
}

// K41 and K42 tags of a commit, and of a handle, tile, jar or dial move as it would sit once placed.
function tags(ctx, id) {
  if (bench.isKeep(ctx.case)) return bench.tags(ctx, id);
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (!['handle', 'tile', 'jar', 'dial'].includes(kind)) return [];
  const next = structuredClone(ctx.build);
  act({ case: ctx.case, build: next }, id);
  return ctx.fam.actionTags(ctx.case, engineBuild({ case: ctx.case, build: next }));
}

const list = (ids) => (ids.length ? ids.join(', ') : t('cmp.show.none'));

// The probe slip: observable quantities only (the engine's consequence), never a verdict.
function probeLines(c, k) {
  switch (kindOf(c)) {
    case 'threshold':
      return [t('cmp.probe.latest', { n: fmt(k.latestRequestInput), pct: k.usedPercent, left: fmt(k.windowLeft) }), t(k.pressRuns === null ? 'cmp.probe.idle' : k.pressRuns ? 'cmp.probe.runs' : 'cmp.probe.holds')];
    case 'usage':
      return [t('cmp.probe.usage', { r: k.requests, n: fmt(k.latestRequestInput), pct: k.latestUsedPercent }), k.placedTotal === null ? t('cmp.probe.noTotal') : t('cmp.probe.total', { n: fmt(k.placedTotal) })];
    case 'tagged':
      return [t('cmp.probe.pressed', { ids: list(k.pressed) }), k.bounced.length ? t('cmp.probe.bounced', { ids: list(k.bounced) }) : t('cmp.probe.noBounce')];
    default:
      return [t('cmp.probe.saved', { n: fmt(k.savedChars) }), k.placed === null ? t('cmp.probe.noRatio') : t('cmp.probe.placed', { n: k.placed })];
  }
}

const showField = (f, v) => {
  if (v == null) return t('cmp.unset');
  if (typeof v === 'boolean') return t(v ? 'cmp.show.pull' : 'cmp.show.hold');
  if (Array.isArray(v)) return list(v);
  return f === 'ratioPercent' ? `${v}%` : fmt(v);
};

// Ruling (`left` is an array): each field right or wrong against the key with its K rule, nothing more. Probe slip (`left` null): the consequence lines.
export function effects({ case: c, build }, consequence, left = null) {
  const field = chunkField(c);
  if (field) {
    if (left === null) return [];
    const { answer } = check(c, build);
    const expected = chunkOptions(c).filter(({ id }) => answer[field].includes(id)).map(({ text }) => text);
    return [`Correct selection: ${expected.join(', ') || 'none'}.`];
  }
  if (bench.isKeep(c)) return bench.effects({ case: c, build }, consequence, left);
  if (!isTrigger(c)) return [];
  if (left === null) return consequence ? probeLines(c, consequence) : [];
  const set = engineBuild({ case: c, build });
  const { fields, answer } = check(c, set);
  return FIELD_ORDER.filter((f) => f in fields).map((f) => t(fields[f] ? 'cmp.right' : set[f] === undefined ? 'cmp.wrongUnset' : 'cmp.wrong', { field: t(`cmp.f.${f}`), rule: FIELD_RULE[f], set: showField(f, set[f]), key: showField(f, answer[f]) }));
}

export default withMode({
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: ({ case: c }) => (chunkField(c) ? 0 : bench.isKeep(c) ? 3 : 1), // compress-keep is a build bench (three probes), compress-trigger a route bench (one)
  effects,
  after: (root, game) => after(root, game),
}, (c) => 'fragments' in c || c.mode === 'keep', routeByCase((c) => ('fragments' in c ? fragments : records)));

const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  return svg;
};
const ICONS = { pull: '<path d="M12 4v14M6 12l6 6 6-6"/>', hold: '<path d="M8 5v14M16 5v14"/>' };

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const k = kindOf(c);
  const field = chunkField(c);
  if (field) {
    const facts = c.mode === 'chunk-overlap'
      ? [`Document: ${c.documentTokens} tokens. Chunk size: ${c.chunkLength}. Overlap: ${c.overlap} tokens.`]
      : [`Source: ${c.source}`, `Original chunk: ${c.chunk}`];
    const ruler = (left, right) => {
      const band = (className, start, end) => {
        const el = h(`span.${className}`);
        el.style.left = `${100 * (start - 1) / c.documentTokens}%`;
        el.style.width = `${100 * (end - start + 1) / c.documentTokens}%`;
        return el;
      };
      return h('span.chunk-ruler', { 'aria-hidden': 'true' },
        band('chunk-range', left, right), band('chunk-rule', ...c.conditionTokens));
    };
    return h('section.desk.chunk-desk', { 'aria-label': 'Chunk selection' },
      h('div.capsule.cp.chunk-capsule', null,
        ...facts.map((line) => h('p', null, line)),
        c.conditionTokens ? h('p.chunk-legend', null, `Dashed marker: rule spans tokens ${c.conditionTokens.join('–')}`) : null,
        h('div.chunk-options', null, ...chunkOptions(c).map(({ id, text, left, right }) => h('button.chunk-option', {
          type: 'button', 'data-ga-action': `chunk:${id}`, 'data-cp': `chunk:${id}`,
          'aria-pressed': String(b[field].includes(id)),
        }, h('span.chunk-choice', null, text),
        left == null ? null : ruler(left, right))))),
      h('button.lever', { type: 'button', 'data-ga-action': 'send' },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  }
  const canProbe = game.legal().some((a) => a.id === 'probe');

  // the window gauge: the fill is the request's input, the painted line is the threshold
  const gauge = (input) => {
    const at = (x) => `${Math.min(100, (x / c.budget) * 100)}%`;
    const put = (el, prop, v) => { el.style.setProperty(prop, v); return el; }; // CSSOM, not a style attribute: the CSP forbids inline styles
    const pct = Math.min(100, (lineOf(c) / c.budget) * 100);
    const label = h('span.cp-linelabel', null, t('cmp.line', { pct: Math.round(c.thresholdShare * 100), n: fmt(lineOf(c)) }));
    put(label, pct < 55 ? 'left' : 'right', pct < 55 ? '0' : `${100 - pct}%`);
    return h('div.cp-gauge', { role: 'img', 'aria-label': t('cmp.gauge', { used: fmt(input), budget: fmt(c.budget), line: fmt(lineOf(c)) }) },
      h('div.cp-track', null,
        put(h('span.cp-fill'), 'width', at(input)),
        put(h('span.cp-line'), 'left', at(lineOf(c))),
        label),
      h('div.cp-scale', null, h('span', null, '0'), h('span', null, t('cmp.window', { n: fmt(c.budget) }))),
      h('output.cp-read', null, t('cmp.read', { n: fmt(input) })));
  };

  // one press handle with two stops: the arrow pulls it, the bars hold it; the readout says where it sits
  const handle = (w) => {
    const v = b[HANDLES[w]];
    const stop = (p) => h('button.cp-stop', { type: 'button', 'data-cp': `${w}-${p}`, 'data-ga-action': `handle:${w}:${p}`, 'aria-pressed': String(v === (p === 'pull')), 'aria-label': t(`cmp.handle.${p}`, { what: t(`cmp.what.${w}`) }), title: t(`cmp.handle.${p}`, { what: t(`cmp.what.${w}`) }) }, icon(ICONS[p]));
    return h('div.cp-handle', { role: 'group', 'aria-label': t('cmp.handleOf', { what: t(`cmp.what.${w}`) }) },
      h('span.cp-dlabel', null, t('cmp.handleCap')),
      h('div.cp-stops', null, stop('pull'), stop('hold')),
      h('output.cp-state', { 'aria-label': v === null ? t('cmp.unset') : null }, v === null ? '–' : t(v ? 'cmp.pulled' : 'cmp.held')));
  };

  let panel;
  if (k === 'threshold') {
    panel = h('div.cp-row', null, gauge(c.latestRequestInput), handle('press'));
  } else if (k === 'usage') {
    const total = totalOf(c, b);
    const last = c.requestInputs[c.requestInputs.length - 1];
    const tile = (n, i) => h('li', null, h('button.cp-tile', { type: 'button', 'data-cp': `tile-${i}`, 'data-ga-action': `tile:${i}`, 'aria-pressed': String(b.tiles.includes(i)), 'aria-label': t(b.tiles.includes(i) ? 'cmp.tileOut' : 'cmp.tileIn', { n: i + 1, tokens: fmt(n) }) },
      h('b.cp-tn', null, `#${i + 1}`), h('span.cp-tv', null, fmt(n))));
    panel = h('div.cp-usage', null,
      h('section.cp-block', { 'aria-label': t('cmp.requests') }, h('h3.cp-cap', null, t('cmp.requests')), h('ol.cp-tiles', null, ...c.requestInputs.map(tile))),
      h('div.cp-row', null,
        h('div.cp-dial', { role: 'group', 'aria-label': t('cmp.total') },
          h('span.cp-dlabel', null, t('cmp.total')),
          h('output.cp-big', { 'aria-label': total === null ? t('cmp.unset') : null }, total === null ? '–' : fmt(total)),
          h('span.cp-sub', null, t('cmp.line', { pct: Math.round(c.thresholdShare * 100), n: fmt(lineOf(c)) }))),
        handle('total')),
      h('div.cp-row', null, h('div.cp-last', null, h('span.cp-dlabel', null, t('cmp.latest')), gauge(last)), handle('latest')));
  } else if (k === 'tagged') {
    const inPress = (r) => b.summarizeTogether.includes(r.id);
    const jar = (r) => h('li', null, h('button.cp-jar', { type: 'button', 'data-cp': `jar-${r.id}`, 'data-ga-action': `jar:${r.id}`, 'aria-label': t(inPress(r) ? 'cmp.jarOut' : 'cmp.jarIn', { id: r.id, tag: r.tagged ?? t('cmp.jarRaw') }) },
      h('b.cp-jid', null, r.id), h('span.cp-jtag', null, r.tagged ?? t('cmp.jarRaw'))));
    const here = c.toolResults.filter(inPress);
    panel = h('div.cp-jars', null,
      h('section.cp-block', { 'aria-label': t('cmp.shelf') }, h('h3.cp-cap', null, t('cmp.shelf')), h('ul.cp-shelf', null, ...c.toolResults.filter((r) => !inPress(r)).map(jar))),
      h('section.cp-block.cp-pressbox', { 'aria-label': t('cmp.press') }, h('h3.cp-cap', null, t('cmp.press')), here.length ? h('ul.cp-shelf', null, ...here.map(jar)) : h('p.cp-empty', null, t('cmp.pressEmpty'))));
  } else if (k === 'ratio') {
    const v = b.ratioPercent;
    const step = (n) => h('button.cp-step', { type: 'button', 'data-cp': `dial-${n}`, 'data-ga-action': `dial:${n}`, 'aria-label': t(n < 0 ? 'cmp.minus' : 'cmp.plus', { n: Math.abs(n) }) }, `${n < 0 ? '−' : '+'}${Math.abs(n)}`);
    panel = h('div.cp-ratio', null,
      h('p.cp-fact', null, t('cmp.processed', { n: fmt(c.processedChars) })),
      h('p.cp-fact', null, t('cmp.original', { n: fmt(c.originalChars) })),
      h('div.cp-dial', { role: 'group', 'aria-label': t('cmp.ratio') },
        h('span.cp-dlabel', null, t('cmp.ratio')),
        h('output.cp-big', { 'aria-label': v === null ? t('cmp.unset') : null }, v === null ? '–' : `${v}%`),
        h('div.cp-steps', null, ...RATIO_STEPS.map(step))));
  } else panel = bench.panel(game);

  const probeBtn = h('button.cp-go.probe', { type: 'button', 'data-cp': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('cmp.probe.none') }, t('bench.probe'));
  const note = s.probe?.consequence ? h('div.cp-note', { role: 'status' }, h('b.cp-notehead', null, t('bench.probeTitle')), ...effects({ case: c, build: b }, s.probe.consequence).map((x) => h('p', null, x))) : null;
  return h('section.desk', { 'aria-label': t('bench.customer') },
    // the hint sits in the capsule (the shared `.hint` slot would run into a long customer slip)
    h(bench.isKeep(c) ? 'div.capsule.cp.ck' : 'div.capsule.cp', null, h('p.cp-hint', null, t(`cmp.hint.${k}`)), panel, h('div.cp-foot', null, probeBtn, note)),
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk, so keep the scroll of the capsule and put focus back on the same control.
const keep = { id: null, cap: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.cp');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.cp [data-cp]')?.dataset.cp ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-cp="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.cp-note')?.scrollIntoView({ block: 'nearest' });
  keep.probe = s.probe;
}
