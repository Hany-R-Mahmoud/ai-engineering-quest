// Status-bar plugin, part a (S056 call-count, K35 and K36): a spike of dockets, a peg per merchant, the tally board.
// Tap-pick a docket, then tap its merchant's peg (it stands as its own docket) or the docket it repeats (it merges into it).
// A TODO stamp (K37, a review or retry draw) is the same pick-and-drop onto an accept or refuse socket. Every control carries data-ga-action.
// The status-cost kind (S061, K38, part b) lives in status-bar-cost.js: this file dispatches to it by the case's kind.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, buildAnswer, actionTags } from '../../engine/families/status-bar.js';
import * as cost from './status-bar-cost.js';
import { withMode, routeByCase } from './mode-plugin.js';
import limits from './status-bar-limits.js';
import attribution from './status-bar-attribution.js';

const NS = 'http://www.w3.org/2000/svg';

// Same split as the engine: one kind per case, by its fields.
export const kindOf = (c) => ('events' in c ? 'count' : 'status' in c ? 'todo' : 'cost');

const pegsOf = (c) => [...new Set(c.events.map((e) => e.merchant))];
const same = (e, x) => e.callId === x.callId && e.merchant === x.merchant;
// The docket k merges into: the first earlier docket of its call id that stands alone (null while there is none).
const rootOf = (c, d, k) => c.events.findIndex((x, n) => n < k && same(c.events[k], x) && d[n] && !d[n].merged);
const targets = (c, d, i) => c.events.flatMap((_, j) => (j < i && same(c.events[i], c.events[j]) && d[j] && !d[j].merged ? [j] : []));

// A docket whose root was moved or taken off its peg follows it, or goes back to the spike when nothing is left to merge into.
function settle(c, d) {
  c.events.forEach((_, k) => {
    if (!d[k]?.merged) return;
    const j = rootOf(c, d, k);
    d[k] = j < 0 ? null : { peg: d[j].peg, merged: true };
  });
}

// build = {dockets: [{peg, merged}|null per event]} (null until placed), {valid: null|boolean} for a TODO stamp, {cheaper, replaceCost, appendCost} for status-cost.
// `held` = {i} while a docket is in hand.
const init = (c) => ({ count: { dockets: c.events?.map(() => null) }, todo: { valid: null }, cost: cost.init() })[kindOf(c)];
const engineBuild = ({ build }) => ('cheaper' in build ? cost.engineBuild({ build }) : build.valid === null ? {} : build);

function legal({ case: c, build, held }) {
  const k = kindOf(c);
  if (k === 'cost') return cost.legal({ held });
  const picks = (k === 'todo' ? [0] : c.events.map((_, i) => i)).filter((i) => i !== held?.i).map((i) => ({ id: `pick:${i}` }));
  if (!held) return picks;
  const drops = k === 'todo' ? ['accept', 'refuse'].map((v) => ({ id: `put:${v}` })) : [...pegsOf(c).map((m) => ({ id: `put:${m}` })), ...targets(c, build.dockets, held.i).map((j) => ({ id: `merge:${j}` }))];
  return [...picks, ...drops, { id: 'cancel' }];
}

function act(ctx, id) {
  if (kindOf(ctx.case) === 'cost') return cost.act(ctx, id);
  const [verb, a] = id.split(':');
  const { build: b, case: c } = ctx;
  if (verb === 'cancel') ctx.held = null;
  else if (verb === 'pick') ctx.held = { i: Number(a) };
  else if (verb !== 'put' && verb !== 'merge') return false;
  else {
    const i = ctx.held?.i;
    ctx.held = null;
    if (i == null) return 'same'; // a drop with nothing in hand
    if (kindOf(c) === 'todo') {
      const was = b.valid;
      b.valid = a === 'accept';
      return was === b.valid ? 'same' : true;
    }
    const j = Number(a);
    if (verb === 'merge' && !targets(c, b.dockets, i).includes(j)) return 'same';
    const next = verb === 'put' ? { peg: a, merged: false } : { peg: b.dockets[j].peg, merged: true };
    const was = JSON.stringify(b.dockets[i]);
    b.dockets[i] = next;
    settle(c, b.dockets);
    return was === JSON.stringify(next) ? 'same' : true;
  }
  return 'same'; // pick, cancel: the arrangement is unchanged, the probe slip stays
}

// K35 and K36 tags of a commit, and of a drop as it would sit once placed. Pick and cancel carry none.
function tags(ctx, id) {
  if (kindOf(ctx.case) === 'cost') return cost.tags(ctx, id);
  const verb = id.split(':')[0];
  if (verb === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (verb !== 'put' && verb !== 'merge') return [];
  const next = { case: ctx.case, build: structuredClone(ctx.build), held: ctx.held && { ...ctx.held } };
  act(next, id);
  return ctx.fam.actionTags(ctx.case, engineBuild(next));
}

const gate = (m, open) => t(`stat.gate.${open ? 'open' : 'shut'}`, { merchant: m });

// The board as the pegs print it: the status lines, then each merchant's gate.
function probeLines(k) {
  return [...k.statusLines, ...Object.keys(k.mayCallAgain).sort().map((m) => gate(m, k.mayCallAgain[m]))];
}

// Probe slip (`left` null): the board for the pegs as placed. Ruling (`left` an array): each merchant's count against the key, then the rule each fault breaks.
export function effects({ case: c, build }, cons, left = null) {
  if (kindOf(c) === 'cost') return cost.effects({ case: c, build }, cons, left);
  if (left === null) return cons ? probeLines(cons) : [];
  const eb = engineBuild({ build });
  const { answer } = check(c, eb);
  if (kindOf(c) === 'todo') {
    const word = (v) => t(v ? 'stat.sock.accept' : 'stat.sock.refuse').toLowerCase();
    return [t(build.valid === answer.valid ? 'stat.todo.right' : 'stat.todo.wrong', { status: c.status, set: build.valid == null ? t('stat.unset') : word(build.valid), key: word(answer.valid), rule: 'K37' })];
  }
  const placed = buildAnswer(c, eb);
  const lines = Object.keys(answer.counts).sort().map((m) => {
    const set = placed.counts[m];
    const p = { merchant: m, set, key: answer.counts[m], limit: c.limitPerMerchant, gate: t(`stat.state.${answer.mayCallAgain[m] ? 'open' : 'shut'}`) };
    return t(set === answer.counts[m] ? 'stat.right' : set === undefined ? 'stat.wrongUnset' : 'stat.wrong', p);
  });
  const bad = actionTags(c, eb).filter((x) => x.endsWith(':violate')).map((x) => x.split(':')[0]);
  return [...lines, ...bad.map((rule) => t(`stat.rule.${rule}`))];
}

export default withMode({
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: ({ case: c }) => (kindOf(c) === 'cost' ? 1 : 3), // call-count is a build bench (three probes, the lamp is the price; a TODO stamp has no probe button); status-cost is a route bench (one probe)
  effects,
  after: (root, game) => after(root, game),
}, (c) => c?.mode === 'limits' || c?.mode === 'attribution', routeByCase((c) => (c.mode === 'limits' ? limits : attribution)));

const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'st-ico');
  svg.innerHTML = markup;
  return svg;
};
const ICONS = { accept: '<path d="M5 12l5 5 9-10"/>', refuse: '<path d="M6 6l12 12M18 6 6 18"/>' };

const keep = { id: null, cap: 0, focus: null, probe: null, wired: false };

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const k = kindOf(c);
  if (k === 'cost') return cost.desk(game);
  const cons = s.probe?.consequence ?? null;
  const canProbe = k === 'count' && b.dockets.some(Boolean) && game.legal().some((a) => a.id === 'probe');
  const ev = (e) => t(`stat.ev.${e.event}`);

  let ticket;
  let work;
  if (k === 'count') {
    const kinds = [...new Set(c.events.map((e) => e.event))];
    ticket = h('section.st-ticket', { 'aria-label': t('stat.ticket') },
      h('h3.st-cap', null, t('stat.ticket')),
      h('p.st-facts', null, h('b', null, t('stat.facts', { n: c.limitPerMerchant, basis: t(`stat.basis.${c.budgetCounts}`) }))),
      ...kinds.map((x) => h('p.st-legend', null, h('b', null, t(`stat.ev.${x}`)), ` ${c.eventMeaning?.[x] ?? ''}`)));

    const docket = (i) => {
      const e = c.events[i];
      const d = b.dockets[i];
      const mine = held?.i === i;
      const where = d ? (d.merged ? t('stat.into', { id: e.callId }) : t('stat.on', { merchant: d.peg })) : t('stat.free');
      return h('li', null, h(`button.st-docket${d ? '.placed' : ''}${e.event === 'retry' ? '.retry' : ''}`, { type: 'button', 'data-st': `docket-${i}`, 'data-ga-action': mine ? 'cancel' : `pick:${i}`, 'aria-pressed': String(mine), 'aria-label': `${t('stat.docket', { id: e.callId, merchant: e.merchant, ev: ev(e) })}. ${where}` },
        h('b.st-id', null, e.callId), h('span.st-who', null, e.merchant), h('span.st-ev', null, ev(e)), h('small.st-where', null, where)));
    };
    const stub = (j) => {
      const e = c.events[j];
      const n = c.events.filter((_, q) => b.dockets[q]?.merged && rootOf(c, b.dockets, q) === j).length;
      const live = held && targets(c, b.dockets, held.i).includes(j);
      const parts = [h('b.st-id', null, e.callId), h('span.st-who', null, e.merchant), e.event === 'retry' ? h('span.st-own', null, t('stat.ownExec')) : null, n ? h('span.st-merged', null, t('stat.merged', { n })) : null];
      return h('li', null, live
        ? h('button.st-stub.live', { type: 'button', 'data-st': `stub-${j}`, 'data-ga-action': `merge:${j}`, 'aria-label': t('stat.mergeInto', { id: e.callId, merchant: e.merchant }) }, ...parts)
        : h('div.st-stub', { role: 'group', 'aria-label': t('stat.stub', { id: e.callId, merchant: e.merchant, n }) }, ...parts));
    };
    const peg = (m) => h('div.st-peg', { role: 'group', 'aria-label': t('stat.peg', { merchant: m }) },
      h('div.st-pegtop', null, h('b.st-pname', null, m), h('small', null, t('stat.pegLimit', { n: c.limitPerMerchant }))),
      h('ol.st-stack', null, ...c.events.flatMap((_, j) => (b.dockets[j] && !b.dockets[j].merged && b.dockets[j].peg === m ? [stub(j)] : []))),
      h('button.st-slot', { type: 'button', 'data-st': `peg-${m}`, 'data-ga-action': held ? `put:${m}` : null, disabled: !held, 'aria-label': t('stat.dropAria', { merchant: m }) }, t('stat.drop')));

    work = h('div.st-work', null,
      h('section.st-spike', { 'aria-label': t('stat.spike') }, h('h3.st-cap', null, t('stat.spike')), h('ol.st-dockets', null, ...c.events.map((_, i) => docket(i)))),
      h('section.st-board', { 'aria-label': t('stat.board') }, h('h3.st-cap', null, t('stat.board')), h('div.st-pegs', null, ...pegsOf(c).map(peg))));
  } else if (k === 'todo') {
    ticket = h('section.st-ticket', { 'aria-label': t('stat.todo') },
      h('h3.st-cap', null, t('stat.todo')),
      h('p.st-facts', null, h('b', null, t('stat.todo.word', { status: c.status }))));
    const mine = Boolean(held);
    const sock = (v) => h(`button.st-sock.${v}`, { type: 'button', 'data-st': `sock-${v}`, 'data-ga-action': held ? `put:${v}` : null, disabled: !held, 'aria-pressed': String(b.valid === (v === 'accept')), 'aria-label': `${t(`stat.sock.${v}`)}${b.valid === (v === 'accept') ? `. ${t('stat.here')}` : ''}` },
      icon(ICONS[v]), h('b', null, t(`stat.sock.${v}`)), b.valid === (v === 'accept') ? h('span.st-here', null, t('stat.here')) : null);
    work = h('div.st-work.todo', null,
      h('button.st-piece', { type: 'button', 'data-st': 'piece', 'data-ga-action': mine ? 'cancel' : 'pick:0', 'aria-pressed': String(mine), 'aria-label': t('stat.piece', { status: c.status }) }, h('span.st-token', { 'aria-hidden': 'true' }), t('stat.piece', { status: c.status })),
      h('div.st-socks', null, sock('accept'), sock('refuse')));
  }

  const note = cons ? h('div.st-note', { role: 'status' }, ...probeLines(cons).map((x) => h('p', null, x))) : null;
  const probeBar = k === 'count'
    ? h('div.st-probebar', null, h('button.st-go.probe', { type: 'button', 'data-st': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('stat.probe.none') }, t('bench.probe')), note)
    : null;
  const hint = held
    ? h('p.hint.held.st-hint', null, k === 'todo' ? t('stat.held.status') : t('stat.held.docket', { id: c.events[held.i].callId, merchant: c.events[held.i].merchant }), h('button.putdown', { type: 'button', 'data-st': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint.st-hint', null, t(`stat.hint.${k}`));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.st', null, ticket, h('div.st-main', null, work, probeBar)),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk: keep the capsule's scroll and give focus back to the same control.
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.st');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.st [data-st]')?.dataset.st ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) {
    const el = cap.querySelector(`[data-st="${keep.focus}"]`);
    if (el && !el.disabled) el.focus({ preventScroll: true });
  }
  if (s.probe !== keep.probe && s.probe?.consequence) cap.querySelector('.st-note')?.scrollIntoView({ block: 'nearest' }); // show the board's print once, not on every redraw
  keep.probe = s.probe;
}
