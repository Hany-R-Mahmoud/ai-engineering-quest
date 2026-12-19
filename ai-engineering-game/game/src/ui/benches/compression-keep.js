// Compression plugin, part b (S070 compress-keep, K43 to K46): the keep bench. compression.js hands a case here by its engine `kind` (see `isKeep`):
//   keep   a belt of items, one in hand at a time (the first waiting one, or one picked up again); four bays hold the seven places:
//          the keep shelf (four slots: stable at the front, kept as it is, call and result paired, status into the summary),
//          the archive cabinet, the outside store and the bin. Build {actions: {item: place}}.
//   layer  one situation card sent to one of five layer slots (K45); a failure-path card pins to it. Build {mechanism, also}.
//   fact   a fragment and four tiles; the tiles the fragment lacks are joined onto it (K46). Build {missing: [part]}.
// compression.js keeps the shared parts (hint, probe button and slip, lever, scroll and focus keeping); this file gives the panel, moves, tags and effects.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { solve, check, consequence as consequenceOf, kind as kindOf, FACT_PARTS, MECHANISMS } from '../../engine/families/compression.js';

export const isKeep = (c) => ['keep', 'layer', 'fact'].includes(kindOf(c));

const SHELF = ['keep_stable', 'preserve', 'keep_pair_together', 'write_status_into_summary'];
const BAYS = [SHELF, ['archive_with_locator'], ['store_outside_keep_preview'], ['drop']];
const PLACES = BAYS.flat(); // the engine's seven actions
const SLOTS = MECHANISMS.map((_, i) => i + 1);
const PREFIX_ITEMS = ['system_instruction', 'tool_definitions', 'recent_tool_call_with_result', 'unfinished_operation']; // engine ITEM_RULE: K43, the rest K44
const itemRule = (i) => (PREFIX_ITEMS.includes(i) ? 'K43' : 'K44');

// build per shape: nothing placed yet (a layer card waits in the tray, no item is sorted)
export const init = (c) => ({
  keep: { actions: {} },
  layer: { mechanism: null, also: false },
  fact: { missing: [] }, // shortcut: [] is the key only for a whole fact (review draws, never a first-pass case); upgrade if the lead wants an explicit "nothing missing" stamp
}[kindOf(c)]);

// the item in hand: one picked up, else the first one still waiting on the belt
const current = (c, b, held) => held?.item ?? c.items.find((i) => b.actions[i] === undefined) ?? null;

export function engineBuild({ case: c, build: b }) {
  switch (kindOf(c)) {
    case 'keep': return { actions: { ...b.actions } };
    case 'layer': return { ...(b.mechanism === null ? {} : { mechanism: b.mechanism }), ...(b.also ? { also: true } : {}) };
    default: return { missing: [...b.missing] };
  }
}

export function legal({ case: c, build: b, held }) {
  switch (kindOf(c)) {
    case 'keep': {
      const cur = current(c, b, held);
      return [...(cur ? PLACES.map((p) => ({ id: `put:${p}` })) : []), ...c.items.filter((i) => i !== cur).map((i) => ({ id: `pick:${i}` })), ...(held ? [{ id: 'cancel' }] : [])];
    }
    case 'layer': return [...SLOTS.map((n) => ({ id: `slot:${n}` })), { id: 'pin' }];
    default: return FACT_PARTS.map((p) => ({ id: `join:${p}` }));
  }
}

const toggle = (list, x) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
export function act(ctx, id) {
  const { case: c, build: b } = ctx;
  const [kind, a] = id.split(':');
  if (kind === 'pick') { ctx.held = { item: a }; return 'same'; }
  if (kind === 'cancel') { ctx.held = null; return 'same'; }
  if (kind === 'put') {
    const item = current(c, b, ctx.held);
    if (!item) return 'same';
    const same = b.actions[item] === a;
    b.actions[item] = a;
    ctx.held = null;
    return same ? 'same' : true;
  }
  if (kind === 'slot') {
    const same = b.mechanism === Number(a);
    b.mechanism = Number(a);
    return same ? 'same' : true;
  }
  if (kind === 'pin') b.also = !b.also;
  else if (kind === 'join') b.missing = toggle(b.missing, a);
  else return false;
  return true;
}

// K43 to K46 tags of a commit, and of a put, slot, pin or join as it would sit once placed.
export function tags(ctx, id) {
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind === 'join') {
    const part = id.slice(5);
    const need = solve(ctx.case).missing.includes(part);
    const adding = !ctx.build.missing.includes(part);
    return [adding === need ? 'K46:follow' : 'K46:violate'];
  }
  if (!['put', 'slot', 'pin'].includes(kind)) return [];
  const next = { case: ctx.case, build: structuredClone(ctx.build), held: ctx.held };
  act(next, id);
  return ctx.fam.actionTags(ctx.case, engineBuild(next));
}

const show = (list) => (list.length ? list.map((p) => t(`cmp.part.${p}`)).join(', ') : t('cmp.show.none'));
const layerName = (n) => `${n} ${t(`cmp.layer.${n}`)}`;

// The probe slip: observable quantities only (the engine's consequence), never a verdict.
function probeLines(c, k, b) {
  switch (kindOf(c)) {
    case 'keep': return [t('cmp.probe.keepIn', { n: k.inContext, total: c.items.length }), t('cmp.probe.keepStore', { a: k.archived, o: k.outside }), t('cmp.probe.keepGone', { g: k.gone, u: k.unsorted })];
    case 'layer': return [k.picked ? t('cmp.probe.sits', { n: b.mechanism, name: k.picked }) : t('cmp.probe.noSit'), t(b.also ? 'cmp.probe.pinned' : 'cmp.probe.loose')];
    default: return [t('cmp.probe.says', { says: k.says })];
  }
}

// Ruling (`left` is an array): each item, layer or tile list right or wrong against the key with its K rule. Probe slip (`left` null): the consequence lines.
export function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return consequence ? probeLines(c, consequence, build) : [];
  const set = engineBuild({ case: c, build });
  const { fields, answer } = check(c, set);
  const line = (ok, unset, field, rule, setTo, key) => t(ok ? 'cmp.right' : unset ? 'cmp.wrongUnset' : 'cmp.wrong', { field, rule, set: setTo, key });
  switch (kindOf(c)) {
    case 'keep': return c.items.map((i) => line(fields.actions[i], set.actions[i] === undefined, t(`cmp.item.${i}`), itemRule(i), set.actions[i] && t(`cmp.place.${set.actions[i]}`), t(`cmp.place.${answer.actions[i]}`)));
    case 'layer': return [
      line(fields.mechanism, set.mechanism === undefined, t('cmp.f.mechanism'), 'K45', set.mechanism && layerName(set.mechanism), layerName(answer.mechanism)),
      ...('also' in fields ? [line(fields.also, false, t('cmp.f.also'), 'K45', t(set.also ? 'cmp.show.pinned' : 'cmp.show.loose'), t('also' in answer ? 'cmp.show.pinned' : 'cmp.show.loose'))] : []),
    ];
    default: return [line(fields.missing, false, t('cmp.f.missing'), 'K46', show(set.missing), show(answer.missing))];
  }
}

// ---- panels ----
const ctrl = (key, action, props, ...kids) => h('button', { type: 'button', 'data-cp': key, 'data-ga-action': action, ...props }, ...kids);

function keepPanel({ case: c, build: b, held }) {
  const cur = current(c, b, held);
  const name = (i) => t(`cmp.item.${i}`);
  const chip = (i, where) => {
    const isCur = i === cur;
    const label = isCur ? t('cmp.pickHeld', { item: name(i) }) : where ? t('cmp.pickPlaced', { item: name(i), place: t(`cmp.place.${where}`) }) : t('cmp.pickWait', { item: name(i) });
    return h('li', null, ctrl(`item-${i}`, isCur ? 'cancel' : `pick:${i}`, { class: 'ck-chip', 'aria-pressed': String(isCur), 'aria-label': label }, name(i)));
  };
  const place = (p) => {
    const here = c.items.filter((i) => b.actions[i] === p);
    const label = t(`cmp.place.${p}`);
    return h('div.ck-place', null,
      ctrl(`put-${p}`, cur ? `put:${p}` : null, { class: 'ck-put', disabled: !cur, 'aria-label': cur ? t('cmp.putIn', { item: name(cur), place: label }) : t('cmp.putNone', { place: label }) }, label),
      h('ul.ck-chips', null, ...here.map((i) => chip(i, p))));
  };
  const bay = (places, n) => h(n === 0 ? 'section.ck-bay.ck-shelf' : 'section.ck-bay', { 'aria-label': n === 0 ? t('cmp.bayShelf') : t(`cmp.place.${places[0]}`) },
    n === 0 ? h('h3.cp-cap', null, t('cmp.bayShelf')) : null, h('div.ck-places', null, ...places.map(place)));
  const waiting = c.items.filter((i) => b.actions[i] === undefined && i !== cur);
  const inHand = cur
    ? h('div.ck-hand', null, h('span.cp-dlabel', null, t('cmp.hand')), h('b.ck-hand-item', null, name(cur)), held ? ctrl('back', 'cancel', { class: 'cp-go ck-back', 'aria-label': t('cmp.handBackAria', { item: name(cur) }) }, t('cmp.handBack')) : null)
    : h('div.ck-hand.ck-hand-none', null, t('cmp.handNone'));
  return h('div.ck-keep', null,
    inHand,
    h('section.ck-queue', { 'aria-label': t('cmp.belt') }, h('span.cp-dlabel', null, t('cmp.belt')), waiting.length ? h('ul.ck-chips', null, ...waiting.map((i) => chip(i, null))) : h('p.ck-none', null, t('cmp.beltEmpty'))),
    h('div.ck-bays', null, ...BAYS.map(bay)));
}

function layerPanel({ case: c, build: b }) {
  const card = h('p.ck-card', null, t(`cmp.sit.${c.situation}`));
  const path = ctrl('pin', 'pin', { class: 'ck-path', 'aria-pressed': String(b.also), 'aria-label': t(b.also ? 'cmp.pathUnpin' : 'cmp.pathPin') },
    h('b', null, t('cmp.path')), h('span', null, t('cmp.pathText')), h('i.ck-state', null, t(b.also ? 'cmp.pathPinned' : 'cmp.pathLoose')));
  const slot = (n) => h('li', null,
    ctrl(`slot-${n}`, `slot:${n}`, { class: 'ck-slot', 'aria-pressed': String(b.mechanism === n), 'aria-label': t(b.mechanism === n ? 'cmp.slotHere' : 'cmp.slotOpen', { n, name: t(`cmp.layer.${n}`) }) }, h('b.ck-n', null, String(n)), t(`cmp.layer.${n}`)),
    b.mechanism === n ? h('div.ck-onslot', null, card, b.also ? h('p.ck-pinned', null, t('cmp.path')) : null) : null);
  return h('div.ck-layer', null,
    h('section.ck-tray', { 'aria-label': t('cmp.sitCap') }, h('h3.cp-cap', null, t('cmp.sitCap')), b.mechanism === null ? h('div.ck-card-tray', null, card, b.also ? h('p.ck-pinned', null, t('cmp.path')) : null) : h('p.cp-empty', null, t('cmp.sitTray')), path),
    h('section.ck-layers', { 'aria-label': t('cmp.layers') }, h('h3.cp-cap', null, t('cmp.layers')), h('ol.ck-slots', null, ...SLOTS.map(slot))));
}

function factPanel({ case: c, build: b }) {
  const frag = consequenceOf(c, { missing: [] }).says; // the fragment as given: the case's own words, nothing joined
  const tile = (p) => ctrl(`tile-${p}`, `join:${p}`, { class: 'ck-tile', 'aria-pressed': String(b.missing.includes(p)), 'aria-label': t(b.missing.includes(p) ? 'cmp.tileOff' : 'cmp.tileJoin', { part: t(`cmp.part.${p}`) }) }, t(`cmp.part.${p}`));
  const on = FACT_PARTS.filter((p) => b.missing.includes(p));
  return h('div.ck-fact', null,
    h('section.ck-frag', { 'aria-label': t('cmp.fragment') }, h('h3.cp-cap', null, t('cmp.fragment')), h('p.ck-card', null, frag),
      h('div.ck-joined', { 'aria-label': t('cmp.joined') }, on.length ? h('ul.ck-chips', null, ...on.map((p) => h('li', null, tile(p)))) : h('p.ck-none', null, t('cmp.joinedNone')))),
    h('section.ck-trayfact', { 'aria-label': t('cmp.tiles') }, h('h3.cp-cap', null, t('cmp.tiles')), h('ul.ck-chips', null, ...FACT_PARTS.filter((p) => !b.missing.includes(p)).map((p) => h('li', null, tile(p))))));
}

export function panel(game) {
  const s = game.state;
  return { keep: keepPanel, layer: layerPanel, fact: factPanel }[kindOf(s.case)](s);
}
