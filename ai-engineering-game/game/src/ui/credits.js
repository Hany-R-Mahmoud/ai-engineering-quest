// Credits for chapter figures, fonts and engine.
// A whole page over the screen it came from; Back (or Escape) returns there.
import { h } from './dom.js';
import { t } from '../i18n.js';
import { offlineAvailable, saveAllOffline } from './update-notice.js';

const out = { target: '_blank', rel: 'noopener noreferrer' };
const sourceCommit = 'ac1e9861cb3cac0b9d87db1d2fe21a6322a134d9'; // source/SOURCE.md

async function loadFigureCredits() {
  const get = (path) => fetch(path, { signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(path))));
  const { chapters } = await get('data/chapters.json');
  const rows = await Promise.all(chapters.filter((c) => c.built && c.dataFolder).map(async (c) => {
    const index = await get(`${c.dataFolder}book/index.json`);
    const figures = new Set(index.flatMap((u) => u.figures ?? []));
    return { n: c.number, count: figures.size, credit: index.find((u) => u.figureCredit)?.figureCredit ?? '' };
  }));
  return rows.filter((r) => r.count);
}

export function creditsView({ onClose }) {
  const back = h('button.pill.crback', { type: 'button', onclick: onClose }, t('index.back'));
  // Figure credits come from each chapter's book index.
  const figs = h('ul.crfigs', { 'aria-live': 'polite' });
  loadFigureCredits().then((rows) => figs.replaceChildren(...rows.map((r) => h('li', null, t('credits.figuresLine', r))))).catch(() => {});
  const offlineStatus = h('p', { role: 'status' });
  const offlineButton = h('button.pill', { type: 'button', onclick: async () => {
    offlineButton.disabled = true;
    offlineStatus.textContent = t('offline.saving');
    const saved = await saveAllOffline().catch(() => false);
    offlineStatus.textContent = t(saved ? 'offline.saved' : 'offline.retry');
    offlineButton.disabled = false;
  } }, t('offline.saveAll'));
  const el = h('main.screen.credits', { 'data-ga-world': '' },
    h('article.sheet.credits', { 'aria-labelledby': 'crtitle' },
      h('header', null, h('h1#crtitle', null, t('credits.title')), back),
      h('div.crbody', null,
        offlineAvailable() ? h('section', null, offlineButton, offlineStatus) : null,
        h('section', null,
          h('h2', null, t('credits.source')),
          h('p', null, t('credits.changes')),
          h('a.crcommit', { href: `https://github.com/rohitg00/ai-engineering-from-scratch/tree/${sourceCommit}`, ...out }, sourceCommit),
          h('details', null, h('summary.pill', null, t('credits.mit')), h('pre.crlic', null, t('credits.sourceLicense')))),
        h('section', null, h('h3', null, t('credits.figuresHead')), figs),
        h('section.crfonts', null,
          h('p', null, t('credits.fonts')),
          h('div.crrow', null,
            h('a.pill', { href: 'fonts/OFL-IM-Fell-English.txt', ...out }, t('credits.ofl', { name: 'IM Fell English' })),
            h('a.pill', { href: 'fonts/Apache-2.0-Special-Elite.txt', ...out }, t('credits.ofl', { name: 'Special Elite' })),
            h('a.pill', { href: 'fonts/OFL-Outfit.txt', ...out }, t('credits.ofl', { name: 'Outfit' })),
            h('a.pill', { href: 'fonts/OFL-PlusJakartaSans.txt', ...out }, t('credits.ofl', { name: 'Plus Jakarta Sans' })))),
        h('section', null, h('h3', null, t('credits.engine')),
          h('p', null, t('credits.libraries')),
          h('div.crrow', null,
            h('a.pill', { href: 'https://github.com/Hany-R-Mahmoud/agent-ai/tree/5e5bec7', ...out }, 'Agent-AI'),
            h('a.pill', { href: 'fonts/temml/LICENSE', ...out }, t('credits.ofl', { name: 'Temml' })))))));
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation(); // app.js would read it as "close the index"
    onClose();
  });
  return { el, focus: () => back.focus({ preventScroll: true }) };
}
