// Prefix-cache plugin, strip kind (S020; S040 draws the same strip desk): read the last capsule's strip and the new one, put the scissors on
// the block edge where reuse ends, pull the lever. The test lane holds a copy of the new strip: edit a block, undo its change (back to the old strip's version), swap, drop or add a block, then probe
// (interface: ui/benches/index.js). The kv-work kind (S019, cases with `positions`) is prefix-cache-kv.js; the default export dispatches on it.
// Every control carries data-ga-action (tap a block edge to cut there; tap-pick a lane tool, then tap a block of the copy).
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, boundaries, ruleOf } from '../../engine/families/prefix-cache.js';
import kv from './prefix-cache-kv.js';
import { withMode, routeByCase } from './mode-plugin.js';
import rollback from './prefix-cache-rollback.js';
import speculative from './prefix-cache-speculative.js';
import spanCoverage from './prefix-cache-span.js';

const NS = 'http://www.w3.org/2000/svg';
const TOOLS = ['edit', 'undo', 'swap', 'drop', 'add'];
const MAX_COPY = 10; // blocks on the test lane
const NEW_TOKENS = 100; // size of a block added on the lane

const isKv = (c) => 'positions' in c;
const tokens = (n) => n.toLocaleString('en-US');
const sumOf = (blocks) => blocks.reduce((s, b) => s + b.tokens, 0);

// build = {seam, copy}: `seam` = token offset of the scissors (null until placed: 0 is a real answer), `copy` = the test lane's strip.
// `held` = {tool} while a lane tool is in hand.
const init = (c) => ({ seam: null, copy: structuredClone(c.next) });
const engineBuild = ({ build }) => ({ ...(build.seam !== null && { seam: build.seam }), copy: build.copy }); // copy always travels: an untouched one is refused, no lamp

// the old strip's block with the same id, when the copy's block differs from it (what the undo tool puts back)
const was = (c, b) => c.previous.find((p) => p.id === b.id && (p.version !== b.version || p.tokens !== b.tokens)) ?? null;
const usable = (tool, i, copy, c) => ({ edit: i < copy.length, undo: i < copy.length && Boolean(was(c, copy[i])), swap: i < copy.length - 1, drop: copy.length > 1 && i < copy.length, add: copy.length < MAX_COPY })[tool];

function legal({ case: c, build, held }) {
  const out = boundaries(c).map((_, i) => ({ id: `seam:${i}` }));
  out.push(...TOOLS.filter((x) => x !== held?.tool).map((x) => ({ id: `pick:${x}` })));
  if (held) {
    for (let i = 0; i <= build.copy.length; i += 1) usable(held.tool, i, build.copy, c) && out.push({ id: `${held.tool}:${i}` });
    out.push({ id: 'cancel' });
  }
  return out;
}

const bump = (v) => (typeof v === 'number' ? v + 1 : `${v}+`);
const fresh = (copy) => {
  let n = 1;
  while (copy.some((b) => b.id === `extra-${n}`)) n += 1;
  return { id: `extra-${n}`, version: 1, tokens: NEW_TOKENS };
};

// true: the lane's arrangement changed (the machine wipes the probe slip); 'same': a legal move that changes nothing for the probe (pick up, cancel),
// and the scissors: the probe describes the copy only, so placing the scissors keeps its slip.
function act(ctx, id) {
  const [kind, a] = id.split(':');
  const { build, case: c } = ctx;
  const i = Number(a);
  const { copy } = build;
  if (kind === 'seam') {
    const at = boundaries(c)[i];
    if (at === undefined) return false;
    build.seam = at;
    return 'same';
  }
  if (kind === 'pick' && TOOLS.includes(a)) ctx.held = { tool: a };
  else if (kind === 'cancel') ctx.held = null;
  else if (TOOLS.includes(kind) && usable(kind, i, copy, c)) {
    if (kind === 'edit') copy[i] = { ...copy[i], version: bump(copy[i].version) };
    else if (kind === 'undo') copy[i] = { ...was(c, copy[i]) };
    else if (kind === 'swap') [copy[i], copy[i + 1]] = [copy[i + 1], copy[i]];
    else if (kind === 'drop') copy.splice(i, 1);
    else copy.splice(i, 0, fresh(copy));
    return true;
  } else return false;
  return 'same';
}

// K12 to K15 tags of a commit, and of the scissors as they would sit. Lane edits carry none (the what-if gives no tag).
function tags(ctx, id) {
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'seam') return [];
  const next = structuredClone(ctx.build);
  act({ build: next, case: ctx.case }, id);
  return ctx.fam.actionTags(ctx.case, engineBuild({ build: next }));
}

const FIELDS = ['firstChangeAtToken', 'reusedTokens', 'recomputedTokens'];

// Ruling (`left` is an array): each number right or wrong against the key, with the rule behind the case. The desk draws its own probe slip.
export function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return [];
  const { fields, answer, placed } = check(c, engineBuild({ build }));
  const rule = ruleOf(c);
  return FIELDS.map((f) => {
    const vars = { field: t(`pcache.f.${f}`), key: tokens(answer[f]), set: placed ? tokens(placed[f]) : '', rule };
    return t(fields[f] ? 'pcache.right' : placed ? 'pcache.wrong' : 'pcache.wrongUnset', vars);
  });
}

const strip = { init, legal, act, tags, engineBuild, desk: (game) => desk(game), effects, after: (root, game) => after(root, game) };
const by = (c) => (isKv(c) ? kv : strip);

export default withMode({
  init: (c) => by(c).init(c),
  legal: (ctx) => by(ctx.case).legal(ctx),
  act: (ctx, id) => by(ctx.case).act(ctx, id),
  tags: (ctx, id) => by(ctx.case).tags(ctx, id),
  engineBuild: (ctx) => ('withCache' in ctx.build ? kv : strip).engineBuild(ctx),
  desk: (game) => by(game.state.case).desk(game),
  maxProbes: 1, // one what-if per case (concept): a copy of the new strip or a position count, never the real one
  effects: (ctx, consequence, left) => by(ctx.case).effects(ctx, consequence, left),
  after: (root, game) => game.state.case && by(game.state.case).after(root, game),
}, (c) => ['rollback', 'speculative', 'span-coverage'].includes(c.mode), routeByCase((c) => (c.mode === 'rollback' ? rollback : c.mode === 'speculative' ? speculative : spanCoverage)));

const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  return svg;
};
const ICONS = {
  edit: '<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M14 6l4 4"/>',
  swap: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
  drop: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9l6 6M15 9l-6 6"/>',
  undo: '<path d="M9 5 4 10l5 5"/><path d="M4 10h10a6 6 0 0 1 0 12h-3"/>',
  add: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/>',
  cut: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 7.5 20 19M8.5 16.5 20 5"/>',
};

// A block's name: a plain word for the ids the data uses, the id itself otherwise.
const nameOf = (id) => {
  const key = `pcache.block.${/^extra-/.test(id) ? 'extra' : id}`;
  const word = t(key);
  return word === key ? id.replace(/-/g, ' ') : word;
};
const versionOf = (v) => (typeof v === 'number' ? (v === 1 ? null : `v${v}`) : v);

// One block as a tile: name, token count, the version when it is a visible quantity (a time, a balance). Width = log of the tokens (the floor is in css).
function tile(b, i, { act: id, label, state, tag = 'div' }) {
  const ver = versionOf(b.version);
  const parts = [
    h('span.pc-name', null, nameOf(b.id)),
    h('b.pc-tok', null, tokens(b.tokens)),
    ver ? h('span.pc-ver', null, ver) : null,
    state ? h('span.pc-state', null, t(`pcache.state.${state}`)) : null,
  ];
  const el = id
    ? h(`button.pc-block.live${state ? `.${state}` : ''}`, { type: 'button', 'data-pc': `blk-${i}`, 'data-ga-action': id, 'aria-label': label }, ...parts)
    : h(`${tag}.pc-block${state ? `.${state}` : ''}`, { 'aria-label': label, role: 'group' }, ...parts);
  el.style.setProperty('--grow', String(Math.max(1, Math.log10(b.tokens)).toFixed(2)));
  return el;
}

const blockLabel = (b, i) => t('pcache.blockAria', { n: i + 1, name: nameOf(b.id), tokens: tokens(b.tokens), ver: versionOf(b.version) ? t('pcache.verAria', { v: versionOf(b.version) }) : '' });

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const k =s.probe?.consequence ?? null; // the copy's own numbers, when the probe has run
  const canProbe = game.legal().some((a) => a.id === 'probe');
  const marks = boundaries(c);
  const placed = b.seam === null ? null : check(c, { seam: b.seam }).placed;
  const total = sumOf(c.next);

  const oldLane = h('section.pc-lane.old', { 'aria-label': t('pcache.old') },
    h('h3.pc-cap', null, t('pcache.old'), h('span.pc-sum', null, t('pcache.sum', { n: tokens(sumOf(c.previous)) }))),
    h('ol.pc-strip', null, ...c.previous.map((x, i) => h('li.pc-cell', null, tile(x, i, { label: blockLabel(x, i) })))));

  // a cut slot sits on each block edge of the new strip; the placed one shows the scissors
  const cut = (i, side) => {
    const on = b.seam === marks[i];
    return h(`button.pc-cut.${side}${on ? '.on' : ''}`, {
      type: 'button', 'data-pc': `cut-${i}`, 'data-ga-action': `seam:${i}`, 'aria-pressed': String(on),
      'aria-label': t(marks[i] === 0 ? 'pcache.cutStart' : 'pcache.cutAfter', { n: tokens(marks[i]) }),
    }, h('span.pc-line'), on ? icon(ICONS.cut) : null);
  };
  const newLane = h('section.pc-lane.new', { 'aria-label': t('pcache.new') },
    h('h3.pc-cap', null, t('pcache.new'), h('span.pc-sum', null, t('pcache.sum', { n: tokens(total) }))),
    h('ol.pc-strip', null, ...c.next.map((x, i) => h('li.pc-cell', null, tile(x, i, { label: blockLabel(x, i) }), i === 0 ? cut(0, 'lead') : null, cut(i + 1, 'edge')))));
  // outside the scroll box, so the player's own numbers stay readable on a phone
  const readout = h('p.pc-read', { role: 'status' }, placed ? t('pcache.cutRead', { seam: tokens(placed.firstChangeAtToken), reused: tokens(placed.reusedTokens), redone: tokens(placed.recomputedTokens), total: tokens(total) }) : t('pcache.cutUnset'));

  const tool = (name) => h('button.pc-tool', { type: 'button', 'data-pc': `tool-${name}`, 'data-ga-action': held?.tool === name ? 'cancel' : `pick:${name}`, 'aria-pressed': String(held?.tool === name), 'aria-label': t(`pcache.tool.${name}`), title: t(`pcache.tool.${name}`) }, icon(ICONS[name]));
  const probeBtn = h('button.pc-go', { type: 'button', 'data-pc': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('pcache.probe.none') }, t('bench.probe'));
  let note = null;
  if (s.probe?.refused) note = h('div.pc-note.refused', { role: 'status' }, h('p', null, t(`pcache.refused.${s.probe.refused}`)));
  else if (k) note = h('div.pc-note', { role: 'status' }, h('p', null, t('pcache.probe.reads', { first: tokens(k.firstChangeAtToken), reused: tokens(k.reusedTokens), redone: tokens(k.recomputedTokens), total: tokens(k.newRequestTokens) })));
  const slot = (i) => (held?.tool === 'add' && usable('add', i, b.copy, c)
    ? h('li.pc-cell.slot', null, h('button.pc-add', { type: 'button', 'data-pc': `slot-${i}`, 'data-ga-action': `add:${i}`, 'aria-label': t('pcache.act.add', { n: i + 1 }) }, icon(ICONS.add)))
    : null);
  const copyLane = h('section.pc-lane.copy', { 'aria-label': t('pcache.lane') },
    h('div.pc-head', null, h('h3.pc-cap', null, t('pcache.lane'), h('span.pc-sum', null, t('pcache.sum', { n: tokens(sumOf(b.copy)) }))), h('div.pc-tools', null, ...TOOLS.map(tool), probeBtn)),
    h('ol.pc-strip', { 'aria-label': t('pcache.laneAria', { n: b.copy.length }) },
      ...b.copy.flatMap((x, i) => [slot(i), h('li.pc-cell', null, tile(x, i, {
        act: held && held.tool !== 'add' && usable(held.tool, i, b.copy, c) ? `${held.tool}:${i}` : null,
        label: held && held.tool === 'undo' && !usable('undo', i, b.copy, c) ? blockLabel(x, i) : held && held.tool !== 'add' ? t(`pcache.act.${held.tool}`, { n: i + 1 }) : blockLabel(x, i),
        state: k && !s.probe?.refused ? (i < k.matchedBlocks ? 'kept' : 'redo') : null,
      }))]),
      slot(b.copy.length)),
    note);

  const hint = held
    ? h('p.hint.held.pc-hint', null, t(`pcache.held.${held.tool}`), h('button.putdown', { type: 'button', 'data-pc': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t('pcache.hint'));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.pc', null, c.story ? h('p.pc-story', null, c.story) : null, h('div.pc-lanes', null, h('div.pc-left', null, h('div.pc-real', null, oldLane, newLane), readout), copyLane)),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk, so keep the scroll of the capsule and the strips, and put focus back on the same control.
const keep = { id: null, cap: 0, real: 0, copy: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.pc');
  if (!cap || s.phase !== 'bench' || !s.build?.copy) return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.pc [data-pc]')?.dataset.pc ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, real: 0, copy: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  for (const [name, sel] of [['real', '.pc-real'], ['copy', '.pc-lane.copy .pc-strip']]) {
    const box = cap.querySelector(sel);
    box.scrollLeft = keep[name];
    box.addEventListener('scroll', () => { keep[name] = box.scrollLeft; });
  }
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-pc="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.pc-note')?.scrollIntoView({ block: 'nearest' }); // show the copy's numbers
  keep.probe = s.probe;
}
