// schedule-board bench: the case proposes a schedule of timed blocks on shared lanes and the player judges it.
// Pull Send to say it holds, move blocks (pick one, then tap a start time on a lane; or drag it), or switch to the pin tool and pin
// the block, handoff, lane, shared pool or goal where it fails. The probe shows the failures and measures of the schedule as it stands.
// build = {schedule: {op: {lane, start}}, flag, pin}; flag = one pin, as `block:<op>`, `handoff:<dep>:<op>`, `lane:<id>`, `pool` or `measure:<name>`;
// held = the picked block's id. Controls: pick:<op>, drop:<lane>:<start>, drop:tray, cancel, mode:pin, mode:move, flag:<key>.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, rulesOf } from '../../engine/families/schedule-board.js';
import { bandText, keepFocus, nameIn, num, readable } from './parameter-tuning.js';

const MAX_CELLS = 24;
const FRACTIONS = new Set(['utilization', 'idleFraction']);
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const put = (el, props) => { Object.entries(props).forEach(([k, v]) => el.style.setProperty(k, String(v))); return el; }; // CSSOM, not a style attribute (CSP)
const placedAt = (entry) => entry && Number.isFinite(entry.start) && entry.start >= 0;
const depsOf = (op) => (op.after ?? []).map((d) => (typeof d === 'string' ? { id: d } : d));
const laneName = (c, id) => nameIn(c.lanes, id);
const opName = (c, id) => nameIn(c.operations, id);

// The time grid: one column per `step`, the largest step that lands on every duration, release, deadline, timestamp and handoff delay of the case.
function gridOf(c) {
  const values = c.operations.flatMap((op) => [op.duration, op.release, op.deadline, op.timestamp, ...depsOf(op).flatMap((d) => [d.minDelay, d.maxDelay])])
    .filter((v) => Number.isFinite(v) && v > 0).map((v) => Math.round(v * 1000));
  let step = (values.reduce(gcd, 0) || 1000) / 1000;
  // earliest and latest end of every block under its handoffs: the rail has to reach them all
  const first = new Map();
  const last = new Map();
  for (let pass = 0; pass < c.operations.length; pass++) {
    for (const op of c.operations) {
      let lo = op.release ?? 0;
      let hi = lo;
      for (const { id, from = 'end', minDelay = 0, maxDelay = null } of depsOf(op)) {
        if (!first.has(id)) continue;
        const anchor = from === 'start' ? first.get(id) - c.operations.find((x) => x.id === id).duration : first.get(id);
        lo = Math.max(lo, anchor + minDelay);
        hi = Math.max(hi, anchor + (maxDelay ?? minDelay));
      }
      first.set(op.id, lo + op.duration);
      last.set(op.id, hi + op.duration);
    }
  }
  const proposed = Object.entries(c.schedule).map(([id, e]) => e.start + (c.operations.find((op) => op.id === id)?.duration ?? 0));
  const reach = Math.max(...proposed, ...first.values(), ...last.values(),
    ...c.operations.flatMap((op) => [op.deadline ?? 0, (op.timestamp ?? 0) + op.duration]));
  if (reach / step + 1 > MAX_CELLS) step *= Math.ceil((reach / step + 1) / MAX_CELLS);
  return { step, n: Math.ceil(reach / step) + 1 };
}

const at = (grid, i) => Number((i * grid.step).toFixed(6));

// Which blocks sit where: a lane's blocks stack into rows so that none covers another. A zero-length block takes one column.
function layoutOf(c, schedule, grid) {
  const rows = new Map();
  const heights = new Map();
  for (const lane of c.lanes) {
    const ends = [];
    const here = c.operations.filter((op) => schedule[op.id]?.lane === lane.id && placedAt(schedule[op.id]))
      .sort((a, b) => schedule[a.id].start - schedule[b.id].start);
    for (const op of here) {
      const { start } = schedule[op.id];
      let row = ends.findIndex((end) => end <= start);
      if (row < 0) row = ends.push(0) - 1;
      ends[row] = start + (op.duration || grid.step);
      rows.set(op.id, row);
    }
    heights.set(lane.id, Math.max(1, ends.length));
  }
  return { rows, heights, tray: c.operations.filter((op) => !rows.has(op.id)) };
}

// The tray takes blocks off the rail; it is there when some block is already off it or may stay off it.
const hasTray = (c, layout) => layout.tray.length > 0 || c.operations.some(({ required }) => required === false);

// Everything a pin may point at, as the keys the engine names: blocks, handoffs, lanes, the shared pool and the goals.
const pinsOf = (c) => [
  ...c.operations.map(({ id }) => `block:${id}`),
  ...c.operations.flatMap((op) => depsOf(op).map(({ id }) => `handoff:${id}:${op.id}`)),
  ...c.lanes.map(({ id }) => `lane:${id}`),
  ...(c.poolCapacity != null ? ['pool'] : []),
  ...Object.keys(c.objectives ?? {}).map((name) => `measure:${name}`),
];

function legal({ case: c, build, held }) {
  if (build.pin) return [{ id: 'mode:move' }, ...pinsOf(c).map((key) => ({ id: `flag:${key}` }))];
  const grid = gridOf(c);
  const op = c.operations.find(({ id }) => id === held);
  const times = Array.from({ length: grid.n }, (_, i) => at(grid, i)).filter((time) => op && time + op.duration <= grid.n * grid.step);
  return [
    { id: 'mode:pin' },
    ...c.operations.map(({ id }) => ({ id: held === id ? 'cancel' : `pick:${id}` })),
    ...(op ? c.lanes.flatMap((lane) => times.map((time) => ({ id: `drop:${lane.id}:${time}` }))) : []),
    ...(op && hasTray(c, layoutOf(c, build.schedule, grid)) ? [{ id: 'drop:tray' }] : []),
  ];
}

function act(ctx, action) {
  if (!legal(ctx).some(({ id }) => id === action)) return false;
  const { build } = ctx;
  const [kind, name] = action.split(':');
  if (kind === 'mode') {
    build.pin = name === 'pin';
    ctx.held = null;
  } else if (kind === 'flag') build.flag = build.flag === action.slice(5) ? null : action.slice(5);
  else if (kind === 'cancel') ctx.held = null;
  else if (kind === 'pick') ctx.held = name;
  else {
    const op = ctx.held;
    const before = JSON.stringify(build.schedule[op]);
    ctx.held = null;
    if (name === 'tray') delete build.schedule[op];
    else build.schedule[op] = { lane: action.slice(5, action.lastIndexOf(':')), start: Number(action.slice(action.lastIndexOf(':') + 1)) };
    return before !== JSON.stringify(build.schedule[op]);
  }
  return 'same';
}

const measureName = (name) => t(`bench.sb.measure.${name}`);
const scaled = (name, v) => (FRACTIONS.has(name) ? Math.round(v * 1000) / 10 : v);
const measureValue = (name, v) => num(scaled(name, v));
const goalBand = (name, [lower, upper]) => bandText([lower === null ? null : scaled(name, lower), upper === null ? null : scaled(name, upper)]);
const spanText = ([from, to]) => t('bench.sb.span', { from: num(from), to: num(to) });

// One failure as a plain line, for the probe and the ruling.
function failureLine(c, f) {
  const op = c.operations.find(({ id }) => id === f.at);
  const objective = f.kind === 'objective';
  return t(`bench.sb.fail.${f.kind}`, {
    block: opName(c, f.at),
    lane: laneName(c, f.kind === 'lane_capacity' ? f.at : f.lane),
    dep: f.dependency ? opName(c, f.dependency) : '',
    span: f.interval ? spanText(f.interval) : '',
    blocks: f.operations ? f.operations.map((id) => opName(c, id)).join(', ') : '',
    time: num(op?.timestamp ?? 0),
    due: num(op?.deadline ?? 0),
    measure: objective ? measureName(f.at) : '',
    value: objective ? measureValue(f.at, f.value) : '',
    band: objective ? goalBand(f.at, f.band) : '',
  });
}

function where(c, key) {
  const [kind, a, b] = key.split(':');
  if (kind === 'block') return t('bench.sb.where.block', { block: opName(c, a) });
  if (kind === 'handoff') return t('bench.sb.where.handoff', { dep: opName(c, a), block: opName(c, b) });
  if (kind === 'lane') return t('bench.sb.where.lane', { lane: laneName(c, a) });
  if (kind === 'measure') return t('bench.sb.where.measure', { measure: measureName(a) });
  return t('bench.sb.where.pool');
}

const sameSchedule = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

// The ruling's lines: what the player claimed, then (when wrong) what the solver says, then the tempting mistake.
function effects({ case: c, build }, consequence, left, ruling) {
  const { ok, flag } = check(c, build);
  if (ok) return [flag ? t('bench.sb.win.found', { where: where(c, flag) }) : !sameSchedule(build.schedule, c.schedule) ? t('bench.sb.win.moved') : t('bench.sb.win.holds')];
  const mistake = ruling.items[0].misconception;
  return [
    ...(consequence.accepted ? [t('bench.sb.lost.sound', { where: where(c, flag) })]
      : [t(flag ? 'bench.sb.lost.elsewhere' : 'bench.sb.lost.missed', { where: flag && where(c, flag) }), t('bench.sb.lost.try'), ...consequence.failures.map((f) => failureLine(c, f))]),
    ...(mistake ? [t('bench.mistake', { mistake })] : []),
  ];
}

function probeNote(c, probe) {
  if (!probe?.consequence) return null;
  const o = probe.consequence;
  const m = o.measures;
  return h('div.sb-note', { role: 'status' },
    h('p.sb-nhead', null, t(o.accepted ? 'bench.sb.probeHolds' : 'bench.sb.probeFails')),
    o.failures.length ? h('ul', null, ...o.failures.map((f) => h('li', null, failureLine(c, f)))) : null,
    h('p.sb-measured', null, t('bench.sb.measured', { finish: num(m.completion), wait: num(m.maxWait), idle: num(m.idle) })));
}

// A pin target: a button that toggles the claim "it fails here". Only drawn in the pin tool; `what` names the spot for screen readers.
function pin(build, key, what, body, cls = '') {
  const on = build.flag === key;
  return h(`button.sb-pin${cls}`, { type: 'button', 'data-ga-action': `flag:${key}`, 'aria-pressed': String(on), 'aria-label': t(on ? 'bench.sb.unpin' : 'bench.sb.pinThis', { what }) },
    ...body, on ? h('span.sb-pinned', null, t('bench.pinned')) : null);
}

function opFacts(op) {
  return [
    t('bench.sb.takes', { n: num(op.duration) }),
    op.release ? t('bench.sb.release', { n: num(op.release) }) : null,
    op.deadline != null ? t('bench.sb.deadline', { n: num(op.deadline) }) : null,
    op.timestamp != null ? t('bench.sb.stamp', { n: num(op.timestamp) }) : null,
    (op.demand ?? 1) !== 1 ? t('bench.sb.demand', { n: num(op.demand) }) : null,
    op.poolDemand != null ? t('bench.sb.pool', { n: num(op.poolDemand) }) : null,
    op.kind ? t('bench.sb.kind', { kind: readable(op.kind) }) : null,
  ].filter(Boolean).join(' · ');
}

function handoffText(c, op, { id, from = 'end', minDelay = 0, maxDelay = null }) {
  const anchor = t(`bench.sb.anchor.${from}`);
  if (minDelay === 0 && maxDelay === null) return t('bench.sb.handoffPlain', { block: opName(c, op.id), dep: opName(c, id), anchor });
  return t('bench.sb.handoff', { block: opName(c, op.id), band: bandText([minDelay, maxDelay]), dep: opName(c, id), anchor });
}

function block(c, build, held, layout, grid, op) {
  const entry = build.schedule[op.id];
  const mark = op.duration === 0;
  const flagged = build.flag === `block:${op.id}`;
  const label = opName(c, op.id);
  const info = [opFacts(op), entry ? t('bench.sb.at', { n: num(entry.start) }) : null].filter(Boolean).join(', ');
  const action = build.pin ? `flag:block:${op.id}` : held === op.id ? 'cancel' : `pick:${op.id}`;
  const aria = build.pin ? (flagged ? 'bench.sb.unpin' : 'bench.sb.pinThis') : held === op.id ? 'bench.sb.putDown' : 'bench.sb.pick';
  const el = h(`button.sb-block${mark ? '.mark' : ''}${flagged ? '.flagged' : ''}`, {
    type: 'button', 'data-ga-action': action, 'data-hold': op.id, 'aria-pressed': String(build.pin ? flagged : held === op.id),
    'aria-label': t(aria, { what: label, info }),
  }, h('b', null, label), mark ? null : h('span', null, num(op.duration)));
  if (layout.rows.has(op.id)) put(el, { '--s': entry.start / grid.step, '--d': mark ? 1 : op.duration / grid.step, '--row': layout.rows.get(op.id) });
  return el;
}

function laneRow(c, build, held, layout, grid, lane, firstLane) {
  const op = c.operations.find(({ id }) => id === held);
  // keyboard play: the cell the picked block sits on (or the first cell, for a block off the rail) takes focus after the pick
  const sits = op && (build.schedule[op.id]?.lane === lane.id || (!layout.rows.has(op.id) && lane === firstLane));
  const near = sits ? Math.min(grid.n - 1, Math.max(0, Math.round((build.schedule[op.id]?.start ?? 0) / grid.step))) : null;
  const kinds = lane.allowedKinds ? t('bench.sb.only', { kinds: lane.allowedKinds.map(readable).join(', ') }) : null;
  const cap = (lane.capacity ?? 1) > 1 ? t('bench.sb.holds', { n: lane.capacity }) : null;
  const head = [h('b', null, laneName(c, lane.id)), cap || kinds ? h('small', null, ` ${[cap, kinds].filter(Boolean).join(' · ')}`) : null];
  const cells = Array.from({ length: grid.n }, (_, i) => {
    const time = at(grid, i);
    const live = Boolean(op) && !build.pin && time + op.duration <= grid.n * grid.step;
    return h('button.sb-cell', {
      type: 'button', disabled: !live, 'data-ga-action': live ? `drop:${lane.id}:${time}` : null, 'data-here': near === i ? '' : null,
      'aria-label': live ? t('bench.sb.cellHeld', { block: opName(c, op.id), lane: laneName(c, lane.id), time: num(time) }) : t('bench.sb.cell', { lane: laneName(c, lane.id), time: num(time) }),
    }, num(time));
  });
  const here = c.operations.filter((x) => layout.rows.has(x.id) && build.schedule[x.id].lane === lane.id);
  const track = put(h('div.sb-track', null, ...here.map((x) => block(c, build, held, layout, grid, x))), { '--rows': layout.heights.get(lane.id) });
  return h('section.sb-lane', { 'aria-label': t('bench.sb.lane', { lane: laneName(c, lane.id) }) },
    build.pin ? pin(build, `lane:${lane.id}`, where(c, `lane:${lane.id}`), head, '.sb-lanehead') : h('div.sb-lanehead', null, ...head),
    h('div.sb-cells', null, ...cells), track);
}

function desk(game) {
  const { case: c, build, held, probe } = game.state;
  const grid = gridOf(c);
  const layout = layoutOf(c, build.schedule, grid);
  const canProbe = game.legal().some(({ id }) => id === 'probe');
  const goalLine = (name, band) => t('bench.sb.goal', { measure: measureName(name), band: goalBand(name, band) });
  const goals = Object.entries(c.objectives ?? {}).map(([name, band]) => h('li', null,
    build.pin ? pin(build, `measure:${name}`, where(c, `measure:${name}`), [h('span', null, goalLine(name, band))]) : goalLine(name, band)));
  const pool = c.poolCapacity != null ? [h('li', null, build.pin ? pin(build, 'pool', where(c, 'pool'), [h('span', null, t('bench.sb.poolCap', { n: num(c.poolCapacity) }))]) : t('bench.sb.poolCap', { n: num(c.poolCapacity) }))] : [];
  const hands = c.operations.flatMap((op) => depsOf(op).map((dep) => h('li', null, build.pin
    ? pin(build, `handoff:${dep.id}:${op.id}`, where(c, `handoff:${dep.id}:${op.id}`), [h('span', null, handoffText(c, op, dep))]) : handoffText(c, op, dep))));
  const rail = put(h('div.sb-rail', null, ...c.lanes.map((lane) => laneRow(c, build, held, layout, grid, lane, c.lanes[0]))), { '--n': grid.n });
  return h(`section.desk.sb-desk${build.pin ? '.sb-pinning' : ''}`, { 'aria-label': t('bench.customer') },
    h('div.capsule.sb-capsule', null,
      h('div.sb-head', null,
        h('h2.sb-cap', null, t('bench.sb.label')),
        h('button.sb-mode', { type: 'button', 'data-ga-action': build.pin ? 'mode:move' : 'mode:pin' }, t(build.pin ? 'bench.sb.toMove' : 'bench.sb.toPin')),
        h('button.sb-go', { type: 'button', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('bench.sb.noProbe') }, t('bench.probe'))),
      goals.length || pool.length ? h('ul.sb-goals', { 'aria-label': t('bench.sb.goals') }, ...pool, ...goals) : null,
      hasTray(c, layout) ? h('div.sb-tray', { role: 'group', 'aria-label': t('bench.sb.tray') },
        h('button.sb-cell.sb-trayzone', { type: 'button', disabled: !held || build.pin, 'data-ga-action': held && !build.pin ? 'drop:tray' : null }, t('bench.sb.trayZone')),
        ...layout.tray.map((op) => block(c, build, held, layout, grid, op))) : null,
      h('div.sb-scroll', { role: 'group', tabindex: '0', 'aria-label': t('bench.sb.rail') }, rail),
      h('ul.sb-facts', { 'aria-label': t('bench.sb.blocks') }, ...c.operations.map((op) => h('li', null, h('b', null, opName(c, op.id)), ` ${opFacts(op)}`))),
      hands.length ? h('ul.sb-hands', { 'aria-label': t('bench.sb.handoffs') }, ...hands) : null,
      probeNote(c, probe)),
    h('p.hint', null, t(build.pin ? 'bench.sb.hintPin' : held ? 'bench.sb.hintHeld' : 'bench.sb.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

export default {
  ask: () => t('bench.task.schedule-board'),
  init: (c) => ({ schedule: Object.fromEntries(Object.entries(c.schedule).map(([id, entry]) => [id, { ...entry }])), flag: null, pin: false }),
  legal,
  act,
  tags: (ctx, id) => (id === 'send' ? rulesOf(ctx.case).map((rule) => `${rule}:${check(ctx.case, ctx.build).ok ? 'follow' : 'violate'}`) : []),
  engineBuild: ({ build }) => ({ schedule: build.schedule, flag: build.flag }),
  maxProbes: 1,
  rulingAnswer: (result) => result,
  effects,
  desk,
  after: (root, game) => keepFocus(root, game, '.sb-desk', '.sb-cell[data-here]:not(:disabled)'),
};
