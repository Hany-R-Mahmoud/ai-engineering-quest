// Loads one phase from the catalogue's relative data directory.
// Every file is fetched once per chapter object; a failed fetch is not cached, so a retry can succeed.
const TIMEOUT_MS = 15000;

export async function fetchJson(path) {
  const response = await fetch(path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

export async function loadChapter(base) {
  const cache = new Map();
  const get = (path) => {
    if (!cache.has(path)) {
      const p = fetchJson(base + path);
      p.catch(() => cache.delete(path));
      cache.set(path, p);
    }
    return cache.get(path);
  };
  const [steps, rules, rooms, firstPass, keyPoints] = await Promise.all(
    ['steps.json', 'rules.json', 'rooms.json', 'first-pass.json', 'key-points.json'].map(get),
  );
  return {
    base,
    steps, // array, book order, each with heading, room, firstPass (challenges)
    rules,
    rooms,
    firstPass, // {stepId: [caseId, ...]}
    keyPoints,
    unit: (id) => get(`book/units/${id}.json`), // rendered unit: {id, heading, blocks}
    // The chapter owns case data, including shared data needed before a bench can be played.
    cases: async (family) => {
      const file = await get(`cases/${family}.json`);
      if (!file.cases.some((item) => item.cagesFile && !item.cages)) return file;
      const cases = await Promise.all(file.cases.map(async (item) => {
        if (!item.cagesFile || item.cages) return item;
        const { cages } = await get(item.cagesFile);
        return { ...item, cages };
      }));
      return { ...file, cases };
    },
  };
}
