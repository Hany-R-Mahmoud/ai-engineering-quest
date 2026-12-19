import { fetchJson } from './chapter.js';

export const loadCatalog = () => fetchJson('data/chapters.json');

export async function loadSummaries(catalog, previous = {}) {
  return Object.fromEntries(await Promise.all(catalog.chapters.filter((entry) => entry.built).map(async (entry) => {
    const summary = previous[entry.id] ?? await fetchJson(`${entry.dataFolder}summary.json`).catch(() => null);
    return [entry.id, summary];
  })));
}

function counts(id, summaries, book) {
  const required = summaries[id]?.requiredSteps;
  if (!Array.isArray(required)) return null;
  const done = new Set(book.chapters[id]?.done);
  const completedSteps = required.filter((step) => done.has(step)).length;
  return { done: completedSteps === required.length, completedSteps, requiredSteps: required.length };
}

export function chapterStatus(entry, catalog, summaries, book) {
  const empty = { done: false, completedSteps: 0, requiredSteps: 0 };
  if (!entry.built) return { ...empty, open: false, unavailable: false, outOfOrder: false };
  const status = counts(entry.id, summaries, book);
  const position = catalog.chapters.findIndex(({ id }) => id === entry.id);
  const earlier = catalog.chapters.slice(0, position).find((item) => item.built
    && !counts(item.id, summaries, book)?.done);
  // A chapter the player has already entered opens without the notice (U35).
  const outOfOrder = Boolean(status && !status.done && earlier && !Object.hasOwn(book.chapters, entry.id));
  return {
    ...status ?? empty,
    open: Boolean(status),
    unavailable: !status,
    outOfOrder,
    ...(outOfOrder && { earlierChapter: earlier.number }),
  };
}
