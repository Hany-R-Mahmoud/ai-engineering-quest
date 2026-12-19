// The chapter index (R42): all steps in book order, grouped by room. Also the pure helpers the top bar and the family tag share.
import { h } from './dom.js';
import { t } from '../i18n.js';
import { plugins } from './benches/index.js';
import { points, chapterComplete } from '../seq/sequence.js';
import { progressUi } from './progress-view.js';

const KIND = { read: 'read', challenge: 'bench', question: 'question', lab: 'lab' };
// a step the machine can play today: a leaflet, a thought question, a lab card, or a bench whose family has a plugin
const built = (x) => x.type === 'read' || x.type === 'question' || x.type === 'lab' || (x.type === 'challenge' && Boolean(plugins[x.family]));

export function stepState(game, x, save) {
  const s = game.state;
  if (s.done.includes(x.step) || (x.type === 'lab' && save.labs.includes(x.step))) return 'done';
  if (!built(x)) return 'soon';
  return game.isOpen(x.step) ? 'open' : 'locked';
}

export const maxPoints = (steps) => steps.filter((x) => x.type !== 'lab').length;
export const familyName = (f) => f.replace(/-/g, ' '); // CSS capitalises it
export const sealsOfRoom = (steps, save, roomId) => [...new Set(steps.filter((x) => x.room === roomId && x.family).map((x) => x.family))].reduce((n, f) => n + (save.seals[f] ?? 0), 0);
export const pointsOf = (game, save) => points(game.chapter.steps, { ...save, done: game.state.done });

// The star run for a family: three marks, filled up to `best`.
export const starRun = (n) => h('span.starrun', { role: 'img', 'aria-label': t('index.stars', { n }) }, ...[1, 2, 3].map((i) => h(`i${i <= n ? '.on' : ''}`)));

let openRooms = null;
let lastEl = null; // resets default room expansion when the index closes and reopens

// onPick(id) opens a step; onClose() closes the index.
export function indexView(game, { onPick, onClose }) {
  const { steps, rooms } = game.chapter;
  const save = game.readSave();
  const s = game.state;
  const required = steps.filter((x) => x.required);
  const doneN = required.filter((x) => s.done.includes(x.step)).length;
  const complete = chapterComplete(steps, s.done);
  if (!lastEl?.isConnected || !openRooms) {
    const curRoom = steps.find((x) => x.step === s.step)?.room;
    openRooms = new Set(rooms.filter((r) => {
      const own = steps.filter((x) => x.room === r.id);
      return r.id === curRoom || own.some((x) => stepState(game, x, save) === 'open');
    }).map((r) => r.id));
    if (!openRooms.size && rooms.length) openRooms.add(curRoom ?? rooms.at(-1).id);
  }

  const row = (x, i) => {
    const st = stepState(game, x, save);
    const tap = st === 'done' || st === 'open';
    const here = x.step === s.step;
    const reviews = x.type === 'challenge' ? save.reviews[x.step] ?? 0 : x.type === 'read' ? Math.max(0, (save.reads[x.unit] ?? 0) - 1) : 0;
    const best = x.family ? save.best[x.family] ?? 0 : 0;
    const body = [
      h('b.sid', null, i + 1),
      h('span.ititle', null, x.heading),
      h('span.imeta', null,
        h('span.kind', null, t(`index.kind.${KIND[x.type]}`)),
        x.family ? h('span.ifam', null, familyName(x.family)) : null,
        h(`span.state.${st}`, null, t(here && st !== 'done' ? 'index.state.here' : `index.state.${st}`)),
        x.family && st !== 'soon' ? starRun(best) : null,
        reviews ? h('span.revn', null, t('index.reviews', { n: reviews })) : null),
    ];
    const cls = `.irow.${st}${here ? '.here' : ''}`;
    return h('li', null, tap
      ? h(`button${cls}`, { type: 'button', 'aria-current': here ? 'step' : null, onclick: () => onPick(x.step) }, ...body)
      : h(`div${cls}`, null, ...body));
  };

  const group = (r) => {
    const own = steps.filter((x) => x.room === r.id);
    const need = own.filter((x) => x.required);
    const doneCount = need.filter((x) => s.done.includes(x.step)).length;
    const lit = game.roomLit(r.id);
    const hasOpen = own.some((x) => stepState(game, x, save) === 'open');
    const rState = lit ? 'done' : (hasOpen || own.some((x) => x.step === s.step)) ? 'open' : 'locked';
    const sealed = sealsOfRoom(steps, save, r.id);
    const expanded = openRooms.has(r.id);
    const listId = `ir-list-${r.id}`;
    const list = h('ol.irows', { id: listId, hidden: !expanded }, ...own.map(row));
    const head = h('button.iroom-head', {
      type: 'button',
      'aria-expanded': String(expanded),
      'aria-controls': listId,
      onclick: () => {
        const show = list.hidden;
        list.hidden = !show;
        head.setAttribute('aria-expanded', String(show));
        if (show) openRooms.add(r.id); else openRooms.delete(r.id);
      },
    },
      h(`span.lamp${lit ? '' : '.dark'}${sealed ? '.sealed' : ''}`, { role: 'img', 'aria-label': t(lit ? 'index.lampLit' : 'index.lampDark') }),
      h('span.iroom-name', { id: `ir-${r.id}` }, r.title ?? t(r.nameKey)),
      h('span.iroom-meta', null,
        h(`span.rstate.${rState}`, null, t(`index.roomState.${rState}`)),
        h('span.rcount', null, t('index.roomDone', { done: doneCount, total: need.length })),
        sealed ? h('span.sealchip', null, h('i.seal'), t('index.seals', { n: sealed })) : null));
    return h(`section.iroom.${rState}`, { 'aria-labelledby': `ir-${r.id}` }, head, list);
  };

  const back = h('button.pill.iback', { type: 'button', onclick: onClose }, t('index.back'));
  const el = h('article.sheet.index', { 'aria-label': t('index.title') },
    h('header', null, h('h2', null, t('index.title')), back),
    h('div.isum', null,
      h('span', null, t('index.progress', { done: doneN, total: required.length })),
      h('span', null, t('points.of', { n: pointsOf(game, save), total: maxPoints(steps) })),
      complete ? h('b.icomplete', { role: 'status' }, t('index.complete', { n: required.length })) : null),
    h('div.ibody', null, ...rooms.map(group)));
  lastEl = el;
  const prog = progressUi(game, el); // Export and Import (Spec 7a): two buttons in the summary row, and the page they open over this sheet
  el.querySelector('.isum').append(prog.actions);
  return { el, focus: () => prog.focus() || (el.querySelector('.irows:not([hidden]) button.irow.here') ?? el.querySelector('button.iroom-head') ?? back).focus({ preventScroll: true }), reveal: () => el.querySelector('.irows:not([hidden]) .irow.here')?.scrollIntoView({ block: 'center' }) };
}
