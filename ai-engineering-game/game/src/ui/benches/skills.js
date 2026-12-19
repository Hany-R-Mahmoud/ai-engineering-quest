// Skills plugin, part a (S046 skill-routing, K31 and K32). Interface: ui/benches/index.js.
// A shelf of Skill spines with use and skip glyphs. Three placements, each tap-pick then tap-drop on an object:
//   the errand onto a spine (or the pile = no spine), the body card at the capsule tail onto the typed-command clip, the Skill-tool hand or the shelf,
//   the thread onto a reference folder (or "no folder"). A placed item is lifted back into the hand by a tap. Nothing starts placed; `null` and 'none' are real answers.
// Part b (S048 skill-draft, K33) lives in skills-draft.js: a draft case is dispatched to it (init, legal, act, tags, engineBuild, desk, ruling and probe lines).
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { shape, check } from '../../engine/families/skills.js';
import * as draft from './skills-draft.js';
import { withMode, routeByCase } from './mode-plugin.js';
import library from './skills-library.js';
import evidenceDraft from './skills-evidence.js';

const ITEMS = ['errand', 'body', 'thread'];
const FIELD = { errand: 'skill', body: 'bodyArrives', thread: 'nextReference' };
const BODY = { clip: 'client_expands_body_directly', hand: 'model_loads_body_via_skill_or_read_tool', shelf: 'none' };
const REF = { html2pptx: 'html2pptx.md', xml: 'XML reference', none: null };
const keyOf = (map, v) => Object.keys(map).find((k) => map[k] === v);
const routing = (c) => shape(c) === 'routing';

// build = {skill?, bodyArrives?, nextReference?}; a field not placed is absent (wrong), null and 'none' are real answers.
const init = (c) => (routing(c) ? {} : draft.init());
const engineBuild = (ctx) => (routing(ctx.case) ? { ...ctx.build } : draft.engineBuild(ctx));
const placed = (b, item) => b[FIELD[item]] !== undefined;

function legal({ case: c, build, held }) {
  if (!routing(c)) return draft.legal({ build, held });
  const targets = { errand: [...c.catalog.map((s) => `skill:${s.name}`), 'skill:pile'], body: Object.keys(BODY).map((k) => `carry:${k}`), thread: Object.keys(REF).map((k) => `thread:${k}`) };
  const others = ITEMS.filter((i) => i !== held?.item).map((i) => `${placed(build, i) ? 'lift' : 'pick'}:${i}`);
  return [...(held ? [...targets[held.item], 'cancel'] : []), ...others].map((id) => ({ id }));
}

function act(ctx, id) {
  const [kind, a] = id.split(':');
  const { build, case: c } = ctx;
  if (!routing(c)) return draft.act(ctx, id);
  if (kind === 'cancel') ctx.held = null;
  else if (kind === 'pick' && ITEMS.includes(a)) ctx.held = { item: a };
  else if (kind === 'lift' && ITEMS.includes(a)) { // the item comes back into the hand
    delete build[FIELD[a]];
    ctx.held = { item: a };
    return true;
  } else if (kind === 'skill' && ctx.held?.item === 'errand' && (a === 'pile' || c.catalog.some((s) => s.name === a))) build.skill = a === 'pile' ? null : a;
  else if (kind === 'carry' && ctx.held?.item === 'body' && a in BODY) build.bodyArrives = BODY[a];
  else if (kind === 'thread' && ctx.held?.item === 'thread' && a in REF) build.nextReference = REF[a];
  else return false;
  if (kind === 'cancel' || kind === 'pick') return 'same'; // no arrangement changed: the probe slip stays
  ctx.held = null;
  return true;
}

// K31 and K32 tags of a commit, and of a placement as it would sit: the spine and the carrier give K32, the thread gives K31.
function tags(ctx, id) {
  const kind = id.split(':')[0];
  if (!routing(ctx.case)) return draft.tags(ctx, id);
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (!['skill', 'carry', 'thread'].includes(kind)) return [];
  const next = { case: ctx.case, build: structuredClone(ctx.build), held: ctx.held };
  act(next, id);
  return ctx.fam.actionTags(ctx.case, engineBuild(next)).filter((x) => x.startsWith(kind === 'thread' ? 'K31' : 'K32'));
}

const intent = (id) => t(`sk.intent.${id}`);
const wrapDots = (s) => String(s).split(/(?<=\.)/).flatMap((p, i) => (i ? [document.createElement('wbr'), p] : [p])); // IDs may break after a dot
const spineVal = (v) => (v === null ? t('sk.val.pile') : v);
const bodyVal = (v) => t(`sk.val.${keyOf(BODY, v)}`);
const refVal = (v) => t(`sk.val.${keyOf(REF, v)}`);

// The probe slip: whether the opened spine loads its body for this errand, never the verdict.
const probeLine = (k) => t(k.spine === null ? 'sk.probe.pile' : k.bodyLoads ? 'sk.probe.opens' : 'sk.probe.shut', { spine: k.spine });

// Ruling (`left` is an array): each placement right or wrong against the key, with its rule. Probe slip (`left` null): the line the desk draws.
export function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return consequence ? (routing(c) ? [probeLine(consequence)] : draft.probeLines(consequence)) : [];
  if (!routing(c)) return draft.rulingLines({ case: c, build });
  const { fields, answer } = check(c, engineBuild({ case: c, build }));
  const row = (f, label, rule, show) => {
    const key = show(answer[f]);
    if (build[f] === undefined) return t('sk.r.unset', { what: t(label), rule, key });
    return t(fields[f] ? 'sk.r.right' : 'sk.r.wrong', { what: t(label), rule, set: show(build[f]), key });
  };
  return [
    t('sk.r.facts', { intent: intent(c.taskIntent), typed: t(c.userTypedSlashCommand ? 'sk.yes' : 'sk.no') }),
    row('skill', 'sk.f.skill', 'K32', spineVal),
    row('bodyArrives', 'sk.f.body', 'K32', bodyVal),
    row('nextReference', 'sk.f.ref', 'K31', refVal),
  ];
}

export default withMode({
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: ({ case: c }) => (routing(c) ? 1 : 3), // route bench one probe, build bench (draft) three (concept)
  effects,
  after: (root, game) => after(root, game),
}, (c) => c?.mode === 'library' || c?.mode === 'evidence-draft', routeByCase((c) => (c.mode === 'library' ? library : evidenceDraft)));

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const lever = h('button.lever', { type: 'button', 'data-ga-action': 'send' },
    h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
    h('span.lbl', null, t('bench.send')));
  if (!routing(c)) return draft.desk(game, lever);
  const k = s.probe?.consequence ?? null; // what the world did for the arrangement as it stood when the probe ran
  const canProbe = b.skill !== undefined && game.legal().some((a) => a.id === 'probe');
  const probeBtn = h('button.sk-go.probe', { type: 'button', 'data-sk': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('sk.probe.none') }, t('bench.probe'));
  const bar = h('div.sk-bar', null, probeBtn, k ? h('div.sk-note', { role: 'status' }, h('p', null, probeLine(k))) : null);

  // The three movable items. On the floor: tap to pick up. In the hand: tap to put down. Placed: sits in its target, tap to lift.
  const what = { errand: `${t('sk.errand.name')}: ${intent(c.taskIntent)}`, body: t('sk.body.name'), thread: t('sk.thread.name') };
  const bodyOf = (i) => h(`b.sk-iname`, null, t(`sk.${i}.name`));
  const item = (i, at = null) => {
    const isHeld = held?.item === i;
    const action = isHeld ? 'cancel' : placed(b, i) ? `lift:${i}` : `pick:${i}`;
    const aria = isHeld ? t('sk.item.drop', { what: what[i] }) : placed(b, i) ? t('sk.item.lift', { what: what[i], at }) : t('sk.item.pick', { what: what[i] });
    return h(`button.sk-item.${i}`, { type: 'button', 'data-sk': `item-${i}`, 'data-ga-action': action, 'aria-label': aria, 'aria-pressed': String(isHeld) },
      bodyOf(i),
      i === 'errand' ? h('span.sk-isub', null, intent(c.taskIntent)) : h('span.sk-isub', null, t(`sk.${i}.sub`)),
      i === 'errand' && c.userTypedSlashCommand ? h('span.sk-clip', null, h('i', { 'aria-hidden': 'true' }), t('sk.typed')) : null);
  };
  const floor = (i) => h('div.sk-floor', null, placed(b, i) ? h('span.sk-gap', null, t('sk.floorEmpty')) : item(i));
  // A target is a button only while the item that goes there is in the hand; a placed item inside it is the lift button.
  const tile = (i, id, cls, name, sub, action, aria, inside, extra = null) => {
    const live = held?.item === i;
    return h(`${live ? 'button' : 'div'}.sk-tile.${cls}${live ? '.live' : ''}${inside ? '.full' : ''}`, { type: live ? 'button' : null, 'data-sk': `t-${id}`, 'data-ga-action': live ? action : null, 'aria-label': live ? aria : null },
      h('b.sk-tname', null, wrapDots(name)), sub ? h('span.sk-tsub', null, sub) : null, extra, inside ? item(i, name) : null);
  };
  const station = (i, ...targets) => h('section.sk-st', { 'aria-label': t(`sk.cap.${i}`) }, h('h3.sk-cap', null, t(`sk.cap.${i}`)),
    h('div.sk-row', null, floor(i), h('div.sk-targets', null, ...targets)));

  const spine = (sp) => tile('errand', `spine-${sp.name}`, 'spine', sp.name, null, `skill:${sp.name}`, t('sk.to.spine', { name: sp.name }), b.skill === sp.name,
    h('ul.sk-glyphs', null,
      ...sp.use.map((x) => h('li.use', null, h('i.sk-g', { 'aria-hidden': 'true' }), h('span.sk-gw', null, t('sk.use')), ' ', intent(x))),
      ...sp.skip.map((x) => h('li.skip', null, h('i.sk-g', { 'aria-hidden': 'true' }), h('span.sk-gw', null, t('sk.skip')), ' ', intent(x)))));
  const pile = tile('errand', 'pile', 'nospine', t('sk.pile.name'), t('sk.pile.sub'), 'skill:pile', t('sk.to.pile'), b.skill === null);
  const carrier = (key) => tile('body', `carry-${key}`, `carry.${key}`, t(`sk.carry.${key}.name`), t(`sk.carry.${key}.sub`), `carry:${key}`, t('sk.to.carry', { at: t(`sk.carry.${key}.name`) }), b.bodyArrives === BODY[key]);
  const folder = (key) => tile('thread', `thread-${key}`, `ref.${key}`, t(`sk.ref.${key}.name`), key === 'none' ? t('sk.ref.none.sub') : null, `thread:${key}`, t('sk.to.thread', { at: t(`sk.ref.${key}.name`) }), b.nextReference === REF[key]);

  const hint = held
    ? h('p.hint.held.sk-hint', null, t(`sk.held.${held.item}`), h('button.putdown', { type: 'button', 'data-sk': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t('sk.hint'));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.sk', null,
      station('errand', ...c.catalog.map(spine), pile),
      station('body', ...Object.keys(BODY).map(carrier)),
      station('thread', ...Object.keys(REF).map(folder)),
      bar),
    hint, lever);
}

// Every action redraws the desk, so keep the capsule scroll and put focus back on the same control.
const keep = { id: null, cap: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.sk');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.sk [data-sk]')?.dataset.sk ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-sk="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.sk-note')?.scrollIntoView({ block: 'nearest' }); // show the note after a probe
  keep.probe = s.probe;
}
