// Delegate plugin (S073): a parcel to route to the annex door or the main desk, or a written brief or reply whose missing slips
// the player places from a drawer (the drawer holds every slip kind, also the ones already on the page; interface: ui/benches/index.js).
// Moves: tap-pick the parcel, a slip or the "as written" stamp, then tap its place; a placed item is lifted by a tap. Every control carries data-ga-action.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { BRIEF, REPLY, shape, check } from '../../engine/families/delegate.js';
import { withMode } from './mode-plugin.js';
import assignment from './delegate-assignment.js';

const LISTS = { brief: BRIEF, reply: REPLY };
const AT = { sub_agent: 'annex', main_agent: 'main' };

// build = route {decision: null|'sub_agent'|'main_agent'} or brief and reply {missing: null|field[]}: the tray of slips to add.
// `null` is nothing placed (wrong); `[]` is the stamp "as written" (a real answer); a lifted last slip goes back to `null`.
const init = (c) => (shape(c) === 'route' ? { decision: null } : { missing: null });
const engineBuild = ({ case: c, build }) => (shape(c) === 'route' ? (build.decision ? { decision: build.decision } : {}) : build.missing ? { missing: [...build.missing] } : {});
const mine = (c) => (shape(c) === 'route' ? ['parcel'] : [...LISTS[shape(c)], 'stamp']);
const inTray = (build, k) => (k === 'stamp' ? build.missing?.length === 0 : Boolean(build.missing?.includes(k)));

function legal({ case: c, build, held }) {
  if (shape(c) === 'route') {
    if (held) return [{ id: 'route:sub_agent' }, { id: 'route:main_agent' }, { id: 'cancel' }];
    return [{ id: build.decision ? 'lift:parcel' : 'pick:parcel' }];
  }
  const kinds = mine(c);
  const out = kinds.filter((k) => !inTray(build, k) && k !== held?.slip).map((k) => ({ id: `pick:${k}` }));
  out.push(...kinds.filter((k) => inTray(build, k)).map((k) => ({ id: `lift:${k}` })));
  if (held) out.push({ id: 'put' }, { id: 'cancel' });
  return out;
}

function act(ctx, id) {
  const [kind, a] = id.split(':');
  const { build, case: c } = ctx;
  const route = shape(c) === 'route';
  if (kind === 'cancel') ctx.held = null;
  else if (kind === 'pick' && mine(c).includes(a)) ctx.held = { slip: a };
  else if (kind === 'route' && route && ctx.held && a in AT) {
    build.decision = a;
    ctx.held = null;
    return true;
  } else if (kind === 'lift' && mine(c).includes(a)) { // the parcel comes back into the hand, a slip goes back to the drawer
    if (route) { build.decision = null; ctx.held = { slip: 'parcel' }; } else {
      const left = a === 'stamp' ? [] : build.missing.filter((x) => x !== a);
      build.missing = left.length ? left : null;
    }
    return true;
  } else if (kind === 'put' && !route && ctx.held) {
    const was = JSON.stringify(build.missing);
    const n = ctx.held.slip;
    ctx.held = null;
    if (n === 'stamp') build.missing = [];
    else if (!inTray(build, n)) build.missing = [...(build.missing ?? []), n]; // a slip after the stamp replaces it
    return JSON.stringify(build.missing) === was ? 'same' : true;
  } else return false;
  return 'same'; // pick and cancel change no arrangement (the probe slip stays)
}

// K47 tags of a commit, and of a parcel as it would sit once routed. Slips carry none: the tray answers only when it is sent.
function tags(ctx, id) {
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'route') return [];
  const next = { case: ctx.case, build: structuredClone(ctx.build), held: ctx.held };
  act(next, id);
  return ctx.fam.actionTags(ctx.case, engineBuild(next));
}

// The probe slip: only what the world holds after the arrangement as it stands, never the verdict.
function probeLines(c, k) {
  if (shape(c) === 'route') return [t(k.route === 'sub_agent' ? `dg.probe.sub.${k.deliverable}` : `dg.probe.main.${k.mainContext}`)];
  return [t(`dg.probe.${k.shape}`, { n: k.fields, of: k.of })];
}

const label = (f) => t(`dg.f.${f}`);

// Ruling (`left` is an array): the parcel or each field right or wrong against the key (K47). Probe slip (`left` null): the same lines the desk draws.
export function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return consequence ? probeLines(c, consequence) : [];
  const { fields, answer } = check(c, engineBuild({ case: c, build }));
  if (shape(c) === 'route') {
    const facts = t('dg.r.facts', { d: t(c.clearDeliverable ? 'dg.v.clear' : 'dg.v.open'), m: t(c.muchIntermediateMaterial ? 'dg.v.much' : 'dg.v.little') });
    const key = t(`dg.at.${AT[answer.decision]}`);
    if (!build.decision) return [facts, t('dg.r.unset', { key })];
    return [facts, t(build.decision === answer.decision ? 'dg.r.right' : 'dg.r.wrong', { set: t(`dg.at.${AT[build.decision]}`), key })];
  }
  const list = LISTS[shape(c)];
  if (!fields) return [t('dg.b.unset', { list: answer.missing.length ? answer.missing.map(label).join(', ') : t('dg.b.nothing') })];
  return list.map((f) => {
    return t(`dg.b.${build.missing.includes(f) ? 'add' : 'keep'}${fields[f] ? 'Right' : 'Wrong'}`, { field: label(f) });
  });
}

export default withMode({
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: 1, // route and prediction benches: one probe (concept)
  effects,
  after: (root, game) => after(root, game),
}, (c) => c?.mode === 'assignment', assignment);

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const kind = shape(c);
  const k = s.probe?.consequence ?? null; // what the world holds for the arrangement as it stood when the probe ran
  const placed = kind === 'route' ? b.decision !== null : b.missing !== null;
  const canProbe = placed && game.legal().some((a) => a.id === 'probe');

  const probeBtn = h('button.dg-go.probe', { type: 'button', 'data-dg': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('dg.probe.none') }, t('bench.probe'));
  const bar = h('div.dg-bar', null, probeBtn, k ? h('div.dg-note', { role: 'status' }, ...probeLines(c, k).map((x) => h('p', null, x))) : null);

  let body;
  if (kind === 'route') {
    const parcel = (id, aria) => h('button.dg-parcel', { type: 'button', 'data-dg': 'parcel', 'data-ga-action': id, 'aria-label': aria, 'aria-pressed': id === 'cancel' ? 'true' : null },
      h('span.dg-sheets', { 'aria-hidden': 'true' }, ...Array.from({ length: c.muchIntermediateMaterial ? 5 : 1 }, () => h('i'))),
      h('b.dg-pname', null, t('dg.parcel')),
      h('span.dg-fact', null, t('dg.fact.deliverable', { v: t(c.clearDeliverable ? 'dg.v.clear' : 'dg.v.open') })),
      h('span.dg-fact', null, t('dg.fact.material', { v: t(c.muchIntermediateMaterial ? 'dg.v.much' : 'dg.v.little') })));
    const facts = t('dg.parcelAria', { d: t(c.clearDeliverable ? 'dg.v.clear' : 'dg.v.open'), m: t(c.muchIntermediateMaterial ? 'dg.v.much' : 'dg.v.little') });
    const zone = (id, at) => {
      const inside = b.decision === id ? parcel('lift:parcel', t('dg.parcelAt', { at: t(`dg.at.${at}`), facts })) : null;
      return h(`${held ? 'button' : 'div'}.dg-zone.${at}${held ? '.live' : ''}`, { type: held ? 'button' : null, 'data-dg': `zone-${at}`, 'data-ga-action': held ? `route:${id}` : null, 'aria-label': held ? t(`dg.to.${at}`) : null },
        h('b.dg-zname', null, t(`dg.zone.${at}`)), h('span.dg-zsub', null, t(`dg.zone.${at}.sub`)), inside);
    };
    const onFloor = b.decision === null && !held;
    body = h('div.dg-route', null,
      zone('main_agent', 'main'),
      h('div.dg-floor', null, onFloor ? parcel('pick:parcel', t('dg.parcelPick', { facts })) : held ? parcel('cancel', t('dg.parcelHeld', { facts })) : h('span.dg-gap', null, t('dg.floorEmpty'))),
      zone('sub_agent', 'annex'));
  } else {
    const list = LISTS[kind];
    const has = c.briefHas ?? c.replyHas;
    const paper = h('section.dg-paper', { 'aria-label': t(`dg.paper.${kind}`) },
      h('h3.dg-cap', null, t(`dg.paper.${kind}`)),
      h('ul.dg-lines', null, ...(has.length
        ? list.filter((f) => has.includes(f)).map((f) => h('li.dg-line', null, h('b', null, label(f)), h('span.dg-bars', { 'aria-hidden': 'true' }, h('i'), h('i'))))
        : [h('li.dg-line.blank', null, t('dg.blank'))])));

    const slip = (f) => {
      const name = f === 'stamp' ? t('dg.stamp') : label(f);
      const cls = `.dg-slip${f === 'stamp' ? '.seal' : ''}`;
      if (inTray(b, f)) return h('li', null, h(`div${cls}.out`, { role: 'group', 'aria-label': t('dg.slip.in', { what: name }) }, h('span', null, name)));
      const isHeld = held?.slip === f;
      return h('li', null, h(`button${cls}${isHeld ? '.hold' : ''}`, { type: 'button', 'data-dg': `slip-${f}`, 'data-ga-action': isHeld ? 'cancel' : `pick:${f}`, 'aria-pressed': String(isHeld), 'aria-label': t(isHeld ? 'dg.slip.drop' : 'dg.slip.pick', { what: name }) },
        f === 'stamp' ? h('span.dg-check', { 'aria-hidden': 'true' }) : null, h('span', null, name)));
    };
    const drawer = h('section.dg-drawer', { 'aria-label': t('dg.drawer') },
      h('h3.dg-cap', null, t('dg.drawer')), h('ul.dg-slips', null, ...[...list, 'stamp'].map(slip)));

    const placedOnes = b.missing === null ? [] : b.missing.length ? b.missing : ['stamp'];
    const tray = h('section.dg-tray', { 'aria-label': t('dg.tray') },
      h('h3.dg-cap', null, t('dg.tray')),
      h('ul.dg-slips.placed', null,
        ...placedOnes.map((f) => {
          const name = f === 'stamp' ? t('dg.stamp') : label(f);
          return h('li', null, h(`button.dg-slip.in${f === 'stamp' ? '.seal' : ''}`, { type: 'button', 'data-dg': `in-${f}`, 'data-ga-action': `lift:${f}`, 'aria-label': t('dg.slip.lift', { what: name }) },
            f === 'stamp' ? h('span.dg-check', { 'aria-hidden': 'true' }) : null, h('span', null, name)));
        }),
        placedOnes.length || held ? null : h('li.dg-dash', null, t('dg.trayEmpty')),
        held ? h('li', null, h('button.dg-drop', { type: 'button', 'data-dg': 'drop', 'data-ga-action': 'put' }, t('dg.drop'))) : null));
    body = h('div.dg-sheet', null, paper, drawer, tray);
  }

  const hint = held
    ? h('p.hint.held.dg-hint', null, held.slip === 'parcel' ? t('dg.held.parcel') : held.slip === 'stamp' ? t('dg.held.stamp') : t('dg.held.slip', { what: label(held.slip) }),
      h('button.putdown', { type: 'button', 'data-dg': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t(`dg.hint.${kind}`));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.dg', null, body, bar),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk, so keep the capsule scroll and put focus back on the same control.
const keep = { id: null, cap: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.dg');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.dg [data-dg]')?.dataset.dg ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-dg="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.dg-note')?.scrollIntoView({ block: 'nearest' }); // show the note after a probe
  keep.probe = s.probe;
}
