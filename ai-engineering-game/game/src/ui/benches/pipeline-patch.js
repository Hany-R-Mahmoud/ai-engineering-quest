// pipeline-patch bench: stages with typed sockets. A case whose own wiring holds opens without the links its answer needs
// and the player wires them (pick an output, plug it into an input, cut a link from the list); a case whose own wiring
// fails opens with it, and the player re-wires it or pins the link, port or output bay where it fails. Flow cases add a tick rail of the tokens that will be released; the probe shows the
// checks (wire) or the replay (flow).
// build = {links: [[outId, inId], ...], flag}; flag = one pin, as `link:<out>:<in>`, `port:<id>` or `node:<id>`; held = the picked output's id.
// Controls: pick:<out>, drop:<in>, cut:<out>:<in>, flag:<key>, cancel.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, opening, rulesOf } from '../../engine/families/pipeline-patch.js';
import { nameOf, readable } from './parameter-tuning.js';

const portsOf = (c) => c.nodes.flatMap((node) => node.ports.map((port) => ({ ...port, node })));
const portById = (c, id) => portsOf(c).find((p) => p.id === id);
const sameLink = (a, b) => a[0] === b[0] && a[1] === b[1];
const shapeText = (shape) => `[${shape.map((n) => n ?? 'any').join(', ')}]`;
// What the player reads for a port, stage or released token: its label, else its id as words. Ids stay in the actions.
const shown = (c, id) => nameOf(portById(c, id) ?? c.nodes.find((n) => n.id === id) ?? c.fixtures?.find((f) => f.id === id) ?? { id });
const isSink = (c, n) => c.mode === 'flow' && !n.transitions;
const brief = (v) => (JSON.stringify(v) ?? '').slice(0, 40);
const factValue = (v) => (Array.isArray(v) ? v.map(factValue).join(', ')
  : v && typeof v === 'object' ? Object.entries(v).map(([k, val]) => `${k}: ${factValue(val)}`).join(', ')
    : String(v));

function legal({ case: c, build, held }) {
  const outs = portsOf(c).filter((p) => p.direction === 'out');
  return [
    ...outs.map(({ id }) => ({ id: held === id ? 'cancel' : `pick:${id}` })),
    ...(held ? portsOf(c).filter((p) => p.direction === 'in').map(({ id }) => ({ id: `drop:${id}` })) : []),
    ...build.links.map(([from, to]) => ({ id: `cut:${from}:${to}` })),
    ...build.links.map(([from, to]) => ({ id: `flag:link:${from}:${to}` })),
    ...portsOf(c).map(({ id }) => ({ id: `flag:port:${id}` })),
    ...c.nodes.filter((n) => isSink(c, n)).map(({ id }) => ({ id: `flag:node:${id}` })),
  ];
}

function act(ctx, action) {
  if (!legal(ctx).some(({ id }) => id === action)) return false;
  const [kind, a, b] = action.split(':');
  if (kind === 'flag') {
    const key = action.slice(5);
    ctx.build.flag = ctx.build.flag === key ? null : key;
  } else if (kind === 'cancel') ctx.held = null;
  else if (kind === 'pick') ctx.held = a;
  else if (kind === 'cut') {
    ctx.build.links = ctx.build.links.filter((link) => !sameLink(link, [a, b]));
    if (ctx.build.flag === `link:${a}:${b}`) ctx.build.flag = null;
    return true;
  } else {
    const link = [ctx.held, a];
    ctx.held = null;
    if (ctx.build.links.some((x) => sameLink(x, link))) return 'same';
    ctx.build.links.push(link);
    return true;
  }
  return 'same';
}

const reason = (c, why, from, to) => t(`bench.pp.reason.${why}`, why === 'type'
  ? { from: portById(c, from).type, to: portById(c, to).type }
  : { from: portById(c, from)?.shape ? shapeText(portById(c, from).shape) : '', to: portById(c, to)?.shape ? shapeText(portById(c, to).shape) : '' });

// What the checks or the replay say about the wiring as it stands. Used by the probe and by the ruling.
function lines(c, o) {
  const found = [
    ...o.invalidLinks.map(({ from, to, reason: why }) => t('bench.pp.invalid', { from: shown(c, from), to: shown(c, to), reason: reason(c, why, from, to) })),
    ...o.missingPorts.map((id) => t('bench.pp.needsLink', { id: shown(c, id) })),
    ...o.failedChecks.map((id) => t('bench.pp.checkFails', { id: readable(id) })),
  ];
  if (!o.trace) return found;
  return [
    ...found,
    ...o.trace.map(({ tick, id, input, action }) => t('bench.pp.trace', { tick, id: shown(c, id), input: shown(c, input), action: t(`bench.pp.action.${action}`) })),
    ...o.pending.map(({ id, input }) => t('bench.pp.waiting', { id: shown(c, id), input: shown(c, input) })),
    ...o.failedGoals.map((id) => t('bench.pp.goalMissed', { id: readable(id) })),
  ];
}

function where(c, key) {
  const [kind, a, b] = key.split(':');
  return t(`bench.pp.where.${kind}`, { from: shown(c, a), to: shown(c, b), id: shown(c, a) });
}

// The ruling's lines: what the player claimed, then (when wrong) what the solver says, then the tempting mistake.
export function effects({ case: c, build }, consequence, left, ruling) {
  const { ok, flag } = check(c, build);
  if (ok) return [flag ? t('bench.pp.win.found', { where: where(c, flag) }) : t('bench.pp.win.rewired')];
  const mistake = ruling.items[0].misconception;
  return [
    ...(consequence.valid ? [t('bench.pp.lost.sound', { where: where(c, flag) })]
      : [t(flag ? 'bench.pp.lost.elsewhere' : 'bench.pp.lost.missed', { where: flag && where(c, flag) }), t('bench.pp.lost.try'), ...lines(c, consequence)]),
    ...(mistake ? [t('bench.pp.mistake', { mistake })] : []),
  ];
}

function probeNote(c, probe) {
  if (!probe) return null;
  if (probe.refused) return h('div.pp-note.refused', { role: 'status' }, h('p', null, t('bench.pp.refused')));
  const o = probe.consequence;
  const found = lines(c, o);
  return h('div.pp-note', { role: 'status' },
    h('p.pp-nhead', null, t(o.valid ? 'bench.pp.probeHolds' : 'bench.pp.probeFails')),
    found.length ? h('ul', null, ...found.map((line) => h('li', null, line))) : null);
}

// One pin ring: toggles the claim "it fails here". `key` is the flag key, `label` names the spot for screen readers.
function pin(build, key, label) {
  const on = build.flag === key;
  return h('button.pp-pin', { type: 'button', 'data-ga-action': `flag:${key}`, 'aria-pressed': String(on),
    'aria-label': t(label.key, { ...label.vars, pin: t(on ? 'bench.unpin' : 'bench.pin') }) }, t(on ? 'bench.pinned' : 'bench.pinLbl'));
}

function port(c, build, held, p) {
  const sources = build.links.filter(([, to]) => to === p.id).map(([from]) => from);
  const hopper = c.fixtures?.some(({ input }) => input === p.id);
  const kind = p.direction === 'out' ? 'out' : 'in';
  const facts = p.facts ? Object.entries(p.facts).map(([k, v]) => `${k} ${factValue(v)}`).join(', ') : null;
  const info = [p.type, p.shape ? shapeText(p.shape) : null, facts].filter(Boolean).join(' ');
  const body = [
    h('b', null, nameOf(p)),
    h('span.pp-info', null, info),
    p.required ? h('span.pp-tag', null, t('bench.pp.required')) : null,
    hopper ? h('span.pp-tag', null, t('bench.pp.hopper')) : null,
    kind === 'in' ? h('span.pp-from', null, sources.length ? t('bench.pp.from', { sources: sources.map((id) => shown(c, id)).join(', ') }) : t('bench.pp.empty')) : null,
  ];
  const socket = kind === 'out'
    ? h('button.pp-out', { type: 'button', 'data-ga-action': held === p.id ? 'cancel' : `pick:${p.id}`, 'aria-pressed': String(held === p.id),
      'aria-label': t(held === p.id ? 'bench.pp.putDown' : 'bench.pp.pick', { id: nameOf(p), info }) }, ...body)
    : h('button.pp-in', { type: 'button', disabled: !held, 'data-ga-action': held ? `drop:${p.id}` : null,
      'aria-label': held ? t('bench.pp.plug', { held: shown(c, held), id: nameOf(p), info }) : t('bench.pp.input', { id: nameOf(p), info }) }, ...body);
  return h('div.pp-portrow', null, socket, pin(build, `port:${p.id}`, { key: 'bench.pp.pinPort', vars: { id: nameOf(p) } }));
}

function node(c, build, held, probe, n) {
  const bay = isSink(c, n) && probe?.consequence?.outputs ? probe.consequence.outputs.filter(({ input }) => n.ports.some((p) => p.id === input)) : [];
  return h('section.pp-node', { 'aria-label': t('bench.pp.stage', { id: nameOf(n) }) },
    h('div.pp-nodehead', null,
      h('h3', null, nameOf(n), isSink(c, n) ? h('small', null, ` ${t('bench.pp.bay')}`) : null,
        n.capacity ? h('small', null, ` · ${t('bench.pp.capacity', { n: n.capacity })}`) : null),
      isSink(c, n) ? pin(build, `node:${n.id}`, { key: 'bench.pp.pinNode', vars: { id: nameOf(n) } }) : null),
    h('div.pp-ports', null, ...n.ports.map((p) => port(c, build, held, p))),
    bay.length ? h('p.pp-bay', null, t('bench.pp.got', { ids: bay.map(({ id }) => shown(c, id)).join(', ') })) : null);
}

function rail(c) {
  return h('ol.pp-rail', { 'aria-label': t('bench.pp.rail') }, ...Array.from({ length: c.stepLimit }, (_, tick) => {
    const here = c.fixtures.filter((f) => f.tick === tick);
    return h('li', null, h('b', null, t('bench.pp.tick', { tick })),
      ...(here.length ? here.map((f) => h('span', null, t('bench.pp.release', { id: nameOf(f), input: shown(c, f.input), value: brief(f.value) }))) : [h('span.pp-none', null, t('bench.pp.none'))]));
  }));
}

function desk(game) {
  const { case: c, build, held, probe } = game.state;
  const canProbe = game.legal().some((a) => a.id === 'probe');
  const links = build.links.map(([from, to]) => h('li', null,
    h('span', null, t('bench.pp.link', { from: shown(c, from), to: shown(c, to) })),
    pin(build, `link:${from}:${to}`, { key: 'bench.pp.pinLink', vars: { from: shown(c, from), to: shown(c, to) } }),
    h('button.pp-cut', { type: 'button', 'data-ga-action': `cut:${from}:${to}`, 'aria-label': t('bench.pp.cutLink', { from: shown(c, from), to: shown(c, to) }) }, t('bench.pp.cut'))));
  return h('section.desk.pp-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.pp-capsule', null,
      h('div.pp-head', null,
        h('h2.pp-cap', null, t(`bench.pp.label.${c.mode}`)),
        h('button.pp-go', { type: 'button', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('bench.pp.noProbe') }, t('bench.probe'))),
      c.mode === 'flow' ? rail(c) : null,
      h('div.pp-nodes', { 'aria-label': t('bench.pp.nodes') }, ...c.nodes.map((n) => node(c, build, held, probe, n))),
      h('ul.pp-links', { 'aria-label': t('bench.pp.links') }, ...(links.length ? links : [h('li.pp-none', null, t('bench.pp.noLinks'))])),
      probeNote(c, probe)),
    held
      ? h('p.hint.held', null, t('bench.pp.holding', { held: shown(c, held) }), h('button.putdown', { type: 'button', 'data-ga-action': 'cancel' }, t('bench.cancel')))
      : h('p.hint', null, t('bench.pp.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// The shared renderer replaces the desk after every move. For keyboard play, put focus on the first input after a pick,
// on the picked output after a drop, and on the first cut button after a cut.
const focus = new WeakMap();
function after(root, game) {
  const desk = root.querySelector('.pp-desk');
  if (!desk) {
    focus.delete(game);
    return;
  }
  const previous = focus.get(game);
  if (previous?.case === game.state.case && previous.keyboard && desk.ownerDocument.activeElement === desk.ownerDocument.body) {
    const [kind, a] = previous.action.split(':');
    const target = kind === 'pick' ? desk.querySelector('.pp-in:enabled')
      : kind === 'drop' ? [...desk.querySelectorAll('.pp-out')].find((el) => el.dataset.gaAction === `pick:${previous.held}`)
        : kind === 'cut' ? desk.querySelector('.pp-cut') : kind === 'flag' ? [...desk.querySelectorAll('.pp-pin')].find((el) => el.dataset.gaAction === previous.action) : [...desk.querySelectorAll('.pp-out')].find((el) => el.dataset.gaAction === `pick:${a ?? previous.held}`);
    (target ?? desk.querySelector('.pp-out'))?.focus();
  }
  const current = { case: game.state.case, held: game.state.held, probe: game.state.probe };
  focus.set(game, current);
  if (current.probe && previous?.probe !== current.probe) desk.querySelector('.pp-note')?.scrollIntoView({ block: 'nearest' });
  desk.addEventListener('keydown', (event) => {
    const action = event.target.dataset?.gaAction;
    if ((event.key === 'Enter' || event.key === ' ') && action) Object.assign(current, { action, keyboard: true, held: game.state.held });
  });
  desk.addEventListener('pointerdown', () => { current.keyboard = false; });
}

export default {
  ask: () => t('bench.task.pipeline-patch'),
  init: (c) => ({ links: opening(c), flag: null }),
  legal,
  act,
  tags: (ctx, id) => id === 'send' ? rulesOf(ctx.case).map((rule) => `${rule}:${check(ctx.case, ctx.build).ok ? 'follow' : 'violate'}`) : [],
  engineBuild: ({ build }) => ({ links: build.links, flag: build.flag }),
  maxProbes: 1,
  rulingAnswer: (result) => result,
  effects,
  desk,
  after,
};
