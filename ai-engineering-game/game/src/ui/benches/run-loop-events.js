// Run-loop, mode "event-verify": a durable run on a tape of events (steps, checkpoints, a crash, a pause for a person, checks).
// Place the stop where the run ends, then set what the run leaves behind: the saved checkpoints, whether a crash was recovered, whether the
// checks passed and the final value of every state field. build = {stoppedAt, state: {key: value}, unset: [keys], checkpoints, recovered, verified}; unset = null/undefined.
// Controls: stop:<event|none>, cp:<delta>, rec:<yes|no|none>, ver:<yes|no>, val:<key>:<index|none> (none = the run never writes that field).
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, stateKeys, FIELDS } from '../../engine/families/run-loop-event-verify.js';
import { mistakeLine, words } from './mode-plugin.js';
import { keepDesk } from './keep-desk.js';

const keep = keepDesk('.mb-capsule', 'mb');
const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
const pairs = (o) => Object.entries(o ?? {}).map(([k, v]) => `${words(k)} = ${show(v)}`).join(', ');
const RECOVERED = { yes: true, no: false, none: null };
const maxCheckpoints = (c) => c.events.length;

// every value a state field can take on the tape, in order of appearance
const candidates = (c, key) => {
  const seen = [];
  for (const v of [c.initialState?.[key], ...c.events.map((e) => e.updates?.[key]), ...c.events.map((e) => e.expect?.[key])]) {
    if (v !== undefined && !seen.some((x) => JSON.stringify(x) === JSON.stringify(v))) seen.push(v);
  }
  return seen;
};

const engineBuild = ({ build }) => ({
  ...(build.stoppedAt === undefined ? {} : { stoppedAt: build.stoppedAt }),
  state: build.state,
  unset: build.unset,
  ...(build.checkpoints === null ? {} : { checkpoints: build.checkpoints }),
  ...(build.recovered === undefined ? {} : { recovered: build.recovered }),
  ...(build.verified === undefined ? {} : { verified: build.verified }),
});

function legal({ case: c }) {
  return [
    ...c.events.map((e) => ({ id: `stop:${e.id}` })), { id: 'stop:none' },
    { id: 'cp:-1' }, { id: 'cp:1' },
    ...Object.keys(RECOVERED).map((k) => ({ id: `rec:${k}` })),
    { id: 'ver:yes' }, { id: 'ver:no' },
    ...stateKeys(c).flatMap((key) => [...candidates(c, key).map((_, i) => `val:${key}:${i}`), ...(key in (c.initialState ?? {}) ? [] : [`val:${key}:none`])].map((id) => ({ id }))),
  ];
}

function act({ case: c, build }, id) {
  const [kind, a, b] = id.split(':');
  const set = (field, v) => {
    const same = JSON.stringify(build[field]) === JSON.stringify(v);
    build[field] = v;
    return same ? 'same' : true;
  };
  if (kind === 'stop' && (a === 'none' || c.events.some((e) => e.id === a))) return set('stoppedAt', a);
  if (kind === 'cp' && (a === '1' || a === '-1')) return set('checkpoints', Math.min(maxCheckpoints(c), Math.max(0, (build.checkpoints ?? 0) + Number(a))));
  if (kind === 'rec' && a in RECOVERED) return set('recovered', RECOVERED[a]);
  if (kind === 'ver' && (a === 'yes' || a === 'no')) return set('verified', a === 'yes');
  if (kind === 'val' && stateKeys(c).includes(a) && b === 'none' && !(a in (c.initialState ?? {}))) {
    const same = build.unset.includes(a);
    const { [a]: _gone, ...rest } = build.state;
    build.state = rest;
    build.unset = same ? build.unset : [...build.unset, a];
    return same ? 'same' : true;
  }
  if (kind === 'val' && stateKeys(c).includes(a) && candidates(c, a)[Number(b)] !== undefined) {
    const same = JSON.stringify(build.state[a]) === JSON.stringify(candidates(c, a)[Number(b)]);
    build.state = { ...build.state, [a]: candidates(c, a)[Number(b)] };
    build.unset = build.unset.filter((k) => k !== a);
    return same ? 'same' : true;
  }
  return false;
}

function effects({ case: c, build }, consequence, left, ruling) {
  const { ok, fields, answer, placed } = check(c, engineBuild({ build }));
  const text = (f, v) => (f === 'state' ? pairs(v) : f === 'stoppedAt' ? (v === null ? t('bench.ev.noStop') : words(v)) : f === 'recovered' ? t(`bench.ev.rec.${v === null ? 'none' : v ? 'yes' : 'no'}`) : f === 'verified' ? t(v ? 'bench.ev.ver.yes' : 'bench.ev.ver.no') : f === 'outcome' ? t(`bench.ev.out.${v}`) : String(v));
  const lines = FIELDS.map((f) => {
    const field = t(`bench.ev.f.${f}`);
    if (fields[f]) return t('bench.ev.right', { field, set: text(f, answer[f]) });
    return placed[f] === undefined ? t('bench.ev.wrongUnset', { field }) : t('bench.ev.wrong', { field, set: text(f, placed[f]), key: text(f, answer[f]) });
  });
  return [...lines, ...(ok ? [] : mistakeLine(t, 'bench.ev.mistake', ruling))];
}

function desk(game) {
  const { case: c, build } = game.state;
  const on = (x) => String(x);
  const chip = (action, label, pressed) => h('button.mb-chip', { type: 'button', 'data-mb': action.replaceAll(':', '-'), 'data-ga-action': action, 'aria-pressed': on(pressed) }, h('b', null, label));
  const event = (e, i) => h('li.mb-event', null,
    h('b.mb-num', null, String(i + 1)),
    h('span', null, t(`bench.ev.kind.${e.kind}`, { updates: pairs(e.updates), expect: pairs(e.expect) }), e.kind === 'step' && e.checkpoint ? ` ${t('bench.ev.saves')}` : '', e.kind === 'interrupt' ? ` ${e.resumed ? t(e.updates ? 'bench.ev.resumed' : 'bench.ev.resumedPlain', { updates: pairs(e.updates) }) : t('bench.ev.waits')}` : '', e.kind === 'verify' && e.stopOnPass ? ` ${t('bench.ev.stopsOnPass')}` : ''),
    h('button.mb-seam', { type: 'button', 'data-mb': `stop-${e.id}`, 'data-ga-action': `stop:${e.id}`, 'aria-pressed': on(build.stoppedAt === e.id), 'aria-label': t('bench.ev.stopAria', { n: i + 1 }) },
      h('span', { 'aria-hidden': 'true' }, build.stoppedAt === e.id ? '✓ ' : ''), t('bench.ev.endsHere')));
  const stateRow = (key) => h('div.mb-dial', { role: 'group', 'aria-label': words(key) }, h('span.mb-dlabel', null, words(key)),
    h('div.mb-dialrow.wrap', null, ...candidates(c, key).map((v, i) => chip(`val:${key}:${i}`, show(v), key in build.state && JSON.stringify(build.state[key]) === JSON.stringify(v))),
      ...(key in (c.initialState ?? {}) ? [] : [chip(`val:${key}:none`, t('bench.ev.neverSet'), build.unset.includes(key))])));
  const cp = (n) => h('button.mb-step', { type: 'button', 'data-mb': `cp-${n}`, 'data-ga-action': `cp:${n}`, 'aria-label': t(n < 0 ? 'bench.ev.cpLess' : 'bench.ev.cpMore') }, n < 0 ? '−1' : '+1');
  return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.mb-capsule', null,
      h('p.mb-brief', null, t('bench.ev.brief', { saver: t(c.hasCheckpointer ?? true ? 'bench.ev.saverOn' : 'bench.ev.saverOff'), pause: t(c.hasInterrupt ?? true ? 'bench.ev.pauseOn' : 'bench.ev.pauseOff'), state: pairs(c.initialState) })),
      h('ol.mb-tape', { 'aria-label': t('bench.ev.tape') }, ...c.events.map(event),
        h('li.mb-event', null, h('span', null, t('bench.ev.toEnd')),
          h('button.mb-seam', { type: 'button', 'data-mb': 'stop-none', 'data-ga-action': 'stop:none', 'aria-pressed': on(build.stoppedAt === 'none') }, h('span', { 'aria-hidden': 'true' }, build.stoppedAt === 'none' ? '✓ ' : ''), t('bench.ev.endsHere')))),
      h('div.mb-dials', null,
        h('div.mb-dial', { role: 'group', 'aria-label': t('bench.ev.f.checkpoints') }, h('span.mb-dlabel', null, t('bench.ev.f.checkpoints')),
          h('div.mb-dialrow', null, cp(-1), h('output.mb-read', null, build.checkpoints === null ? '–' : String(build.checkpoints)), cp(1))),
        h('div.mb-dial', { role: 'group', 'aria-label': t('bench.ev.f.recovered') }, h('span.mb-dlabel', null, t('bench.ev.f.recovered')),
          h('div.mb-dialrow.wrap', null, ...Object.keys(RECOVERED).map((k) => chip(`rec:${k}`, t(`bench.ev.rec.${k}`), build.recovered === RECOVERED[k])))),
        h('div.mb-dial', { role: 'group', 'aria-label': t('bench.ev.f.verified') }, h('span.mb-dlabel', null, t('bench.ev.f.verified')),
          h('div.mb-dialrow.wrap', null, chip('ver:yes', t('bench.ev.ver.yes'), build.verified === true), chip('ver:no', t('bench.ev.ver.no'), build.verified === false))),
        h('h3.mb-cap', null, t('bench.ev.f.state')),
        ...stateKeys(c).map(stateRow))),
    h('p.hint', null, t('bench.ev.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

export default {
  init: () => ({ stoppedAt: undefined, state: {}, unset: [], checkpoints: null, recovered: undefined, verified: undefined }),
  legal,
  act,
  tags: (ctx, id) => (id === 'send' ? ctx.fam.actionTags(ctx.case, engineBuild(ctx)) : []),
  engineBuild,
  ask: () => t('bench.task.run-loop.event-verify'),
  maxProbes: 0,
  effects,
  desk,
  after: (root, game) => keep(root, game),
};
