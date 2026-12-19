// Progress on this device: a book of chapter saves, including `seals` (I-15, local only).
// Every storage call is wrapped; a failure never throws. `isSaved()` feeds the visible "not saved" note.
// Points and badges are derived from `done`, `answers` and `labs` (seq/sequence.js), never stored (R31).
export const BOOK_KEY = 'ai-engineering-game:v1';
export const isChapterId = (id) => /^p\d{2}$/.test(id);
export const blankChapterSave = () => ({ v: 1, done: [], best: {}, answers: {}, at: { step: null, block: 0 }, reads: {}, reviews: {}, labs: [], seals: {} });
const record = (x) => x && typeof x === 'object' && !Array.isArray(x);

const strings = (x) => (Array.isArray(x) ? x.filter((s) => typeof s === 'string') : []);
const map = (x, ok) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, v]) => ok(v))) : {});
const ints = (x) => map(x, Number.isInteger);
const text = (x) => map(x, (v) => typeof v === 'string');

// Keeps what has the right type, drops the rest, so one bad field never costs the whole save.
function normalize(j) {
  if (!record(j) || j.v !== 1) return blankChapterSave();
  const at = j.at && typeof j.at === 'object' ? j.at : {};
  return {
    v: 1,
    done: union(strings(j.done), []),
    best: ints(j.best),
    answers: text(j.answers),
    // `at.stars` (only while a bench is part won): the stars of the capsules already won, so a reload resumes at capsule stars.length + 1
    at: {
      step: typeof at.step === 'string' ? at.step : null,
      block: Number.isInteger(at.block) && at.block >= 0 ? at.block : 0,
      ...(Array.isArray(at.stars) && at.stars.length && at.stars.every((n) => Number.isInteger(n) && n >= 1 && n <= 3) ? { stars: [...at.stars] } : {}),
      ...(Number.isInteger(at.lamps) && at.lamps >= 0 && at.lamps <= 3 ? { lamps: at.lamps } : {}),
      ...(at.stake === 0 || at.stake === 1 ? { stake: at.stake } : {}),
      ...(Number.isSafeInteger(at.retries) && at.retries > 0 ? { retries: at.retries } : {}),
      ...(Number.isInteger(at.probes) && at.probes > 0 && at.probes < 3 ? { probes: at.probes } : {}),
      ...(typeof at.cold === 'string' ? { cold: at.cold } : {}),
    },
    reads: ints(j.reads),
    reviews: ints(j.reviews),
    labs: union(strings(j.labs), []),
    seals: ints(j.seals),
  };
}

let ok = true; // false after a storage call failed, true again after a write went through

let issue = null;
export const bookSaveIssue = () => issue; // 'corrupt' or 'future', after reading the book
const blankBook = () => ({ v: 2, chapters: {} });
const parse = (raw) => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};
const normalizeBook = (book) => ({
  v: 2,
  chapters: Object.fromEntries(Object.entries(book.chapters)
    .filter(([id, save]) => isChapterId(id) && record(save) && save.v === 1)
    .map(([id, save]) => [id, normalize(save)])),
});

function loadBook(storage) {
  issue = null;
  const raw = storage.getItem(BOOK_KEY);
  if (raw != null) {
    const book = parse(raw);
    if (Number.isInteger(book?.v) && book.v > 2) {
      issue = 'future';
      ok = false;
      return blankBook();
    }
    if (book?.v === 2 && record(book.chapters)) return normalizeBook(book);
    issue = 'corrupt';
  }
  return blankBook();
}

export function readBookSave() {
  try {
    return loadBook(globalThis.localStorage);
  } catch {
    ok = false;
    return blankBook();
  }
}

// Re-read before updating to include progress from another tab. An explicit recovery may replace corrupt data.
export function writeBookSave(update, { replaceCorrupt = false } = {}) {
  try {
    const storage = globalThis.localStorage;
    const current = loadBook(storage);
    if (issue === 'future' || (issue === 'corrupt' && !replaceCorrupt)) return (ok = false);
    storage.setItem(BOOK_KEY, JSON.stringify(normalizeBook(update(current))));
    issue = null;
    ok = true;
  } catch {
    ok = false;
  }
  return ok;
}

// Calls `fn(save)` with the fresh save when another tab changes or clears it. Returns a stop function.
function onStorageChange(fn) {
  if (typeof window === 'undefined') return () => {};
  const target = window;
  const h = (e) => {
    if (e.key === BOOK_KEY || e.key === null) fn();
  };
  target.addEventListener('storage', h);
  return () => target.removeEventListener('storage', h);
}

export const onBookSaveChange = (fn) => onStorageChange(() => fn(readBookSave()));

// Test runs (`?step=`, `?hook=1`) keep their save in memory: reads and writes never reach localStorage.
export function chapterStore(chapterId = null) {
  if (chapterId !== null && !isChapterId(chapterId)) throw new RangeError('Invalid chapter ID');
  let mem = chapterId === null ? blankChapterSave() : null;
  const chapter = (book) => book.chapters[chapterId] ?? blankChapterSave();
  return {
    isSaved: () => mem !== null || ok,
    isScratch: () => mem !== null,
    scratch: (on, from = null) => { mem = on || chapterId === null ? normalize(from) : null; },
    readSave: () => mem ? normalize(mem) : chapter(readBookSave()),
    writeSave(update) {
      if (mem) {
        mem = normalize(update(normalize(mem)));
        return true;
      }
      return writeBookSave((book) => ({
        ...book,
        chapters: { ...book.chapters, [chapterId]: normalize(update(chapter(book))) },
      }));
    },
    onSaveChange: (fn) => onStorageChange(() => { if (!mem) fn(chapter(readBookSave())); }),
  };
}

// A game without a catalogue entry may run as a scratch session, never as a real phase.
export const { readSave, writeSave, onSaveChange, scratch, isScratch, isSaved } = chapterStore();
export const union = (a, b) => [...new Set([...a, ...b])].sort();
