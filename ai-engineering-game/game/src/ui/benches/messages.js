// Messages plugin (S007): connect ribbons to hooks, pin faulty slips, drag a misplaced slip, pull the lever.
// Its state, moves, legal actions, tags and desk view live here (interface: ui/benches/index.js).
// Every control carries data-ga-action for the action it triggers right now (tap-pick, then tap-drop); drags are wired in app.js.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { strip } from '../strip.js';
import { applyBuild, solve } from '../../engine/families/messages.js';
import { withMode, routeByCase } from './mode-plugin.js';
import links from './messages-links.js';
import packet from './messages-packet.js';
import provenance from './messages-provenance.js';
import v6 from './messages-v6.js';

const TONE = { system: 'sys', user: 'usr', assistant: 'ast', tool: 'tol' };
const NS = 'http://www.w3.org/2000/svg';
const KEEP_OF = { id_swap: 'K7', missing_result: 'K5', unknown_call_id: 'K5', system_not_first: 'K2', bad_arguments_not_reported: 'K6' };

// Ids are read by sight: each id has its own colour and shape (0 circle, 1 square, 2 diamond, 3 hexagon for an id no call holds), never colour alone.
const allCalls = (c) => c.messages.filter((m) => m.role === 'assistant').flatMap((m) => m.tool_calls ?? []);
const idIndex = (c, id) => { const i = allCalls(c).findIndex((x) => x.id === id); return i < 0 || i > 2 ? 3 : i; };
// an id stays on one line (the slips are sized for it)
const idTag = (c, id) => { const [, head = '', rest] = /^(call_)?(.*)$/.exec(id); return h(`span.idt.s${idIndex(c, id)}`, null, h('i.shp', { 'aria-hidden': 'true' }), head, rest); };
// a tool name may wrap only after an underscore, never inside a word
const breakable = (name) => name.split('_').flatMap((p, i, a) => (i < a.length - 1 ? [`${p}_`, h('wbr')] : [p]));
let moved = false; // the first-capsule cue goes away for good after the player's first move
let note = null; // the short line that says what the last move did (and how to undo it); a new capsule clears it
let bump = null; // the tool slip (original index) whose ribbon now shares a hook with the one just moved; the next move clears it
const keep = { id: null, top: 0, left: 0, focus: null, wired: false, ro: null, parts: null }; // parts: the player's own choice for the legend (null = automatic: on the first capsule until the first move)

// build = {order: original slip indexes as sent, wires: {tool slip: call id}, pins: [original index, -1 = the end gap]}
const init = (c) => { note = null; bump = null; keep.id = c.id; keep.top = 0; keep.left = 0; keep.focus = null; return { order: c.messages.map((_, i) => i), wires: {}, pins: [] }; };
const engineBuild = ({ case: c, build }) => ({
  order: build.order,
  wires: build.wires,
  pins: build.pins.map((o) => (o === -1 ? c.messages.length : build.order.indexOf(o))),
});

function legal({ case: c, build, held }) {
  const msgs = build.order.map((i) => c.messages[i]);
  const calls = c.messages.filter((m) => m.role === 'assistant').flatMap((m) => m.tool_calls ?? []);
  const out = [];
  if (!held) {
    msgs.forEach((m, p) => {
      if (m.role === 'tool') out.push({ id: `pick:ribbon:${build.order[p]}` });
      out.push({ id: `pick:slip:${p}` });
    });
  } else if (held.kind === 'ribbon') {
    out.push(...calls.map((call) => ({ id: `wire:${held.tool}:${call.id}` })), { id: 'cancel' });
    // tapping another ribbon swaps the pick, so no ribbon is a dead control while one is held
    msgs.forEach((m, p) => { if (m.role === 'tool' && build.order[p] !== held.tool) out.push({ id: `pick:ribbon:${build.order[p]}` }); });
  } else {
    for (let to = 0; to < msgs.length; to++) if (to !== held.pos) out.push({ id: `move:${held.pos}:${to}` });
    out.push({ id: 'cancel' });
  }
  for (let p = 0; p <= msgs.length; p++) out.push({ id: `pin:${p}` });
  return out;
}

function act(ctx, id) {
  const [kind, a, b] = id.split(':');
  const { build } = ctx;
  // pick and cancel are legal but leave the arrangement as it was ('same'), so a paid probe slip survives them
  if (kind === 'pick') {
    ctx.held = a === 'ribbon' ? { kind: 'ribbon', tool: +b } : { kind: 'slip', pos: +b };
    return 'same';
  }
  if (kind === 'cancel') {
    ctx.held = null;
    return 'same';
  }
  if (kind === 'wire') {
    const c = ctx.case;
    const tools = c.messages.flatMap((m, i) => (m.role === 'tool' ? [i] : []));
    const slipOf = (i) => t('bench.slip', { n: build.order.indexOf(i) + 1 });
    const idOf = (i) => build.wires[i] ?? c.messages[i].tool_call_id;
    const other = tools.find((i) => i !== +a && idOf(i) === b); // a ribbon already hangs on this hook: it stays, so two now share it
    build.wires[+a] = b;
    ctx.held = null;
    const calls = allCalls(c);
    const name = (id) => calls.find((x) => x.id === id)?.name ?? id;
    const free = calls.find((x) => !tools.some((i) => idOf(i) === x.id)); // the hook no ribbon hangs on now
    bump = other !== undefined && free ? other : null;
    note = bump === null
      ? t('move.wire', { slip: slipOf(+a), call: name(b) })
      : t('move.wireShared', { slip: slipOf(+a), call: name(b), other: slipOf(other), free: name(free.id) });
  } else if (kind === 'move') {
    const [x] = build.order.splice(+a, 1);
    build.order.splice(+b, 0, x);
    ctx.held = null;
    note = t('move.slip', { n: +b + 1 });
  } else if (kind === 'pin') {
    const o = +a === ctx.case.messages.length ? -1 : build.order[+a];
    const at = build.pins.indexOf(o);
    if (at >= 0) build.pins.splice(at, 1);
    else build.pins.push(o);
    note = t(at >= 0 ? 'move.unpin' : 'move.pin', { where: +a === ctx.case.messages.length ? t('bench.end') : t('bench.slip', { n: +a + 1 }) });
  } else return false;
  if (kind !== 'wire') bump = null;
  moved = true;
  return true;
}

function tags(ctx, id) {
  const [kind, a, b] = id.split(':');
  const { case: c, build } = ctx;
  if (kind === 'wire') {
    const m = c.messages[+a];
    const call = c.messages.flatMap((x) => x.tool_calls ?? []).find((x) => x.id === b);
    return [m.result_of === call?.name || m.result_of === 'error' ? 'K4:follow' : 'K7:violate'];
  }
  if (kind === 'move') return build.order[+a] !== undefined && c.messages[build.order[+a]].role === 'system' && +b === 0 ? ['K2:follow'] : [];
  if (kind === 'pin') {
    const d = ctx.fam.consequence(c, engineBuild(ctx)).find((x) => x.index === +a);
    return d ? [`${KEEP_OF[d.defect]}:follow`] : [];
  }
  if (kind === 'send') {
    const r = ctx.fam.check(c, engineBuild(ctx));
    const d = r.left.find((x) => !engineBuild(ctx).pins.includes(x.index));
    return r.ok ? [] : [`${KEEP_OF[(d ?? r.left[0])?.defect] ?? 'K5'}:violate`];
  }
  return [];
}

// Probe slip: what the Clerk reads and what the tray holds, in the same two lines for every capsule (no slip numbers, no verdict).
function probeLines({ case: c, build }, consequence) {
  const by = (k) => consequence.filter((d) => d.defect === k);
  const missing = new Set(by('missing_result').map((d) => d.call));
  const msgs = applyBuild(c, build);
  const result = (call) => (missing.has(call.name) ? null : msgs.find((m) => m.role === 'tool' && m.tool_call_id === call.id)?.content);
  const read = msgs.flatMap((m) => m.tool_calls ?? []).map((call) => { const got = result(call); return got == null ? t('probe.pairNone', { name: call.name, id: call.id }) : t('probe.pair', { name: call.name, result: got }); });
  return [
    t('probe.reads', { list: read.join(' · ') }),
    `${t('probe.tray', { waiting: missing.size, stray: by('unknown_call_id').length })} ${t(by('system_not_first').length ? 'probe.rulesLate' : 'probe.rulesFirst')}`,
  ];
}

// Ruling only (`left` is an array): one line per defect the capsule hits, with its slip number, plus the slips held but not at fault.
// Probe slip (`left` null): probeLines, nothing that names a slip or says clean.
export function effects(ctx, consequence, left = null) {
  if (left === null) return probeLines(ctx, consequence);
  const { case: c, build } = ctx;
  const len = c.messages.length;
  const lines = consequence.map((d) => t(`effect.${d.defect}`, { where: d.index < len ? t('bench.slip', { n: d.index + 1 }) : t('bench.end'), call: d.call, id: d.id, shows: d.shows }));
  if (left) {
    const atFault = new Set(left.map((d) => d.index));
    for (const p of build.pins.map((o) => (o === -1 ? len : build.order.indexOf(o))).filter((p) => !atFault.has(p))) lines.push(p === len ? t('effect.heldEnd') : t('effect.held', { where: t('bench.slip', { n: p + 1 }) }));
  }
  return lines.length ? lines : [t('effect.clean')];
}

// Win ruling only: what the player's move did about each defect the capsule had (pinned stays in the capsule, fixed is gone), from the engine's consequence.
function won({ case: c }, consequence) {
  const len = c.messages.length;
  const left = new Map(consequence.map((d) => [d.defect, d]));
  const lines = solve(c).defects.map(({ defect }) => {
    const d = left.get(defect);
    return d ? t(`win.pinned.${defect}`, { where: d.index < len ? t('bench.slip', { n: d.index + 1 }) : t('bench.end'), call: d.call, id: d.id }) : t(`win.fixed.${defect}`);
  });
  return lines.length ? [...new Set(lines)] : [t('win.clean')];
}

export default withMode({
  won,
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: 3, // build bench: three probes, each shows what the world does with the capsule as it stands
  // the ruling names the rules behind the key's defects and behind what the player left in the capsule
  rulingAnswer: (r) => (r.left && r.answer.defects ? { defects: [...r.left, ...r.answer.defects] } : r.answer),
  effects,
  after: (root, game) => {
    const s = game.state;
    const desk = root.querySelector('.desk');
    const cap = desk?.querySelector('.capsule');
    if (!desk || !cap || !s.case) return;
    if (!keep.wired) {
      keep.wired = true;
      document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.desk [data-msg]')?.dataset.msg ?? null; });
    }
    if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, top: 0, left: 0, focus: null });
    cap.scrollTop = keep.top;
    cap.scrollLeft = keep.left;
    cap.addEventListener('scroll', () => { keep.top = cap.scrollTop; keep.left = cap.scrollLeft; }, { passive: true });
    if (s.phase === 'bench' && !s.held && document.activeElement === document.body && keep.focus) desk.querySelector(`[data-msg="${keep.focus}"]`)?.focus({ preventScroll: true });
    const redraw = () => {
      if (!desk.isConnected) return;
      drawRibbons(desk, game);
    };
    redraw();
    keep.ro?.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      keep.ro = new ResizeObserver(redraw);
      keep.ro.observe(cap);
      const slips = cap.querySelector('.slips');
      if (slips) keep.ro.observe(slips);
    }
    document.fonts?.ready?.then(redraw);
  },
}, (c) => 'references' in c || ['packet', 'provenance-links', 'objective-links', 'offset-links', 'shared-links', 'wire-replies'].includes(c.mode), routeByCase((c) => {
  if ('references' in c) return links;
  if (c.mode === 'provenance-links') return provenance;
  if (c.mode === 'objective-links') return v6.objectiveLinks;
  if (c.mode === 'offset-links') return v6.offsetLinks;
  if (c.mode === 'shared-links') return v6.sharedLinks;
  if (c.mode === 'wire-replies') return v6.wireReplies;
  return 'updates' in c ? packet.state : packet.packets;
}));

function desk(game) {
  const s = game.state;
  const c = s.case;
  const held = s.held;
  const order = s.build.order;
  const pinned = new Set(s.build.pins);
  const len = order.length;
  // a ribbon takes the colour of the id it is wired to, so it matches the id tags at both ends and a crossing is never a verdict
  const dropOf = (q) => {
    if (held?.kind !== 'slip') return null;
    const to = q > held.pos ? q - 1 : q;
    return to === held.pos ? null : `move:${held.pos}:${to}`;
  };

  const items = order.map((orig, pos) => {
    const m = c.messages[orig];
    const wire = s.build.wires[orig] ?? m.tool_call_id;
    const drop = dropOf(pos);
    const head = [
      h('button.grab', { type: 'button', 'data-msg': `grab:${orig}`, 'data-ga-action': held ? null : `pick:slip:${pos}`, 'data-drag': `slip:${pos}`, 'aria-label': `${m.role} · ${t('bench.slip', { n: pos + 1 })}` }, h('small.sn', { 'aria-hidden': 'true' }, t('bench.slip', { n: pos + 1 })), m.role), // the number the Clerk's rulings use
      h('button.pinbtn', { type: 'button', 'data-msg': `pin:${orig}`, 'data-ga-action': `pin:${pos}`, 'aria-pressed': pinned.has(orig), 'aria-label': `${t(pinned.has(orig) ? 'bench.unpin' : 'bench.pin')} · ${t('bench.slip', { n: pos + 1 })}` }, h('span.pinicon'), h('span.pinlbl', { 'aria-hidden': 'true' }, t(pinned.has(orig) ? 'bench.pinned' : 'bench.pinLbl'))),
    ];
    let body;
    if (m.role === 'assistant' && m.tool_calls) {
      body = [
        h('code.meta', null, t('bench.calls', { n: m.tool_calls.length })),
        h('div.calls', null, ...m.tool_calls.map((call) => h('div.call', null,
          h('code.nm', null, ...breakable(call.name)), idTag(c, call.id),
          h('button.hook', { type: 'button', 'data-msg': `hook:${call.id}`, onclick: held ? null : (e) => say(e.currentTarget, t('bench.hookFirst')), 'data-hook': call.id, 'data-drop': `hook:${call.id}`, 'data-ga-action': held?.kind === 'ribbon' ? `wire:${held.tool}:${call.id}` : null, 'data-target': held?.kind === 'ribbon' ? '1' : null, 'aria-label': t('bench.hook', { id: call.id }) }, h('span.knob'))))),
      ];
    } else if (m.role === 'tool') {
      body = [
        h('code.txt', null, m.content),
        h('div.ridw', { 'aria-label': t('bench.rid', { id: wire }) }, idTag(c, wire)),
        bump === orig ? h('span.bumpt', { role: 'status' }, t('bench.bumped')) : null,
        // picked ribbon: tap it again to put it down; another ribbon while one is picked swaps the pick
        h('button.ribbon', { type: 'button', 'data-msg': `ribbon:${orig}`, 'data-tool': orig, 'data-c': idIndex(c, wire), 'data-drag': `ribbon:${orig}`, 'data-ga-action': held?.kind === 'slip' ? null : held ? (held.tool === orig ? 'cancel' : `pick:ribbon:${orig}`) : `pick:ribbon:${orig}`, 'aria-pressed': held?.kind === 'ribbon' && held.tool === orig, 'data-held': held?.kind === 'ribbon' && held.tool === orig ? '1' : null, 'aria-label': t('bench.ribbon', { role: t('bench.slip', { n: pos + 1 }) }) }, h('span.knob')),
      ];
    } else body = [h('span.txt', null, m.content ?? '')];
    body.unshift(h('small.slipno', { 'aria-hidden': 'true' }, t('bench.slip', { n: pos + 1 })));
    return {
      tone: TONE[m.role], pinned: pinned.has(orig), head, body,
      attrs: { 'data-drop': `slip:${pos}`, ...(bump === orig ? { 'data-bump': '1' } : {}), ...(held?.kind === 'slip' && held.pos === pos ? { 'data-held': '1' } : {}) },
      bodyAttrs: drop ? { 'data-msg': `slip:${orig}`, 'data-ga-action': drop, 'data-live': '1', role: 'button', tabindex: 0 } : null,
    };
  });

  const endAct = held?.kind === 'slip' ? dropOf(len) : `pin:${len}`;
  // the empty place where a result belongs: a dashed slot (with its pin ring) that shows the id of every call no slip answers
  const answered = new Set(order.filter((o) => c.messages[o].role === 'tool').map((o) => s.build.wires[o] ?? c.messages[o].tool_call_id));
  const empty = allCalls(c).filter((x) => !answered.has(x.id));
  // first capsule only: the parts are named, and until the first move its hint teaches the rule and what a pin is (never which slip to pin)
  const intro = s.phase === 'bench' && s.caseIdx === 0 && !s.review;
  const pristine = !s.build.pins.length && !Object.keys(s.build.wires).length && order.every((o, i) => o === i);
  const defects = solve(c).defects;
  const first = intro && !moved && pristine && !c.synthetic && defects.length === 1 && defects[0].defect === 'missing_result';
  const showKey = keep.parts ?? (intro && !moved);
  const end = h(`button.endspot${empty.length ? '.hole' : ''}`, { type: 'button', 'data-msg': 'end', 'data-drop': `slip:${len}`, 'data-ga-action': endAct, 'aria-pressed': pinned.has(-1), 'aria-label': `${t(pinned.has(-1) ? 'bench.unpin' : 'bench.pin')} · ${t('bench.end')}` },
    h('span.pinicon'), h('span.pinlbl', { 'aria-hidden': 'true' }, t('bench.pinLbl')),
    empty.length ? h('span.waits', null, ...empty.map((x) => idTag(c, x.id))) : null,
    h('span.elbl', null, t('bench.end')),
    pinned.has(-1) ? h('span.landed', null, t('bench.pinned')) : null);
  const tail = [end];

  const canProbe = game.legal().some((a) => a.id === 'probe');
  const probeBtn = canProbe ? h('button.putdown.probe', { type: 'button', 'data-msg': 'probe', 'data-ga-action': 'probe' }, t('bench.probeCost')) : null;
  const heldHint = held ? h('p.hint.held', null, t(`bench.held.${held.kind}`), h('button.putdown', { type: 'button', 'data-msg': 'cancel', 'data-ga-action': 'cancel' }, t(held.kind === 'ribbon' ? 'bench.cancelPick' : 'bench.cancel'))) : h('p.hint', { role: 'status' }, h('span.htxt', null, note ? `${note} ${t('bench.thenSend')}` : t(first ? 'bench.hint1' : 'bench.hint', { call: empty[0]?.name })), probeBtn);
  const slip = s.probe?.consequence ? h('div.probeslip', { role: 'status' }, h('small', null, t('bench.probeTitle')), h('ul', null, ...effects({ case: c, build: s.build }, s.probe.consequence).map((e) => h('li', null, e)))) : null;
  return h('section.desk', { 'aria-label': t('bench.customer') },
    (() => { const cap = strip({ items, tail }); cap.prepend(h('div.partsrow', null, s.phase === 'bench' ? partsBtn(game, showKey) : null, partsKey(showKey))); return cap; })(), // the toggle sits on the capsule, so the footer stays one hint and Probe
    heldHint,
    slip,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// The legend of the five parts: a swatch like the real part, then its name. Hidden unless the first capsule is untouched or the player asks.
const KEY_PARTS = ['slip', 'pin', 'hook', 'ribbon', 'gap'];
const partsKey = (on) => h('div.parts-key', { id: 'parts-key', hidden: !on }, ...KEY_PARTS.map((k) => h('span', null, h(`i.k-${k}`, { 'aria-hidden': 'true' }), t(`bench.part.${k}`))));
const partsBtn = (game, on) => h('button.putdown.partsbtn', {
  type: 'button', 'aria-pressed': String(on), 'aria-controls': 'parts-key',
  onclick: (e) => {
    const btn = e.currentTarget;
    const key = btn.closest('.desk')?.querySelector('.parts-key');
    if (!key) return;
    keep.parts = key.hidden;
    key.hidden = !keep.parts;
    btn.setAttribute('aria-pressed', String(keep.parts));
    drawRibbons(btn.closest('.desk'), game); // the slips moved down or up
  },
}, t('bench.partsBtn'));

// A tap on a control that has nothing to do yet answers in the hint line (never a dead control).
const say = (el, text) => { const line = el.closest('.desk')?.querySelector('.hint .htxt'); if (line) line.textContent = text; };

const path = (svg, d, cls, w) => {
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', d);
  p.setAttribute('fill', 'none');
  p.setAttribute('class', cls);
  p.setAttribute('stroke-width', w);
  p.setAttribute('stroke-linecap', 'round');
  svg.append(p);
};
const dot = (svg, x, y, r, c) => {
  const d = document.createElementNS(NS, 'circle');
  Object.entries({ cx: x, cy: y, r, class: `rb-dot c${c}` }).forEach(([k, v]) => d.setAttribute(k, v));
  svg.append(d);
};

// A white halo under each ribbon: where a later ribbon crosses an earlier one it passes over it with a clean gap (a bridge), so a crossing looks deliberate.
const ribbon = (svg, d, c) => {
  path(svg, d, 'rb-halo', 15);
  path(svg, d, 'rb-edge', 10);
  path(svg, d, `rb-fill c${c}`, 6);
};

// Ribbons are drawn from the live DOM positions so the strip can hold any number of slips.
export function drawRibbons(desk, game) {
  const cap = desk.querySelector('.capsule');
  if (!cap) return;
  cap.querySelector('svg.over')?.remove();
  const box = cap.getBoundingClientRect();
  const phone = matchMedia('(max-width: 600px)').matches;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'over');
  svg.setAttribute('width', '1');
  svg.setAttribute('height', '1');
  svg.setAttribute('aria-hidden', 'true');
  const ox = box.left + cap.clientLeft - cap.scrollLeft;
  const oy = box.top + cap.clientTop - cap.scrollTop;
  const mid = (el) => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2 - ox, r.top + r.height / 2 - oy];
  };
  const s = game.state;
  const hooks = [...cap.querySelectorAll('[data-hook]')];
  let idx = 0;
  for (const rb of cap.querySelectorAll('button.ribbon')) {
    const tool = +rb.dataset.tool;
    const id = s.build.wires[tool] ?? s.case.messages[tool].tool_call_id;
    const hook = hooks.find((e) => e.dataset.hook === id);
    const [x1, y1] = mid(rb);
    const c = rb.dataset.c;
    if (hook) {
      const [x2, y2] = mid(hook);
      const bend = phone ? 16 + (idx % 3) * 7 : 50 + Math.abs(x1 - x2) * 0.1;
      const d = phone ? `M${x1} ${y1} C${x1 + bend} ${y1},${x2 + bend} ${y2},${x2} ${y2}` : `M${x1} ${y1} C${x1} ${y1 + bend},${x2} ${y2 + bend},${x2} ${y2}`;
      ribbon(svg, d, c);
      dot(svg, x2, y2, 9, c);
      idx += 1;
    } else {
      const d = phone ? `M${x1} ${y1} C${x1 + 14} ${y1},${x1 + 20} ${y1 + 6},${x1 + 22} ${y1 + 14}` : `M${x1} ${y1} C${x1} ${y1 + 12},${x1 + 6} ${y1 + 18},${x1 + 6} ${y1 + 26}`;
      ribbon(svg, d, c);
    }
    dot(svg, x1, y1, 9, c);
  }
  cap.append(svg);
}
