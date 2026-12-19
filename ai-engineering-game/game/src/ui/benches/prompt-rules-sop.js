// Prompt-rules plugin, part b (S034 sop, K25), imported by prompt-rules.js: a five-gate rail with a file parcel. Tap-pick the stop pin and tap-drop it on the
// gate where the parcel stops; tap-pick the backup stamp or the stream coil and tap-drop it on the parcel. The what-if lane holds a copy parcel (exists,
// type, size) that probe walks down the gates. The log slip at Check is the world's, never placed. Same machine interface as prompt-rules.js.
// Build = {endsAt: gate|null, actions: ('backup'|'stream')[], copy: {exists, isConfig, sizeMB}}; held = {tool}.
// Every control carries data-ga-action: pick:<tool>, drop:gate:<gate>, drop:parcel, drop:shelf, cancel, copy:exists, copy:config, copy:size:<step>.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check } from '../../engine/families/prompt-rules.js';

const NS = 'http://www.w3.org/2000/svg';
const GATES = ['check', 'classify', 'preprocess', 'execute', 'verify'];
const TOOLS = ['pin', 'backup', 'stream'];
const SIZE_STEPS = [-1, -0.1, 0.1, 1];
const LOG = 'log_error_and_stop';
const [MIN_MB, MAX_MB] = [0.1, 9.9];

export const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  return svg;
};
const ICONS = {
  pin: '<path d="M12 22V10"/><circle cx="12" cy="6" r="4"/>',
  backup: '<path d="M8 11c0-4 1-4 1-6a3 3 0 1 1 6 0c0 2 1 2 1 6"/><path d="M5 11h14v4H5zM4 21h16"/>',
  stream: '<path d="M3 7c3-3 6-3 9 0s6 3 9 0M3 12c3-3 6-3 9 0s6 3 9 0M3 17c3-3 6-3 9 0s6 3 9 0"/>',
  yes: '<path d="m5 12 5 5 9-10"/>',
  no: '<path d="M6 6l12 12M18 6 6 18"/>',
  config: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  size: '<path d="M5 20h14l-2-11H7z"/><circle cx="12" cy="5" r="2"/>',
};

const gateName = (g) => t(`prules.sop.gate.${g}`);
const toolName = (k) => t(k === LOG ? 'prules.sop.tok.log' : `prules.sop.tool.${k}`);
const typeName = (cfg) => t(cfg ? 'prules.sop.type.config' : 'prules.sop.type.other');
const placed = (b, k) => (k === 'pin' ? b.endsAt !== null : b.actions.includes(k));

// A size step snaps to the tenth grid and never moves against its button (0.01 plus 0.1 gives 0.1, minus 0.1 stays); 0.01 plus 1 gives exactly 1.
const nudge = (x, d) => {
  const y = Math.min(MAX_MB, Math.max(MIN_MB, Math.round((x + d) * 10) / 10));
  return (y - x) * d > 0 ? y : x;
};

// The pin starts unplaced (a pin-less commit is wrong); the copy starts as the real parcel (an untouched copy is refused as `same`, no lamp burnt).
const init = (c) => ({ endsAt: null, actions: [], copy: { exists: c.file.exists, isConfig: c.file.isConfig, sizeMB: c.file.sizeMB } });
const engineBuild = ({ build }) => ({ endsAt: build.endsAt, actions: [...build.actions], copy: { ...build.copy } });

function legal({ build, held }) {
  const out = TOOLS.filter((k) => k !== held?.tool).map((k) => ({ id: `pick:${k}` }));
  if (held) {
    if (held.tool === 'pin') out.push(...GATES.filter((g) => g !== build.endsAt).map((g) => ({ id: `drop:gate:${g}` })));
    else if (!placed(build, held.tool)) out.push({ id: 'drop:parcel' });
    if (placed(build, held.tool)) out.push({ id: 'drop:shelf' });
    out.push({ id: 'cancel' });
  }
  out.push({ id: 'copy:exists' }, { id: 'copy:config' }, ...SIZE_STEPS.map((d) => ({ id: `copy:size:${d}` })));
  return out;
}

function act(ctx, id) {
  const [kind, a, b] = id.split(':');
  const { build } = ctx;
  if (kind === 'pick') ctx.held = { tool: a };
  else if (kind === 'cancel') ctx.held = null;
  else if (kind === 'drop') {
    const tool = ctx.held?.tool;
    ctx.held = null;
    if (a === 'gate') {
      if (build.endsAt === b) return 'same';
      build.endsAt = b;
    } else if (a === 'parcel') {
      if (placed(build, tool)) return 'same';
      build.actions.push(tool);
    } else if (placed(build, tool)) { // shelf: take the tool off the rail or the parcel
      if (tool === 'pin') build.endsAt = null;
      else build.actions = build.actions.filter((x) => x !== tool);
    } else return 'same';
  } else if (kind === 'copy') {
    const was = { ...build.copy };
    if (a === 'exists') build.copy.exists = !build.copy.exists;
    else if (a === 'config') build.copy.isConfig = !build.copy.isConfig;
    else build.copy.sizeMB = nudge(build.copy.sizeMB, Number(b));
    return Object.keys(was).every((f) => was[f] === build.copy[f]) ? 'same' : true;
  } else return false;
  return kind === 'pick' || kind === 'cancel' ? 'same' : true; // 'same': legal, the arrangement is unchanged (the probe slip stays)
}

// K25 tags of a commit, and of a drop as the rail would sit after it. Lane edits carry none (the what-if gives no tag).
function tags(ctx, id) {
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'drop') return [];
  const next = structuredClone(ctx.build);
  act({ build: next, held: ctx.held }, id);
  return ctx.fam.actionTags(ctx.case, engineBuild({ build: next }));
}

// Probe slip: where the copy parcel ends and what rides along (the copy's own walk, never the real parcel's).
const list = (a) => a.map(toolName).join(', ');
const probeLines = (k) => (k.refused
  ? [t(`prules.sop.refused.${k.refused}`)]
  : [t('prules.sop.probe.ends', { n: k.steps.length, gate: gateName(k.endsAt) }), t(k.actions.length ? 'prules.sop.probe.extras' : 'prules.sop.probe.none', { list: list(k.actions) })]);

// Ruling (`left` is an array): the pin and the extras, each right or wrong with K25; probe slip (`left` null): the lines above.
// The log slip is the world's, so it never counts as an attached or a missing token.
function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return consequence ? probeLines(consequence) : [];
  const { ok, answer, fields, extra, missing } = check(c, engineBuild({ build }));
  const gate = gateName(answer.endsAt);
  const given = answer.actions.filter((k) => k !== LOG);
  if (ok) return [t(answer.actions.includes(LOG) ? 'prules.sop.rightLog' : given.length ? 'prules.sop.right' : 'prules.sop.rightNone', { gate, list: list(given) })];
  const [over, short] = [extra, missing].map((a) => a.filter((k) => k !== LOG));
  return [
    fields.endsAt ? t('prules.sop.pinRight', { gate }) : build.endsAt ? t('prules.sop.pinWrong', { got: gateName(build.endsAt), gate }) : t('prules.sop.pinNone', { gate }),
    ...over.map((k) => t('prules.sop.extra', { tool: toolName(k) })),
    ...short.map((k) => t('prules.sop.missing', { tool: toolName(k) })),
    ...(over.length || short.length ? [] : [t('prules.sop.actionsRight')]),
  ];
}

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const f = c.file;
  const canProbe = game.legal().some((a) => a.id === 'probe');
  const livePin = held?.tool === 'pin';
  const liveAttach = held && !livePin && !placed(b, held.tool);

  // a tool: tap to pick it up, tap again to put it down
  const tool = (k, key) => {
    const mine = held?.tool === k;
    return h(`button.sop-tool.t-${k}${mine ? '.held' : ''}`, { type: 'button', 'data-pr': key, 'data-ga-action': mine ? 'cancel' : `pick:${k}`, 'aria-pressed': String(mine), 'aria-label': t('prules.sop.toolAria', { tool: toolName(k) }) },
      icon(ICONS[k]), h('span.sop-tname', null, toolName(k)));
  };
  const line = (glyph, text) => h('span.sop-line', null, icon(ICONS[glyph]), text);

  // the real parcel and the slot for the stamp and the coil
  const attached = TOOLS.slice(1).filter((k) => placed(b, k));
  const parcel = h('section.sop-parcel', { 'aria-label': t('prules.sop.parcel') },
    h('h3.pr-cap', null, t('prules.sop.parcel')),
    h(`div.sop-crate${f.exists ? '' : '.gone'}`, null,
      line(f.exists ? 'yes' : 'no', t('prules.sop.exists', { v: t(f.exists ? 'prules.yes' : 'prules.no') })),
      line(f.isConfig ? 'config' : 'doc', t('prules.sop.type', { v: typeName(f.isConfig), ext: f.extension })),
      line('size', t('prules.sop.size', { n: f.sizeMB }))),
    h(`div.pr-slot${liveAttach ? '.live' : ''}`, null,
      ...attached.map((k) => tool(k, `att-${k}`)),
      liveAttach || !attached.length
        ? h('button.pr-drop', { type: 'button', 'data-pr': 'attach', 'data-ga-action': liveAttach ? 'drop:parcel' : null, disabled: !liveAttach, 'aria-label': t('prules.sop.attachAria') }, t(liveAttach ? 'prules.sop.attachHere' : 'prules.sop.attachNone'))
        : null));

  const shelf = h('section.sop-shelf', { 'aria-label': t('prules.sop.shelf') },
    h('h3.pr-cap', null, t('prules.sop.shelf')),
    h('div.sop-tools', null, ...TOOLS.map((k) => (placed(b, k) ? h('div.pr-ghost.sop-ghost', { 'aria-hidden': 'true' }, toolName(k)) : tool(k, `tool-${k}`)))),
    held && placed(b, held.tool) ? h('button.pr-back', { type: 'button', 'data-pr': 'back', 'data-ga-action': 'drop:shelf' }, t('prules.sop.back')) : null);

  // the rail: one row per gate; the pin sits on the gate where the parcel stops
  const rail = h('section.sop-railbox', { 'aria-label': t('prules.sop.rail') },
    h('h3.pr-cap', null, t('prules.sop.rail')),
    h('ol.sop-rail', null, ...GATES.map((g, i) => {
      const here = b.endsAt === g;
      const slot = here ? tool('pin', 'pin')
        : livePin ? h('button.pr-drop.sop-dropg', { type: 'button', 'data-pr': `gate-${g}`, 'data-ga-action': `drop:gate:${g}`, 'aria-label': t('prules.sop.dropPin', { gate: gateName(g) }) }, t('prules.sop.dropHere'))
          : h('span.sop-empty', { 'aria-hidden': 'true' });
      return h(`li.sop-gate${here ? '.on' : ''}`, null, h('b.sop-n', null, String(i + 1)), h('span.sop-gname', null, gateName(g)), slot);
    })));

  // the what-if lane: the copy parcel, three controls, then probe
  const cp = b.copy;
  const ctl = (key, readout, ...btns) => h('div.pr-ctl', { role: 'group', 'aria-label': t(`prules.sop.f.${key}`) },
    h('span.pr-clabel', null, t(`prules.sop.f.${key}`)), h('output.pr-read', null, readout), h('div.pr-btns', null, ...btns));
  const lamp = (key, glyph, label, on, id) => h(`button.pr-opt${on ? '.on' : ''}`, { type: 'button', 'data-pr': key, 'data-ga-action': id, 'aria-pressed': String(on), 'aria-label': label, title: label }, icon(ICONS[glyph]));
  const step = (d) => h('button.pr-opt.sop-step', { type: 'button', 'data-pr': `size${d}`, 'data-ga-action': `copy:size:${d}`, 'aria-label': t(d > 0 ? 'prules.sop.sizeUp' : 'prules.sop.sizeDown', { n: Math.abs(d) }) }, `${d > 0 ? '+' : '−'}${Math.abs(d)}`);
  const probeBtn = h('button.pr-go', { type: 'button', 'data-pr': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('prules.probe.none') }, t('bench.probe'));
  const walk = (k) => h('div.sop-walk', { 'aria-hidden': 'true' }, ...GATES.map((g, i) => h(`span.sop-cell${k.steps.includes(g) ? '.lit' : ''}${k.endsAt === g ? '.stop' : ''}`, null, k.endsAt === g ? icon(ICONS.pin) : String(i + 1))));
  const note = s.probe ? h(`div.pr-note${s.probe.refused ? '.refused' : ''}`, { role: 'status' },
    s.probe.consequence ? walk(s.probe.consequence) : null,
    ...probeLines(s.probe.refused ? { refused: s.probe.refused } : s.probe.consequence).map((x) => h('p', null, x))) : null;
  const lane = h('section.pr-lane.sop-lane', { 'aria-label': t('prules.lane') },
    h('h3.pr-cap', null, t('prules.lane')),
    h('div.sop-pair', null,
      ctl('exists', t(cp.exists ? 'prules.yes' : 'prules.no'), lamp('exists', 'yes', t('prules.sop.existsAria'), cp.exists, 'copy:exists')),
      ctl('type', typeName(cp.isConfig), lamp('config', 'config', t('prules.sop.configAria'), cp.isConfig, 'copy:config'))),
    ctl('size', t('prules.sop.size.mb', { n: cp.sizeMB }), ...SIZE_STEPS.map(step), probeBtn), note);

  const hint = held
    ? h('p.hint.held.pr-hint', null, t(placed(b, held.tool) ? 'prules.sop.held.placed' : livePin ? 'prules.sop.held.pin' : 'prules.sop.held.extra', { tool: toolName(held.tool) }), h('button.putdown', { type: 'button', 'data-pr': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t('prules.sop.hint'));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.pr.sop', null, h('div.sop-left', null, parcel, shelf), rail, lane),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

export default { init, legal, act, tags, engineBuild, effects, desk };
