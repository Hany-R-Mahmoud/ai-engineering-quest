// Reasoning plugin, part b (S026 prefix-binding; K23): the edit case (waxed blocks T1..T5, an edit pin, the service door) and the trim case (a rack with cut blocks, two trays).
// Imported by reasoning.js, which dispatches on the case kind and keeps the shared chrome (lever, probe button, note, hint, columns).
// Edit: tap the waxed blocks the edit cracks, pick up the capsule, tap a door. Trim: pick up the rack, tap the accepted or the refused tray.
// Test lane: on the copy, tap another edit pin (edit) or tap blocks to cut or restore them (trim), then probe.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, kindOf, pinsOf } from '../../engine/families/reasoning.js';

const DOORS = ['ok', 'error_400', 'discard_invalidated_and_continue'];
const NS = 'http://www.w3.org/2000/svg';
const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  return svg;
};
const CLOUD = '<path d="M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 9.5a4.2 4.2 0 0 1 .5 8.4z"/>';
const ICONS = {
  ok: '<path d="M4 21V11a8 8 0 0 1 16 0v10"/><path d="M4 21h16M12 21v-6"/>',
  error_400: '<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/><path d="m9 9 6 6M15 9l-6 6"/>',
  discard_invalidated_and_continue: '<path d="M15 3l-4 8"/><path d="M7 11h9l2 5H5z"/><path d="M8 16l-1 5M12 16v5M16 16l1 5"/>',
  accepted: '<circle cx="12" cy="12" r="8"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  refused: '<circle cx="12" cy="12" r="8"/><path d="m9 9 6 6M15 9l-6 6"/>',
  waxed: `${CLOUD}<circle cx="12" cy="14" r="2"/>`,
  cracked: `${CLOUD}<path d="M12 8l-2 3 3 2-2 4"/>`,
  cut: '<path d="M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 9.5a4.2 4.2 0 0 1 .5 8.4z" stroke-dasharray="3 3"/>',
  pin: '<path d="M9 3h6l-1 6 3 4H7l3-4z"/><path d="M12 13v8"/>',
  rack: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v14M13 5v14"/>',
};

const num = (b) => Number(b.slice(1));
const blocksOf = (c) => pinsOf(c).filter((p) => /^m\d+$/.test(p)).map((p) => `T${p.slice(1)}`);
const list = (a) => (a.length ? a.join(', ') : t('think.bind.none'));
const pinShort = (p) => (p === 'system' || p === 'tools' || p === 'append' ? t(`think.bind.pin.${p}`) : p);
const pinLong = (p) => (/^m\d+$/.test(p) ? t('think.bind.pinLong.msg', { n: p.slice(1) }) : t(`think.bind.pinLong.${p}`));
const doorName = (o) => (o == null ? t('think.unset') : t(`think.bind.door.${o}`));

// Builds, as the machine keeps them (JSON only). edit: {invalidated: null | ['T3', ...], result: door | null, copy: {change}}; trim: {allowed: bool | null, copy: {removed}}.
// A copy starts as the real state (the engine refuses it as `same`, no lamp). `invalidated` null = not touched.
export const is = (build) => 'result' in build || 'allowed' in build;
export const init = (c) => (kindOf(c) === 'edit'
  ? { invalidated: null, result: null, copy: { change: c.change } }
  : { allowed: null, copy: { removed: [...c.removed] } });

// The engine build: unset parts are left out (wrong). A door placed with no block cracked sends `invalidated: []`.
export function engineBuild(build) {
  const out = { copy: build.copy };
  if ('result' in build) {
    if (build.result != null) out.result = build.result;
    if (build.invalidated != null) out.invalidated = build.invalidated;
    else if (build.result != null) out.invalidated = [];
  } else if (build.allowed != null) out.allowed = build.allowed;
  return out;
}

export function legal({ case: c, build, held }) {
  const out = [];
  if (kindOf(c) === 'edit') out.push(...blocksOf(c).map((b) => ({ id: `crack:${b}` })), ...pinsOf(c).map((p) => ({ id: `pin:${p}` })));
  else out.push(...blocksOf(c).map((b) => ({ id: `cut:${b}` })));
  const what = kindOf(c) === 'edit' ? 'capsule' : 'rack';
  out.push(held ? { id: 'cancel' } : { id: `pick:${what}` });
  if (held) out.push(...(kindOf(c) === 'edit' ? DOORS.map((d) => ({ id: `door:${d}` })) : [{ id: 'tray:yes' }, { id: 'tray:no' }]));
  return out;
}

const toggle = (a, x) => (a.includes(x) ? a.filter((y) => y !== x) : [...a, x]).sort((p, q) => num(p) - num(q));

export function act(ctx, id) {
  const [verb, a] = id.split(':');
  const { build } = ctx;
  if (verb === 'pick') ctx.held = { piece: a };
  else if (verb === 'cancel') ctx.held = null;
  else if (verb === 'door' || verb === 'tray') {
    const field = verb === 'door' ? 'result' : 'allowed';
    const value = verb === 'door' ? a : a === 'yes';
    const same = build[field] === value;
    build[field] = value;
    ctx.held = null;
    return same ? 'same' : true; // dropping where it already sits changes nothing
  } else if (verb === 'crack') build.invalidated = toggle(build.invalidated ?? [], a);
  else if (verb === 'cut') build.copy.removed = toggle(build.copy.removed, a);
  else if (verb === 'pin') {
    const same = build.copy.change === a;
    build.copy.change = a;
    return same ? 'same' : true;
  } else return false;
  return verb === 'pick' || verb === 'cancel' ? 'same' : true;
}

// K23 tag of a door or tray as it would sit once placed, and of the commit. Taps on blocks and the lane's moves carry none.
export function tags(ctx, id) {
  const verb = id.split(':')[0];
  if (verb === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx.build));
  if (verb !== 'door' && verb !== 'tray') return [];
  const next = structuredClone(ctx.build);
  act({ build: next }, id);
  return ctx.fam.actionTags(ctx.case, engineBuild(next));
}

// The probe slip: what the copy does (its cracks and door, or its tray), or the refusal. Never the real case's answer.
export function probeLines(c, k) {
  const kind = kindOf(c);
  if (k.refused) return [t(`think.bind.refused.${kind}.${k.refused}`)];
  if (kind === 'edit') return [t('think.bind.probe.edit', { pin: pinLong(k.change), cracked: list(k.invalidated) }), t(`think.bind.probe.${k.result}`)];
  return [t('think.bind.probe.trim', { cut: list(k.removed), kept: list(k.kept) }), t(k.allowed ? 'think.bind.probe.accepted' : 'think.bind.probe.refusedTrim')];
}

// Ruling (`left` is an array): each part right or wrong against the key with K23. Probe slip (`left` null): the lines above.
export function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return consequence ? probeLines(c, consequence) : [];
  const { fields, answer } = check(c, engineBuild(build));
  const rule = 'K23';
  if (kindOf(c) === 'trim') {
    const word = (v) => (v == null ? '' : t(v ? 'think.bind.trayWord.yes' : 'think.bind.trayWord.no'));
    return [t(fields.allowed ? 'think.bind.trayRight' : build.allowed == null ? 'think.bind.trayWrongUnset' : 'think.bind.trayWrong', { set: word(build.allowed), key: word(answer.allowed), rule })];
  }
  const cracks = t(fields.invalidated ? 'think.bind.cracksRight' : 'think.bind.cracksWrong', { set: list(build.invalidated ?? []), key: list(answer.invalidated), rule });
  const door = t(fields.result ? 'think.bind.doorRight' : build.result == null ? 'think.bind.doorWrongUnset' : 'think.bind.doorWrong', { set: doorName(build.result), key: doorName(answer.result), rule });
  return [cracks, door];
}

// A block: its cloud and name on one line, its state word under them.
const blockIn = (state, name, word) => [h('span.th-bh', null, icon(ICONS[state]), h('b.th-bn', null, name)), h('span.th-bs', null, word)];
const blockCell = (name, state, tag, attrs, extra) => h(`${tag}.th-blk.${state}${extra ?? ''}`, attrs, ...blockIn(state, name, t(`think.bind.state.${state}`)));

// Edit tape: system, tools, m1..m5 and the tail as frames of four per line; each message frame has its block T under it.
function editTape(c, build, live, k) {
  const blocks = blocksOf(c);
  const cracked = live ? (k?.invalidated ?? []) : (build.invalidated ?? []);
  const here = live ? build.copy.change : c.change;
  const frames = pinsOf(c).map((p) => {
    const on = p === here;
    const pin = live
      ? h(`button.th-pin.th-ctl${on ? '.here' : ''}`, { type: 'button', 'data-th': `pin-${p}`, 'data-ga-action': `pin:${p}`, 'aria-pressed': String(on), 'aria-label': t('think.bind.pin.aria', { where: pinLong(p) }) },
        on ? icon(ICONS.pin) : null, h('span', null, pinShort(p)))
      : h(`span.th-pin${on ? '.here' : ''}`, on ? { 'aria-label': t('think.bind.pin.real', { where: pinLong(p) }) } : null, on ? icon(ICONS.pin) : null, h('span', null, pinShort(p)));
    const name = `T${p.slice(1)}`;
    let cell = h('span.th-blk.none', { 'aria-hidden': 'true' });
    if (blocks.includes(name)) {
      const state = cracked.includes(name) ? 'cracked' : 'waxed';
      cell = live
        ? blockCell(name, state, 'span', { role: 'img', 'aria-label': t('think.bind.blk.aria', { block: name, state: t(`think.bind.state.${state}`) }) })
        : blockCell(name, state, 'button', { type: 'button', 'data-th': `crack-${name}`, 'data-ga-action': `crack:${name}`, 'aria-pressed': String(state === 'cracked'), 'aria-label': t('think.bind.blk.aria', { block: name, state: t(`think.bind.state.${state}`) }) }, '.th-ctl');
    }
    return h('div.th-fr', null, pin, cell);
  });
  return h('div.th-tape', null, ...frames);
}

// Trim tape: T1..T5 in one row. Real: the cut blocks lie away (shown, not movable). Lane: each block is a button that cuts or restores it.
function trimTape(c, build, live) {
  const gone = live ? build.copy.removed : c.removed;
  return h('div.th-run', null, ...blocksOf(c).map((name) => {
    const state = gone.includes(name) ? 'cut' : 'waxed';
    const word = t(`think.bind.state.${state === 'cut' ? 'cut' : 'kept'}`);
    return live
      ? h(`button.th-blk.${state}.th-ctl`, { type: 'button', 'data-th': `cut-${name}`, 'data-ga-action': `cut:${name}`, 'aria-pressed': String(state === 'cut'), 'aria-label': t('think.bind.blk.aria', { block: name, state: word }) }, ...blockIn(state, name, word))
      : h(`span.th-blk.${state}`, { role: 'img', 'aria-label': t('think.bind.blk.aria', { block: name, state: word }) }, ...blockIn(state, name, word));
  }));
}

// What reasoning.js draws around: labels, the piece to pick up and the three panel bodies.
export function spec(game) {
  const { case: c, build: b, held, probe } = game.state;
  const k = probe?.consequence ?? null; // the copy's cracks and door, or its tray, once probed
  const edit = kindOf(c) === 'edit';
  const target = (key, on, copyHere, ic, label, sub, action) => h(`button.th-door.${key}${on ? '.on' : ''}${copyHere ? '.copy' : ''}${held ? '' : '.wait'}`, {
    type: 'button',
    'data-th': `door-${key}`,
    'data-ga-action': held ? action : null,
    'aria-pressed': String(on),
    'aria-label': t(held ? 'think.door.aria' : 'think.door.ariaNeed', { name: label, sub }),
    onclick: held ? null : (e) => { const line = e.currentTarget.closest('.desk')?.querySelector('.hint .htxt'); if (line) line.textContent = t(edit ? 'think.pickFirst' : 'think.bind.pickFirst'); },
  },
    icon(ICONS[ic]), h('span.th-dl', null, label), h('span.th-ds', null, sub),
    on ? h('span.th-here', null, t(edit ? 'think.here.capsule' : 'think.bind.here.rack')) : null,
    copyHere ? h('span.th-here.copy', null, t('think.here.copy')) : null);
  const wall = edit
    ? h('div.th-wallbody', null,
      h('p.th-set', null, icon(ICONS[c.prefixMismatchBehavior === 'error' ? 'error_400' : 'discard_invalidated_and_continue']), h('span', null, t(`think.bind.setting.${c.prefixMismatchBehavior}`))),
      h('div.th-doors', null, ...DOORS.map((d) => target(d, b.result === d, k?.result === d, d, t(`think.bind.door.${d}`), t(`think.bind.door.${d}.sub`), `door:${d}`))))
    : h('div.th-doors.two', null, ...[['yes', true], ['no', false]].map(([id, v]) => target(`tray-${id}`, b.allowed === v, k && k.allowed === v, v ? 'accepted' : 'refused', t(`think.bind.tray.${id}`), t(`think.bind.tray.${id}.sub`), `tray:${id}`)));
  return {
    piece: held ? t(edit ? 'think.pieceHeld' : 'think.bind.rackHeld') : t(edit ? 'think.piece' : 'think.bind.rackPick'),
    pick: held ? t(edit ? 'think.drop' : 'think.bind.dropRack') : t(edit ? 'think.pick' : 'think.bind.pickRack'),
    pickId: edit ? 'pick:capsule' : 'pick:rack',
    pieceIcon: edit ? null : ICONS.rack,
    real: t(edit ? 'think.real' : 'think.bind.rackReal'),
    realBody: edit ? editTape(c, b, false) : trimTape(c, b, false),
    lane: t('think.lane'),
    laneBody: edit ? editTape(c, b, true, k) : trimTape(c, b, true),
    wall: t(edit ? 'think.wall' : 'think.bind.trays'),
    wallBody: wall,
    hint: t(edit ? 'think.bind.hint.edit' : 'think.bind.hint.trim'),
    held: t(edit ? 'think.held' : 'think.bind.held.trim'),
  };
}
