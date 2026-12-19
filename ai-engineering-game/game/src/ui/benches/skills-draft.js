// Skills plugin, part b (S048 skill-draft, K33): a draft Skill card and a drawer of strips; skills.js calls this file for a draft case.
// Moves as in the delegate brief bench: tap-pick a strip (or the "as drafted" stamp) from the drawer, tap the card; a placed strip is lifted by a tap.
// The drawer holds every part, also the ones already on the card (a strip for a part that is there is a wrong add). Every control carries data-ga-action.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { DRAFT_PARTS, check } from '../../engine/families/skills.js';

const KINDS = [...DRAFT_PARTS, 'stamp'];
const label = (p) => t(`sk.d.p.${p}`);
const nameOf = (k) => (k === 'stamp' ? t('sk.d.stamp') : label(k));
const inTray = (b, k) => (k === 'stamp' ? b.missing?.length === 0 : Boolean(b.missing?.includes(k)));

// build = {missing: null|part[]}: `null` is nothing placed (wrong); `[]` is the stamp "as drafted" (a real answer); a lifted last strip goes back to `null`.
export const init = () => ({ missing: null });
export const engineBuild = ({ build }) => (build.missing ? { missing: [...build.missing] } : {});

export function legal({ build, held }) {
  const out = KINDS.filter((k) => !inTray(build, k) && k !== held?.slip).map((k) => ({ id: `pick:${k}` }));
  out.push(...KINDS.filter((k) => inTray(build, k)).map((k) => ({ id: `lift:${k}` })));
  if (held) out.push({ id: 'put' }, { id: 'cancel' });
  return out;
}

export function act(ctx, id) {
  const [kind, a] = id.split(':');
  const { build } = ctx;
  if (kind === 'cancel') ctx.held = null;
  else if (kind === 'pick' && KINDS.includes(a)) ctx.held = { slip: a };
  else if (kind === 'lift' && KINDS.includes(a)) { // the strip goes back to the drawer
    const left = a === 'stamp' ? [] : (build.missing ?? []).filter((x) => x !== a);
    build.missing = left.length ? left : null;
    return true;
  } else if (kind === 'put' && ctx.held) {
    const was = JSON.stringify(build.missing);
    const n = ctx.held.slip;
    ctx.held = null;
    if (n === 'stamp') build.missing = [];
    else if (!inTray(build, n)) build.missing = [...(build.missing ?? []), n]; // a strip after the stamp replaces it
    return JSON.stringify(build.missing) === was ? 'same' : true;
  } else return false;
  return 'same'; // pick and cancel change no arrangement (the probe slip stays)
}

// K33 tags of a commit. Strips carry none: the card answers only when it is sent.
export const tags = (ctx, id) => (id.split(':')[0] === 'send' ? ctx.fam.actionTags(ctx.case, engineBuild(ctx)) : []);

// The probe slip: how far each test errand gets on the card as it stands, never the verdict.
export const probeLines = (k) => k.errands.map((e) => t(`sk.d.probe.${e.id}`, { n: e.moved, of: e.of }));

// Ruling: each part's call (added or left) right or wrong against the key, with its rule.
export function rulingLines({ case: c, build }) {
  const { fields, answer } = check(c, engineBuild({ build }));
  if (!fields) return [t('sk.d.unset', { list: answer.missing.length ? answer.missing.map(label).join(', ') : t('sk.d.nothing') })];
  return DRAFT_PARTS.map((p) => t(`sk.d.${build.missing.includes(p) ? 'add' : 'keep'}${fields[p] ? 'Right' : 'Wrong'}`, { part: label(p), rule: 'K33' }));
}

export function desk(game, lever) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const k = s.probe?.consequence ?? null; // how far each errand got on the card as it stood when the probe ran
  const canProbe = game.legal().some((a) => a.id === 'probe');
  const probeBtn = h('button.sk-go.probe', { type: 'button', 'data-sk': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('sk.d.probe.none') }, t('bench.probe'));
  const bar = h('div.sk-bar', null, probeBtn, k ? h('div.sk-note', { role: 'status' }, ...probeLines(k).map((x) => h('p', null, x))) : null);

  const strip = (p) => h('li.sk-strip', null, h('b', null, label(p)), h('span.sk-bars', { 'aria-hidden': 'true' }, h('i'), h('i')));
  const placedOnes = b.missing === null ? [] : b.missing.length ? b.missing : ['stamp'];
  const seal = (x) => (x === 'stamp' ? '.seal' : '');
  const added = placedOnes.map((x) => h('li', null, h(`button.sk-strip.added${seal(x)}`, { type: 'button', 'data-sk': `in-${x}`, 'data-ga-action': `lift:${x}`, 'aria-label': t('sk.d.slip.lift', { what: nameOf(x) }) }, h('b', null, nameOf(x)))));
  const present = DRAFT_PARTS.filter((p) => c.present.includes(p));
  const card = h('section.sk-st', { 'aria-label': t('sk.d.card') },
    h('h3.sk-cap', null, t('sk.d.card')),
    h('div.sk-card', null,
      h('ul.sk-strips', null, ...(present.length ? present.map(strip) : [h('li.sk-strip.blank', null, t('sk.d.blank'))])),
      h('h4.sk-tcap', null, t('sk.d.tray')),
      h('ul.sk-strips.placed', null, ...added,
        added.length || held ? null : h('li.sk-dash', null, t('sk.d.trayEmpty')),
        held ? h('li', null, h('button.sk-drop', { type: 'button', 'data-sk': 'drop', 'data-ga-action': 'put' }, t('sk.d.drop'))) : null)));

  const slip = (x) => {
    if (inTray(b, x)) return h('li', null, h(`div.sk-slip${seal(x)}.out`, { role: 'group', 'aria-label': t('sk.d.slip.in', { what: nameOf(x) }) }, h('span', null, nameOf(x))));
    const isHeld = held?.slip === x;
    return h('li', null, h(`button.sk-slip${seal(x)}${isHeld ? '.hold' : ''}`, { type: 'button', 'data-sk': `slip-${x}`, 'data-ga-action': isHeld ? 'cancel' : `pick:${x}`, 'aria-pressed': String(isHeld), 'aria-label': t(isHeld ? 'sk.d.slip.drop' : 'sk.d.slip.pick', { what: nameOf(x) }) }, h('span', null, nameOf(x))));
  };
  const drawer = h('section.sk-st', { 'aria-label': t('sk.d.drawer') }, h('h3.sk-cap', null, t('sk.d.drawer')), h('ul.sk-slips', null, ...KINDS.map(slip)));

  const hint = held
    ? h('p.hint.held.sk-hint', null, held.slip === 'stamp' ? t('sk.d.held.stamp') : t('sk.d.held.slip', { what: label(held.slip) }),
      h('button.putdown', { type: 'button', 'data-sk': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t('sk.d.hint'));
  return h('section.desk', { 'aria-label': t('bench.customer') }, h('div.capsule.sk', null, card, drawer, bar), hint, lever);
}
