import { createGame } from './game.js';
import { setStrings, t } from './i18n.js';
import { bookSaveIssue, chapterStore, onBookSaveChange, readBookSave, writeBookSave } from './save.js';
import { mount, loadNotes } from './ui/app.js';
import { fetchJson, loadChapter } from './seq/chapter.js';
import { chapterStatus, loadCatalog, loadSummaries } from './seq/world.js';
import { plugins } from './ui/benches/index.js';
import { registerOffline, savePhaseOffline } from './ui/update-notice.js';
import { h } from './ui/dom.js';
import { mountHall } from './ui/hall.js';
import { roomOpening, scopeNote } from './ui/room-open.js';
import { creditsView } from './ui/credits.js';
import { progressUi } from './ui/progress-view.js';
import { loadQuestions } from './ui/question.js';

const root = document.getElementById('app');
const params = new URLSearchParams(location.search);
// Builder-only flags must never bypass the public hall on hosted origins.
const localBuilder = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const direct = localBuilder && ['chapter', 'step', 'seed', 'hook', 'fast'].some((key) => params.has(key));
const builderGA = localBuilder && (direct || params.get('ga') === '1');
const { installGA } = builderGA ? await import('./ga-adapter.js') : {};
const loaded = new Map();
let catalog;
let summaries = {};
let hall;
let busy = false;
let activeChapter;
let disposeChapter;
let returningToHall = false;

async function loadGame(entry) {
  const base = entry.dataFolder;
  if (!loaded.has(entry.id)) {
    const load = (async () => {
      const chapter = await loadChapter(base);
      const families = [...new Set(chapter.steps.map((step) => step.family).filter((family) => Object.hasOwn(plugins, family)))];
      const [cases, questions, labs] = await Promise.all([
        Promise.all(families.map(async (family) => [family, await chapter.cases(family)])),
        loadQuestions(base),
        fetchJson(`${base}labs.json`).then((file) => file.labs),
      ]);
      return { chapter, cases: Object.fromEntries(cases), questions, labs };
    })();
    load.catch(() => loaded.delete(entry.id));
    loaded.set(entry.id, load);
  }
  const [data, notes] = await Promise.all([
    loaded.get(entry.id), loadNotes(base).catch(() => ({})),
  ]);
  return { ...data, notes, store: chapterStore(entry.id) };
}

const statusOf = (entry, book) => chapterStatus(entry, catalog, summaries, book);

function hallState() {
  const book = readBookSave();
  return {
    statuses: Object.fromEntries(catalog.chapters.map((entry) => [entry.id, statusOf(entry, book)])),
    issue: bookSaveIssue(),
  };
}

function refreshHall() {
  if (!hall) return;
  const { statuses, issue } = hallState();
  hall.update(statuses, issue);
}

function leaveHall() {
  hall?.destroy();
  hall = null;
}

function showHall(focusChapter) {
  root.replaceChildren();
  hall = mountHall(root, {
    catalog, ...hallState(), focusChapter, onEnter: enterChapter,
    onCredits: () => {
      if (busy) return;
      leaveHall();
      const page = creditsView({ onClose: () => {
        showHall();
        root.querySelector('[data-hall-action="credits"]')?.focus();
      } });
      root.append(page.el);
      page.focus();
    },
    onTransfer: () => {
      if (busy) return;
      leaveHall();
      const host = h('article.sheet', { 'aria-labelledby': 'transfer-title' });
      const back = h('button.pill', { type: 'button', onclick: () => {
        showHall();
        root.querySelector('[data-hall-action="transfer"]')?.focus();
      } }, t('index.back'));
      host.append(h('header', null, h('h2#transfer-title', null, t('hall.transfer')), back));
      host.append(progressUi(null, host).actions);
      root.append(h('main.screen', null, host));
      back.focus();
    },
    onRecover: () => {
      if (busy) return;
      readBookSave();
      if (bookSaveIssue() === 'corrupt') {
        writeBookSave((book) => book, { replaceCorrupt: true });
        refreshHall();
      }
    },
  });
}

async function returnToHall() {
  if (!activeChapter || returningToHall) return;
  returningToHall = true;
  if (!direct && history.state?.chapter) {
    history.back();
    return;
  }
  if (direct) summaries = await loadSummaries(catalog, summaries);
  finishChapterExit();
}

function finishChapterExit() {
  const id = activeChapter;
  if (!id) return;
  activeChapter = null;
  returningToHall = false;
  disposeChapter?.();
  disposeChapter = null;
  showHall(id);
}

async function enterChapter(id) {
  const entry = catalog.chapters.find((item) => item.id === id);
  if (busy || !entry?.built || !hall) return;
  busy = true;
  root.querySelector('.book-entry-error')?.remove();
  try {
    if (statusOf(entry, readBookSave()).unavailable) {
      summaries = await loadSummaries(catalog, summaries);
      refreshHall();
    }
    if (!statusOf(entry, readBookSave()).open) return;
    const data = await loadGame(entry);
    if (!hall || !statusOf(entry, readBookSave()).open) {
      refreshHall();
      return;
    }
    const requiredN = data.chapter.steps.filter((x) => x.required).length; // same count as the hall card
    const phase = { id: entry.id, title: entry.title, count: requiredN, placeholder: !entry.openingArt };
    const opening = roomOpening(data.chapter, phase, () => {
      const game = createGame(data);
      game.startChapter();
      const unmount = mount(root, game, { ...data, onHall: returnToHall, lastChapter: entry === catalog.chapters.at(-1), openingArt: entry.openingArt });
      if (builderGA) installGA(game, params, entry); // builder play tools: harness API with the real phase save
      disposeChapter = () => {
        unmount();
        game.destroy();
        delete window.__GA__;
        document.querySelector('body > [data-ga-action="idle"]')?.remove();
      };
    }, { focusHeading: true, art: entry.openingArt, note: scopeNote(id) });
    if (!direct) {
      const state = { chapter: id };
      if (history.state?.chapter) history.replaceState(state, '');
      else history.pushState(state, '');
    }
    activeChapter = id;
    savePhaseOffline(id);
    leaveHall();
    root.replaceChildren(h('main.screen', null,
      h('header.bar.chapter-navigation', null, h('h1', null, t('title.name')), h('button.pill.hallbtn', { type: 'button', onclick: returnToHall }, t('hall.back'))),
      opening.el));
    opening.focus();
  } catch (error) {
    const notice = h('p.book-entry-error', { role: 'alert' }, 'Could not load this chapter. Select it again to retry.');
    root.querySelector('.book-hall')?.prepend(notice);
    console.error(error);
  } finally {
    busy = false;
  }
}

try {
  const [strings, bookCatalog] = await Promise.all([fetchJson('i18n/en.json'), loadCatalog()]);
  setStrings(strings);
  catalog = bookCatalog;
  if (direct && catalog.chapters.length) {
    const wanted = params.get('chapter');
    const entry = catalog.chapters.find((item) => item.built && (!wanted || item.id === wanted));
    if (!entry) throw new Error('Chapter unavailable');
    const data = await loadGame(entry);
    const game = createGame({ ...data, sandboxed: true });
    activeChapter = entry.id;
    const unmount = mount(root, game, { ...data, onHall: returnToHall, lastChapter: entry === catalog.chapters.at(-1), openingArt: entry.openingArt });
    installGA(game, params, entry);
    disposeChapter = () => {
      unmount();
      game.destroy();
      delete window.__GA__;
      delete window.__abg;
      document.querySelector('body > [data-ga-action="idle"]')?.remove();
      delete document.documentElement.dataset.gaFlow;
      delete document.documentElement.dataset.gaState;
    };
  } else {
    summaries = await loadSummaries(catalog);
    showHall();
    onBookSaveChange(refreshHall);
    window.addEventListener('popstate', finishChapterExit);
  }
  registerOffline();
} catch (error) {
  root.replaceChildren(h('p', { role: 'alert' }, 'Could not load the game. Reload to retry.'));
  console.error(error);
}
