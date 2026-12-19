// Run-loop plugin (S009): read the roll of scripted Clerk replies, set three brass dials and the flag lamp, pull the lever.
// The test lane holds a copy of the roll: cut, stamp or re-tag replies, then probe (interface: ui/benches/index.js).
// Every control carries data-ga-action (tap-pick of a lane tool, then tap the reply; dials by +/- buttons; the flag lamp by tap).
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check } from '../../engine/families/run-loop.js';
import * as av from './run-loop-act-verify.js';
import { keepDesk } from './keep-desk.js';
import { withMode, routeByCase } from './mode-plugin.js';
import trace from './run-loop-trace.js';
import steps from './run-loop-steps.js';
import events from './run-loop-events.js';
import retryTimeline from './run-loop-retry.js';

const isAv = (c) => c?.mode === 'act-verify'; // run-loop-act-verify.js
const keepAv = keepDesk('.capsule.av-capsule', 'av');

const DIALS = ['modelCalls', 'toolMessages', 'totalMessages'];
const FIELDS = [...DIALS, 'outcome'];
const STEPS = [-5, -1, 1, 5];
const TOOLS = ['cut', 'stamp', 'more', 'less'];
const MAX_DIAL = 50; // 8 calls, 32 tool messages and the two opening messages come to 42
const MAX_COPY = 24; // replies on the test lane
const MAX_TAGS = 4; // call tags on one reply (concept: 0 to 4)
const OPENING = 2; // the system and user messages the Clerk starts with: the start mark of the Total messages dial (engine solve: roles = system, user)
const NS = 'http://www.w3.org/2000/svg';
const SHORT = { get_current_time: 'time', get_weather: 'weather', read_file: 'read' }; // chip words; the full name is the chip title

const isFinal = (r) => r === 'final';
const tagsOf = (r) => (isFinal(r) ? [] : r.tool_calls.map((x) => x.name ?? x)); // a call is a tool name or {id, name, arguments}
const word = (name) => SHORT[name] ?? name.replace(/^get_/, '').slice(0, 7);
const what = (r) => (isFinal(r) ? t('loop.final') : tagsOf(r).join(', '));

// build = {modelCalls, toolMessages, totalMessages, outcome} (null until the player places it: 0 is a real answer) and
// copy = the test lane's roll. `held` = {tool} while a lane tool is in hand.
const init = (c) => isAv(c) ? av.init(c) : ({ modelCalls: null, toolMessages: null, totalMessages: null, outcome: null, copy: structuredClone(c.modelReplies) });
const engineBuild = ({ build }) => (build.av ? av.engineBuild({ build }) : Object.fromEntries(Object.entries(build).filter(([, v]) => v !== null)));

const usable = (tool, reply, copy) => ({
  cut: copy.length > 1,
  stamp: copy.length < MAX_COPY,
  more: tagsOf(reply).length < MAX_TAGS,
  less: tagsOf(reply).length > 0,
})[tool];

function legal(ctx) {
  if (isAv(ctx.case)) return av.legal(ctx);
  const { build, held } = ctx;
  const out = [...DIALS.flatMap((d) => STEPS.map((n) => ({ id: `dial:${d}:${n}` }))), { id: 'flag:answered' }, { id: 'flag:round_limit' }];
  out.push(...TOOLS.filter((x) => x !== held?.tool).map((x) => ({ id: `pick:${x}` })));
  if (held) {
    build.copy.forEach((r, i) => usable(held.tool, r, build.copy) && out.push({ id: `${held.tool}:${i}` }));
    out.push({ id: 'cancel' });
  }
  return out;
}

// A lane edit. The tool stays in hand so a roll can be cut or stamped three times in a row.
function edit(copy, tool, i) {
  const r = copy[i];
  if (tool === 'cut') copy.splice(i, 1);
  else if (tool === 'stamp') copy.splice(i, 0, structuredClone(r));
  else if (tool === 'more') copy[i] = { tool_calls: [...tagsOf(r), copy.flatMap(tagsOf)[0] ?? 'search'] };
  else copy[i] = tagsOf(r).length > 1 ? { tool_calls: tagsOf(r).slice(0, -1) } : 'final'; // no calls left is the final reply
}

function act(ctx, id) {
  if (isAv(ctx.case)) return av.act(ctx, id);
  const [kind, a, b] = id.split(':');
  const { build } = ctx;
  if (kind === 'dial') build[a] = Math.min(MAX_DIAL, Math.max(0, (build[a] ?? 0) + Number(b)));
  else if (kind === 'flag') build.outcome = a;
  else if (kind === 'pick') ctx.held = { tool: a };
  else if (kind === 'cancel') ctx.held = null;
  else if (TOOLS.includes(kind)) edit(build.copy, kind, Number(a));
  else return false;
  return kind === 'pick' || kind === 'cancel' ? 'same' : true; // 'same': legal, the arrangement is unchanged (the probe slip stays)
}

// K8 tags of a commit, and of a dial or flag as it would sit once placed. Lane edits carry none (the what-if gives no tag).
function tags(ctx, id) {
  if (isAv(ctx.case)) return id === 'send' ? ctx.fam.actionTags(ctx.case, engineBuild(ctx)) : [];
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'dial' && kind !== 'flag') return [];
  const next = structuredClone(ctx.build);
  act({ build: next }, id);
  return ctx.fam.actionTags(ctx.case, engineBuild({ build: next }));
}

const show = (f, v) => (v == null ? t('loop.unset') : f === 'outcome' ? t(`loop.out.${v}`) : String(v));

function probeLines(c, k) {
  if (k.refused) return [t(`loop.refused.${k.refused}`)];
  const end = k.outcome === 'answered' ? 'final' : k.modelCalls >= c.maxRounds ? 'cap' : 'out';
  return [t('loop.probe.run', { n: k.replies, calls: k.modelCalls, tools: k.toolMessages, total: k.totalMessages }), t(`loop.probe.${end}`, { n: k.modelCalls })];
}

// Ruling (`left` is an array): each of the four fields right, or wrong with the way it is off (never the key's value), K8.
// Probe slip (`left` null): where the copy ends.
export function effects({ case: c, build }, consequence, left = null) {
  if (isAv(c)) return av.effects({ case: c, build }, consequence, left);
  if (left === null) return consequence ? probeLines(c, consequence) : [];
  const { fields, answer } = check(c, engineBuild({ build }));
  const off = (f) => (f === 'outcome' ? 'loop.wrongOut' : build[f] > answer[f] ? 'loop.high' : 'loop.low');
  return FIELDS.map((f) => t(fields[f] ? 'loop.right' : build[f] == null ? 'loop.wrongUnset' : off(f), { field: t(`loop.f.${f}`), set: show(f, build[f]), key: show(f, answer[f]) }));
}

export default withMode({
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: ({ case: c }) => (isAv(c) ? 0 : 1), // one what-if per case (concept): a copy of the roll, never the real one; act-verify has none
  effects,
  after: (root, game) => (isAv(game.state.case) ? keepAv(root, game) : after(root, game)),
}, (c) => ['trace', 'event-verify', 'retry-timeline'].includes(c?.mode), routeByCase((c) => {
  if (c.mode === 'retry-timeline') return retryTimeline;
  if (c.mode === 'event-verify') return events;
  if (!c.steps) return trace;
  return c.classify ? steps.classify : steps.stop;
}));

const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  return svg;
};
const ICONS = {
  cut: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 7.5 20 19M8.5 16.5 20 5"/>',
  stamp: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/>',
  more: '<path d="M3 5h9l9 7-9 7H3z"/><path d="M7 12h6M10 9v6"/>',
  less: '<path d="M3 5h9l9 7-9 7H3z"/><path d="M7 12h6"/>',
};

function desk(game) {
  if (isAv(game.state.case)) return av.desk(game);
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const k = s.probe?.consequence ?? null; // where the copy ends, when the probe has run
  const canProbe = game.legal().some((a) => a.id === 'probe');

  // one reply as a slip: its number, then one chip per call tag
  const slip = (r, i, { act: id, label, shut, end, mark }) => {
    const parts = [
      h('span.rl-head', null, h('b.rl-n', null, String(i + 1)), mark ? h('span.rl-mark', null, t(`loop.mark.${mark}`)) : null),
      h('span.rl-tags', null, ...(isFinal(r) ? [h('span.rl-tag.fin', null, t('loop.final'))] : tagsOf(r).map((n) => h('span.rl-tag', { title: n }, word(n))))),
    ];
    const cls = `.rl-slip.ast${shut ? '.shut' : ''}${end ? '.end' : ''}`;
    return h('li', null, id
      ? h(`button${cls}.live`, { type: 'button', 'data-rl': `slip-${i}`, 'data-ga-action': id, 'aria-label': label }, ...parts)
      : h(`div${cls}`, { 'aria-label': label, role: 'group' }, ...parts));
  };
  const slipLabel = (r, i) => t('loop.slip', { n: i + 1, what: what(r) });

  const real = c.modelReplies;
  const rollLane = h('section.rl-lane.roll', { 'aria-label': t('loop.roll') },
    h('div.rl-side', null, h('h3.rl-cap', null, t('loop.roll')), h('span.rl-count', null, t('loop.count', { n: real.length })), h('span.rl-capbadge', null, t('loop.cap', { cap: c.maxRounds }))),
    h('ol.rl-strip', { tabindex: 0, 'aria-label': t('loop.rollAria', { n: real.length }) }, ...real.map((r, i) => slip(r, i, { label: slipLabel(r, i) }))));

  const tool = (name) => h('button.rl-tool', { type: 'button', 'data-rl': `tool-${name}`, 'data-ga-action': held?.tool === name ? 'cancel' : `pick:${name}`, 'aria-pressed': String(held?.tool === name), 'aria-label': t(`loop.tool.${name}`), title: t(`loop.tool.${name}`) }, icon(ICONS[name]));
  const probeBtn = h('button.rl-go.probe', { type: 'button', 'data-rl': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('loop.probe.none') }, t('bench.probe'));
  const markOf = (i) => (k && i === k.modelCalls - 1 && k.outcome !== 'answered' ? (k.modelCalls >= c.maxRounds ? 'cap' : 'out') : null);
  const note = s.probe?.refused ? { lines: probeLines(c, s.probe), cls: 'refused' } : k ? { lines: probeLines(c, k), cls: '' } : null;
  const copyLane = h('section.rl-lane.copy', { 'aria-label': t('loop.lane') },
    h('div.rl-side', null, h('h3.rl-cap', null, t('loop.lane')), h('div.rl-tools', null, ...TOOLS.map(tool), probeBtn)),
    h('ol.rl-strip', { tabindex: 0, 'aria-label': t('loop.laneAria', { n: b.copy.length }) }, ...b.copy.map((r, i) => slip(r, i, {
      act: held && usable(held.tool, r, b.copy) ? `${held.tool}:${i}` : null,
      label: held ? t(`loop.act.${held.tool}`, { n: i + 1 }) : slipLabel(r, i),
      shut: k && i >= k.modelCalls,
      end: k && i === k.modelCalls - 1,
      mark: markOf(i),
    }))),
    note ? h(`div.rl-note${note.cls ? `.${note.cls}` : ''}`, { role: 'status' }, ...note.lines.map((x) => h('p', null, x))) : null);

  const stepBtn = (f, n) => h('button.rl-step', { type: 'button', 'data-rl': `dial-${f}-${n}`, 'data-ga-action': `dial:${f}:${n}`, 'aria-label': t(n < 0 ? 'loop.minus' : 'loop.plus', { dial: t(`loop.f.${f}`), n: Math.abs(n) }) }, `${n < 0 ? '−' : '+'}${Math.abs(n)}`);
  const dial = (f) => h('div.rl-dial', { role: 'group', 'aria-label': t(`loop.f.${f}`) },
    h('span.rl-dlabel', null, t(`loop.f.${f}`)),
    h('div.rl-dialrow', null, stepBtn(f, -5), stepBtn(f, -1),
      h('output.rl-read', { 'aria-label': b[f] === null ? t('loop.unset') : null }, b[f] === null ? '–' : String(b[f])),
      stepBtn(f, 1), stepBtn(f, 5)),
    f === 'totalMessages' ? h('small.rl-start', null, t('loop.start', { n: OPENING })) : null);
  const lamp = (o) => h(`button.rl-lamp.${o}`, { type: 'button', 'data-rl': `flag-${o}`, 'data-ga-action': `flag:${o}`, 'aria-pressed': String(b.outcome === o), 'aria-label': t(`loop.flag.${o}`), title: t(`loop.flag.${o}`) }, h('span.rl-glyph'), h('span.rl-lw', null, t(`loop.word.${o}`)));
  const dials = h('div.rl-dials', null,
    h('p.rl-guide', null, t('loop.guide', { n: OPENING, cap: c.maxRounds })),
    ...DIALS.map(dial),
    h('div.rl-flag', { role: 'group', 'aria-label': t('loop.f.outcome') }, h('span.rl-dlabel', null, t('loop.f.outcome')), lamp('answered'), lamp('round_limit')));

  const hint = held
    ? h('p.hint.held.rl-hint', null, t(`loop.held.${held.tool}`), h('button.putdown', { type: 'button', 'data-rl': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t('loop.hint'));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.rl', null, rollLane, dials, copyLane),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk, so keep the scroll of the capsule and both strips, and put focus back on the same control.
const keep = { id: null, cap: 0, roll: 0, copy: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.rl');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.rl [data-rl]')?.dataset.rl ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, roll: 0, copy: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  for (const lane of ['roll', 'copy']) {
    const strip = cap.querySelector(`.rl-lane.${lane} .rl-strip`);
    strip.scrollLeft = keep[lane];
    strip.addEventListener('scroll', () => { keep[lane] = strip.scrollLeft; });
  }
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-rl="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) { // show where the copy ends, then the note under it
    cap.querySelector('.rl-slip.end')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    cap.querySelector('.rl-note')?.scrollIntoView({ block: 'nearest' });
  }
  keep.probe = s.probe;
}
