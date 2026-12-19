// Each authored lab links to the lesson's code at the pinned source commit.
import { h } from './dom.js';
import { t } from '../i18n.js';

let refocus = false; // the mark redraws the whole screen: put focus back on the mark button afterwards

export function labCard(game, st) {
  const lab = game.labs.find((l) => l.id === st.lab);
  const marked = game.state.labs.includes(st.step);
  if (refocus) queueMicrotask(() => document.querySelector('.labcard [data-ga-action="mark"]')?.focus());
  refocus = false;
  return h('div.stepcard.labcard', null,
    h('small', null, t('lab.label', { id: st.lab })),
    h('h2', null, lab.title),
    lab.languages.length ? h('p', null, t('lab.languages', { languages: lab.languages.join(', ') })) : null,
    h('h3', null, t('lab.files')),
    h('ul.crfigs', null, lab.files.map((file) => h('li', null, h('code', null, file.split('/').pop())))),
    h('p.lnote', null, t('lab.note')),
    marked ? h('div.lmeta', null, h('span.labbadge', null, t('lab.badge'))) : null,
    h('div.cardrow', null,
      h('a.pill', { href: lab.url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': t('lab.linkAria', { id: st.lab }) }, t('lab.link')),
      h('button.pill', { type: 'button', 'data-ga-action': 'mark', 'aria-pressed': String(marked), onclick: () => { refocus = true; } }, t('lab.mark')),
      h('button.pill.fwd', { type: 'button', 'data-ga-action': 'continue' }, t('lab.continue'))));
}
