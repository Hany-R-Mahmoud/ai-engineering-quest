// Reasoning plugin, part a (S016 passback; K21, K22): read the packed capsule (protocol plate, past replies with their clouds, flags, tool slip role),
// tap-pick the capsule, tap the door of the service wall where it ends, pull the lever. The test lane holds a copy capsule: tap its parts to flip them, then probe.
// Part b (S026 prefix-binding, case kinds `edit` and `trim`; K23) lives in reasoning-binding.js: the case kind picks the module for init, legal, act, tags, engineBuild, effects and the three panels of the desk.
// Every control carries data-ga-action; each move is a placement on an object (the capsule on a door, or a flip of a part of the copy).
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, kindOf, menuOf } from '../../engine/families/reasoning.js';
import * as bind from './reasoning-binding.js';

const DOORS = ['ok', 'error_400', 'ignored_by_service', 'breaks_protocol', 'may_be_read_as_new_query', 'read_as_tool_feedback'];
const NS = 'http://www.w3.org/2000/svg';
// The Clerk's past replies as the capsule draws them: an illustration of the case state (the data names no counts), the last reply of a tool task calls nothing.
const REPLIES = { 'deepseek-thinking': ['call', 'call', 'plain'], 'glm-preserved-thinking': ['call', 'call', 'plain'], 'claude-thinking': ['call', 'plain'], 'qwen3-template': ['call'] };

const isPassback = (c) => kindOf(c) === 'passback';
const ruleOf = (c) => (c.protocol === 'qwen3-template' ? 'K21' : 'K22');
const doorName = (o) => (o == null ? t('think.unset') : t(`think.door.${o}`));

// build = {outcome, copy}: `outcome` is the door (null until placed: unset is wrong); `copy` = the test lane's capsule, the protocol menu's fields (a clone of the real values).
// `held` = {piece: 'capsule'} while the capsule is in hand. An untouched copy is refused by the engine as `same`, so a probe on it burns no lamp.
const init = (c) => (isPassback(c) ? { outcome: null, copy: Object.fromEntries(Object.keys(menuOf(c)).map((k) => [k, c[k]])) } : bind.init(c));
// The build tells its kind: a passback build has `outcome`, an edit `result`, a trim `allowed` (see reasoning-binding.js).
const engineBuild = ({ build }) => (bind.is(build) ? bind.engineBuild(build) : build.copy ? { ...(build.outcome == null ? {} : { outcome: build.outcome }), copy: build.copy } : {});

function legal(ctx) {
  const { build, held } = ctx;
  if (!isPassback(ctx.case)) return bind.legal(ctx);
  if (!build.copy) return [];
  const out = Object.keys(build.copy).map((f) => ({ id: `flip:${f}` }));
  out.push(held ? { id: 'cancel' } : { id: 'pick:capsule' });
  if (held) out.push(...DOORS.map((d) => ({ id: `door:${d}` })));
  return out;
}

function act(ctx, id) {
  if (bind.is(ctx.build)) return bind.act(ctx, id);
  const [kind, a] = id.split(':');
  const { build } = ctx;
  if (kind === 'pick') ctx.held = { piece: a };
  else if (kind === 'cancel') ctx.held = null;
  else if (kind === 'door') {
    const same = build.outcome === a;
    build.outcome = a;
    ctx.held = null;
    return same ? 'same' : true; // dropping the capsule where it already sits changes nothing
  } else if (kind === 'flip' && build.copy && a in build.copy) {
    const list = menuOf(ctx.case)[a];
    build.copy[a] = list[(list.indexOf(build.copy[a]) + 1) % list.length]; // the next value on the part's own menu
    return true;
  } else return false;
  return 'same'; // pick up, put down
}

// K21 or K22 tag of a door as it would sit once placed, and of the commit. Flips on the copy carry none (the what-if gives no tag).
function tags(ctx, id) {
  if (bind.is(ctx.build)) return bind.tags(ctx, id);
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'door') return [];
  const next = structuredClone(ctx.build);
  act({ build: next }, id);
  return ctx.fam.actionTags(ctx.case, engineBuild({ build: next }));
}

// The probe slip: the door the copy capsule reaches and what the wall does there. Never the real capsule's door.
function probeLines(k) {
  if (k.refused) return [t(`think.refused.${k.refused}`)];
  return [t('think.probe.reached', { door: doorName(k.outcome) }), t(`think.probe.${k.outcome}`)];
}

// Ruling (`left` is an array): the door, right or wrong against the key with its K rule. Probe slip (`left` null): the lines above.
export function effects({ case: c, build }, consequence, left = null) {
  if (!isPassback(c)) return bind.effects({ case: c, build }, consequence, left);
  if (left === null) return consequence ? probeLines(consequence) : [];
  const { fields, answer } = check(c, engineBuild({ build }));
  return [t(fields.outcome ? 'think.right' : build.outcome == null ? 'think.wrongUnset' : 'think.wrong', { set: doorName(build.outcome), key: doorName(answer.outcome), rule: ruleOf(c) })];
}

export default {
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: 1, // one what-if per case (concept): a copy capsule, never the real one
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
  ok: '<path d="M4 21V11a8 8 0 0 1 16 0v10"/><path d="M4 21h16M12 21v-6"/>',
  error_400: '<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/><path d="m9 9 6 6M15 9l-6 6"/>',
  ignored_by_service: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/><path d="M10 11v6M14 11v6"/>',
  breaks_protocol: '<circle cx="12" cy="12" r="8"/><path d="m12 4-3 6 4 2-3 8"/>',
  may_be_read_as_new_query: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .8-1 1.7M12 16.5v.5"/>',
  read_as_tool_feedback: '<path d="M6 17v-6a6 6 0 0 1 12 0v6l2 2H4z"/><path d="M10 21h4"/>',
  cloud: '<path d="M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 9.5a4.2 4.2 0 0 1 .5 8.4z"/>',
  seal: '<circle cx="12" cy="12" r="7"/><path d="m9 12 2 2 4-4"/>',
  capsule: '<rect x="3" y="8" width="18" height="8" rx="4"/><path d="M12 8v8"/>',
};

// Which clouds the replies carry in the capsule state `f` (the case, or the case with the copy laid over it): [{n, signed?} | null, ...] per reply.
function cloudsOf(f) {
  const kinds = REPLIES[f.protocol];
  const n = kinds.length;
  const all = kinds.map((_, i) => i + 1);
  let picks;
  if (f.protocol === 'deepseek-thinking') picks = { full: all, missing: all.map(() => null), only_for_replies_with_tool_calls: all.map((x, i) => (kinds[i] === 'call' ? x : null)) }[f.reasoningPassedBack];
  else if (f.protocol === 'glm-preserved-thinking') picks = f.reasoningPassedBack === 'full_reordered' ? [2, 1, ...all.slice(2)] : all; // two clouds swapped: reply 1 holds the cloud of reply 2
  else picks = all;
  return picks.slice(0, n).map((x) => (x == null ? null : { n: x, signed: f.protocol === 'claude-thinking' ? f.blocksStoredWithSignature : null }));
}

const valueWord = (field, v) => t(`think.v.${field}.${v}`);

// One capsule drawn from the state `f`. `live` = true on the copy: the parts of the protocol's menu are buttons that flip to the next value.
function view(f, live) {
  const kinds = REPLIES[f.protocol];
  const clouds = cloudsOf(f);
  const ctl = (field, cls, ...kids) => (live && field in menuOf(f)
    ? h(`button.${cls}.th-ctl`, { type: 'button', 'data-th': `flip-${field}`, 'data-ga-action': `flip:${field}`, 'aria-label': t('think.flip', { part: t(`think.f.${field}`), now: valueWord(field, f[field]) }) }, ...kids)
    : h(`span.${cls}`, null, ...kids));
  const slip = (kind, i) => {
    const cl = clouds[i];
    const bit = cl
      ? h('span.th-cloud.on', null, icon(ICONS.cloud), h('b', null, String(cl.n)), cl.signed === null ? null : h(`span.th-seal.${cl.signed ? 'on' : 'off'}`, null, cl.signed ? icon(ICONS.seal) : t('think.seal.none')))
      : h('span.th-cloud.none', null, t('think.cloud.none'));
    return h('span.th-slip', { role: 'group', 'aria-label': `${t('think.slip', { n: i + 1, kind: t(`think.kind.${kind}`) })} ${cl ? t('think.cloud.has', { n: cl.n }) : t('think.cloud.lack')}` },
      h('span.th-sh', null, h('b.th-n', null, String(i + 1)), h('span.th-kind', null, t(`think.kind.${kind}`))), bit);
  };
  const rackField = f.protocol === 'claude-thinking' ? 'blocksStoredWithSignature' : 'reasoningPassedBack';
  const rack = f.protocol === 'qwen3-template' ? null : ctl(rackField, 'th-rack', ...kinds.map(slip));
  const lamp = (field, on, word) => ctl(field, 'th-lamp', h(`span.th-dot${on ? '.on' : ''}`), h('span.th-lt', null, word));
  const flags = [];
  if (f.protocol === 'deepseek-thinking') flags.push(lamp('requestHasTools', f.requestHasTools, t('think.lamp.tools', { v: valueWord('requestHasTools', f.requestHasTools) })));
  if (f.protocol === 'glm-preserved-thinking') flags.push(lamp('clearThinking', f.clearThinking, t('think.lamp.clear', { v: valueWord('clearThinking', f.clearThinking) })));
  const result = f.protocol === 'qwen3-template'
    ? h('span.th-qwen', null,
      slip('call', 0),
      h('span.th-result', null, h('span.th-rt', null, t('think.result')), ctl('toolResultSentAs', 'th-role', t('think.role', { role: f.toolResultSentAs }))))
    : null;
  return h('div.th-view', null,
    h('div.th-plate', null, h('span.th-emblem', { 'aria-hidden': 'true' }, t(`think.proto.${f.protocol}`).charAt(0)), h('b.th-pname', null, t(`think.proto.${f.protocol}`))),
    rack, result,
    flags.length ? h('div.th-flags', null, ...flags) : null);
}

// Part a's panels: the packed capsule, its copy on the test lane, the six doors of the service wall.
function passbackSpec(game) {
  const { case: c, build: b, held, probe } = game.state;
  const k = probe?.consequence ?? null; // the door the copy reached, when the probe has run
  const door = (o) => {
    const here = b.outcome === o;
    const copyHere = k && k.outcome === o;
    const label = t(`think.door.${o}`);
    const sub = t(`think.door.${o}.sub`);
    return h(`button.th-door.${o}${here ? '.on' : ''}${copyHere ? '.copy' : ''}${held ? '' : '.wait'}`, {
      type: 'button',
      'data-th': `door-${o}`,
      'data-ga-action': held ? `door:${o}` : null,
      'aria-pressed': String(here),
      'aria-label': t(held ? 'think.door.aria' : 'think.door.ariaNeed', { name: label, sub }),
      onclick: held ? null : (e) => say(e.currentTarget, t('think.pickFirst')),
    },
      icon(ICONS[o]),
      h('span.th-dl', null, label),
      h('span.th-ds', null, sub),
      here ? h('span.th-here', null, t('think.here.capsule')) : null,
      copyHere ? h('span.th-here.copy', null, t('think.here.copy')) : null);
  };

  return {
    piece: held ? t('think.pieceHeld') : t('think.piece'), pick: held ? t('think.drop') : t('think.pick'), pickId: 'pick:capsule', pieceIcon: ICONS.capsule,
    pickFirst: t('think.pickFirst'),
    real: t('think.real'), realBody: view(c, false),
    lane: t('think.lane'), laneBody: view({ ...c, ...b.copy }, true),
    wall: t('think.wall'), wallBody: h('div.th-doors', null, ...DOORS.map(door)),
    hint: t('think.hint'), held: t('think.held'),
  };
}

// The desk of both parts: the case's ask, three numbered panels (the real piece, the test lane with its probe, the wall), the hint and the lever.
function desk(game) {
  const s = game.state;
  const c = s.case;
  const sp = isPassback(c) ? passbackSpec(game) : bind.spec(game);
  const lever = h('button.lever', { type: 'button', 'data-ga-action': 'send' },
    h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
    h('span.lbl', null, t('bench.send')));
  const held = s.held;
  const canProbe = game.legal().some((a) => a.id === 'probe');
  const k = s.probe?.consequence ?? null;
  const lines = (x) => (isPassback(c) ? probeLines(x) : bind.probeLines(c, x));

  const piece = h('button.th-piece', { type: 'button', 'data-th': 'piece', 'data-ga-action': held ? 'cancel' : sp.pickId, 'aria-pressed': String(Boolean(held)), 'aria-label': sp.pick }, icon(sp.pieceIcon ?? ICONS.capsule), h('span', null, sp.piece));
  const probeBtn = h('button.th-go', { type: 'button', 'data-th': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, 'aria-label': canProbe ? t('think.probeAria') : t('think.probe.none'), title: canProbe ? t('think.probeAria') : t('think.probe.none') }, t('bench.probe'));
  const note = s.probe ? h(`div.th-note${s.probe.refused ? '.refused' : ''}`, { role: 'status' }, ...lines(s.probe.refused ? s.probe : k).map((x) => h('p', null, x))) : null;
  const hint = held
    ? h('p.hint.held.th-hint', null, sp.held, h('button.putdown', { type: 'button', 'data-th': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', { role: 'status' }, h('span.htxt', null, sp.hint));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.th', null,
      h('p.th-ask', null, h('b', null, t('think.asked')), ` ${c.ask}`),
      h('div.th-cols', null,
        h('section.th-panel.real', { 'aria-label': sp.real },
          h('div.th-head', null, h('h3.th-cap', null, h('b.th-num', null, '1'), sp.real), piece),
          sp.realBody),
        h('section.th-panel.wall', { 'aria-label': sp.wall },
          h('div.th-head', null, h('h3.th-cap', null, h('b.th-num', null, '2'), sp.wall)),
          h('p.th-cue', null, t(held ? 'think.wallCueHeld' : 'think.wallCue')),
          sp.wallBody),
        h('section.th-panel.copy', { 'aria-label': sp.lane },
          h('div.th-head', null, h('h3.th-cap', null, h('b.th-num', null, '3'), sp.lane), probeBtn),
          h('p.th-cue', null, t('think.laneTip')),
          sp.laneBody,
          note))),
    hint,
    lever);
}

const say = (el, text) => { const line = el.closest('.desk')?.querySelector('.hint .htxt'); if (line) line.textContent = text; };

// Every action redraws the desk, so keep the capsule's scroll, put focus back on the same control, and show the probe note after a probe.
const keep = { id: null, cap: 0, focus: null, probe: null, held: false, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.th');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.th [data-th]')?.dataset.th ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-th="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.th-note')?.scrollIntoView({ block: 'nearest' });
  if (s.held && !keep.held) cap.querySelector('.th-panel.wall')?.scrollIntoView({ block: 'start' }); // the doors may sit below the fold on a phone
  keep.probe = s.probe;
  keep.held = Boolean(s.held);
}
