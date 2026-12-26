// Room openings: the first time a room's first step opens, its owner art, its name and one Continue. Never again once that step is done.
// `s.seenRooms` keeps a room from showing twice in one visit or episode (not written to Save, so reload on an unfinished first step shows it again).
import { h } from './dom.js';
import { t } from '../i18n.js';
import { sourceScope } from '../source-scope.js';

// Every image is 1200x900 (visual v2). CSS only fits them (object-fit), the files are never cropped.

// The room whose opening is due for game state `s`, or null. A `?step=` run, a resumed page and a finished step never get one.
export function openingFor(chapter, s) {
  if (!s.step || s.solo || s.block > 0 || s.done.includes(s.step)) return null;
  const room = chapter.rooms.find((r) => r.steps?.[0] === s.step);
  return room && !(s.seenRooms ?? []).includes(room.id) ? room : null;
}

// A phase opening carries `count` (its required steps); a room opening counts its own steps.
export const countText = (room, roomSteps) => (room.count == null
  ? t('roomOpen.count', { n: roomSteps })
  : t('phaseOpen.count', { n: room.count }));

// One line on a phase opening when it leaves out or rewrites source lessons, or null.
export function scopeNote(chapterId) {
  const scope = sourceScope[chapterId];
  if (!scope) return null;
  return scope.rewritten ? t('phaseOpen.rewritten') : t('phaseOpen.missing', { missing: scope.missing.length, total: scope.lessons });
}

const KIND = { read: 'read', challenge: 'work', lab: 'lab', question: 'question' };

export function framedArt(className, src) {
  return src ? h(`img.${className}`, { src, width: 1200, height: 900, alt: '', loading: 'lazy' })
    : h(`div.${className}`, { 'aria-hidden': 'true' });
}

// The room's real steps, consecutive steps of one kind grouped: [{kind, n}]
export function roomMap(steps) {
  const groups = [];
  for (const x of steps) {
    const kind = KIND[x.type];
    if (!kind) continue;
    if (groups.at(-1)?.kind === kind) groups.at(-1).n += 1;
    else groups.push({ kind, n: 1 });
  }
  if (groups.length <= 5) return groups;
  // rooms that alternate kinds (read, work, read, work...) would give a long list: show one total per kind, in first-seen order
  const totals = [];
  for (const g of groups) {
    const seen = totals.find((x) => x.kind === g.kind);
    if (seen) seen.n += g.n; else totals.push({ ...g });
  }
  return totals;
}

// `art`: the picture to frame; rooms have none of their own, so a room opening shows the chapter's opening image (a path under the game folder).
export function roomOpening(chapter, room, onContinue, { focusHeading = false, art = null, note = null } = {}) {
  const go = (e) => { e?.stopPropagation?.(); onContinue(room.id); };
  const n = chapter.steps.filter((x) => x.room === room.id).length;
  const title = room.title ?? t(room.nameKey);
  const groups = roomMap(chapter.steps.filter((x) => x.room === room.id));
  const word = (g) => t(`roomOpen.kind.${g.kind}`);
  const count = (g) => (g.kind === 'question' || g.n === 1 ? '' : ` ${g.n}`);
  const map = groups.length < 2 ? null : [
    h('ol.rmap', { tabindex: '0', 'aria-label': t('roomOpen.mapLabel') }, ...groups.map((g, i) => h('li', null,
      h('b.rn', { 'aria-hidden': 'true' }, i + 1), h('span.rk', null, word(g)), h('span.rd', null, t(`roomOpen.d.${g.kind}${g.n === 1 ? 'One' : ''}`, { n: g.n }))))),
    h('div.rline', { 'aria-hidden': 'true' }, ...groups.flatMap((g, i) => [i ? h('span.ra', null, '\u2192') : null, h('span.rs', null, word(g) + count(g))])),
  ];
  const btn = h('button.openleaf', { type: 'button', 'data-primary': '', onclick: go }, t('roomOpen.continue'));
  const heading = h('h2', { tabindex: focusHeading ? -1 : null }, title);
  const el = h(`article.sheet.compact.opening${focusHeading && room.placeholder ? '.area-placeholder' : ''}`, { 'aria-label': title },
    framedArt('openart', room.art ? `art/${room.art.replace(/^art\//, '')}` : art),
    h('div.opentext', null,
      h('span.eyebrow', null, t('roomOpen.eyebrow')),
      heading,
      h('p', null, room.text ?? countText(room, n)),
      note ? h('p.scope-note', null, note) : null,
      ...(map ?? []),
      btn));
  return { el, focus: () => (focusHeading ? heading : btn).focus({ preventScroll: true }), go };
}
