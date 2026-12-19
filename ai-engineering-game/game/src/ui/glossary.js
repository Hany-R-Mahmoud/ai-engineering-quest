import { t } from '../i18n.js';
import { fetchJson } from '../seq/chapter.js';
import { h } from './dom.js';

export function glossaryButton(root, base) {
  return h('button.pill', { type: 'button', onclick: (event) => {
    const opener = event.currentTarget;
    const search = h('input#term-search', { type: 'search' });
    const status = h('p', { role: 'status' }, t('glossary.loading'));
    const list = h('dl');
    const back = h('button.pill.crback', { type: 'button', autofocus: true, onclick: () => dialog.close() }, t('index.back'));
    const dialog = h('dialog.lightbox.glossary', { 'aria-labelledby': 'glossary-title' },
      h('article.sheet.credits', null,
        h('header', null, h('h1#glossary-title', null, t('glossary.title')), back),
        h('div.crbody', null, h('label', { for: 'term-search' }, t('glossary.search')), search, status, list)));
    dialog.addEventListener('close', () => { dialog.remove(); opener.focus({ preventScroll: true }); });
    root.append(dialog);
    dialog.showModal();
    fetchJson(`${base}glossary.json`).then(({ terms }) => {
      const sorted = [...terms].sort((a, b) => a.term.localeCompare(b.term));
      const show = () => {
        const key = search.value.trim().toLocaleLowerCase();
        const matches = sorted.filter(({ term, definition }) => `${term} ${definition}`.toLocaleLowerCase().includes(key));
        status.textContent = matches.length ? '' : t('glossary.empty');
        status.hidden = Boolean(matches.length);
        list.replaceChildren(...matches.flatMap(({ term, definition }) => [h('dt', null, h('strong', null, term)), h('dd', null, definition)]));
      };
      search.addEventListener('input', show);
      show();
    }).catch(() => { status.textContent = t('glossary.error'); });
  } }, t('glossary.title'));
}
