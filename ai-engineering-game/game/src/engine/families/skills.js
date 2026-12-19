// skills: K31/K32 (routing by description conditions, progressive disclosure) and K33 (the four questions a Skill answers).
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/skills.py.
// Two case shapes: routing (tag skill-routing: catalog, taskIntent, userTypedSlashCommand -> skill, bodyArrives, nextReference)
// and draft (tag skill-draft: present -> missing).
// Build: routing {skill: name|null, bodyArrives, nextReference: name|null}, a field left undefined is not placed (null is a real answer);
// draft {missing: part[]} (the strips the player added to the written draft; [] = leave it as drafted).
// Mode `library` has three more shapes (see `libraryShape`):
//   bundle {skill: {manifest, references}, requiredManifest, files} -> {valid, missingManifest, missingFiles}; build {missingManifest: [field], missingFiles: [file]} (the gaps the player flagged; valid is read off them)
//   invocation {skills: [{id, mistakeCost, convenience}]} -> {invocation: {id: 'human'|'model'}}; build {invocation: {id: 'human'|'model'}}
//   shelf {attempts, queries} -> {shelf: [id], routes: {queryId: id|null}}; build {shelf: [id], routes: {queryId: id|null}}
import { authoredDraw } from '../authored.js';
import { mulberry32, pickInt } from '../rng.js';

export const DRAFT_PARTS = ['name', 'description', 'appliesTo', 'order', 'confirmWhen', 'doneWhen'];
// Layer 3 reference per (skill, task) in the book's PPTX example (L792, L810); none for the other catalog skills (I-8).
const REFERENCE = new Map([
  ['pptx/create_deck', 'html2pptx.md'],
  ['pptx/edit_deck', 'XML reference'],
]);
const ROUTE_KEYS = ['skill', 'bodyArrives', 'nextReference'];
// The three test errands of the draft bench: each runs through its parts in order and stalls at the first one the card lacks.
const ERRANDS = [
  { id: 'pick', needs: ['name', 'description', 'appliesTo'] },
  { id: 'follow', needs: ['order', 'confirmWhen'] },
  { id: 'finish', needs: ['doneWhen'] },
];

export const shape = (c) => (c.mode === 'library' ? 'library' : c.mode === 'evidence-draft' ? 'evidence-draft' : 'present' in c ? 'draft' : 'routing');
export const libraryShape = (c) => ('skill' in c ? 'bundle' : 'skills' in c ? 'invocation' : 'shelf');

const words = (text) => new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
// A query picks the shelf skill sharing the most distinct words with its description; ties go to the earlier one, none when no word is shared.
export const routeOf = (shelf, text) => {
  const asked = words(text);
  let best = null;
  let top = 0;
  for (const a of shelf) {
    const score = [...words(a.description)].filter((w) => asked.has(w)).length;
    if (score > top) [best, top] = [a.id, score];
  }
  return best;
};

function library(c) {
  const kind = libraryShape(c);
  if (kind === 'bundle') {
    const missingManifest = c.requiredManifest.filter((f) => !c.skill.manifest.includes(f));
    const missingFiles = c.skill.references.filter((r) => !c.files.includes(r));
    return { valid: !missingManifest.length && !missingFiles.length, missingManifest, missingFiles };
  }
  if (kind === 'invocation') return { invocation: Object.fromEntries(c.skills.map((s) => [s.id, s.mistakeCost > s.convenience ? 'human' : 'model'])) };
  const shelf = c.attempts.filter((a) => a.result === 'success');
  return { shelf: shelf.map((a) => a.id), routes: Object.fromEntries(c.queries.map((q) => [q.id, routeOf(shelf, q.text)])) };
}
const matches = (s, intent) => s.use.includes(intent) && !s.skip.includes(intent); // a skip match beats a use match

function solveEvidenceDraft(c) {
  const covered = new Set(c.slips.filter((s) => s.state === 'present').map((s) => s.key));
  const missing = c.required.filter((k) => !covered.has(k));
  return { missing, complete: missing.length === 0 };
}

export function solve(c) {
  if (c.mode === 'evidence-draft') return solveEvidenceDraft(c);
  if (c.mode === 'library') return library(c);
  if ('present' in c) return { missing: DRAFT_PARTS.filter((p) => !c.present.includes(p)) };
  const pick = c.catalog.find((s) => matches(s, c.taskIntent));
  if (!pick) return { skill: null, bodyArrives: 'none', nextReference: null };
  const arrives = c.userTypedSlashCommand ? 'client_expands_body_directly' : 'model_loads_body_via_skill_or_read_tool';
  return { skill: pick.name, bodyArrives: arrives, nextReference: REFERENCE.get(`${pick.name}/${c.taskIntent}`) ?? null };
}

// The answer the build gives, in the key's shape; a routing field not placed stays undefined, a draft with no `missing` gives {}.
export function answerOf(c, build = {}) {
  if (shape(c) === 'evidence-draft') {
    if (!Array.isArray(build.missing)) return {};
    const missing = c.required.filter((k) => build.missing.includes(k));
    return { missing, complete: missing.length === 0 };
  }
  if (shape(c) === 'library') {
    const kind = libraryShape(c);
    if (kind === 'bundle') {
      const missingManifest = c.requiredManifest.filter((f) => build.missingManifest?.includes(f));
      const missingFiles = c.skill.references.filter((r) => build.missingFiles?.includes(r));
      return { valid: !missingManifest.length && !missingFiles.length, missingManifest, missingFiles };
    }
    if (kind === 'invocation') return { invocation: { ...build.invocation } };
    return { shelf: c.attempts.filter((a) => build.shelf?.includes(a.id)).map((a) => a.id), routes: { ...build.routes } };
  }
  if (shape(c) === 'routing') return Object.fromEntries(ROUTE_KEYS.map((k) => [k, build[k]]));
  return Array.isArray(build.missing) ? { missing: DRAFT_PARTS.filter((p) => build.missing.includes(p)) } : {};
}

// ok when the build equals solve(c). `fields`: routing, each of the three right or wrong (an unplaced one is wrong);
// draft, per part whether the player's call (added or left) is right, when a draft was sent.
export function check(c, build = {}) {
  const answer = solve(c);
  const got = answerOf(c, build);
  if (shape(c) === 'evidence-draft') {
    const left = c.required.filter((k) => {
      if (build.covered && !build.missing?.includes(k) && !build.covered.includes(k)) return true;
      return got.missing?.includes(k) !== answer.missing.includes(k);
    });
    const rows = Object.fromEntries(c.required.map((k) => [
      k,
      answer.missing.includes(k) ? Boolean(build.missing?.includes(k)) : (build.covered ? build.covered.includes(k) : Array.isArray(build.missing) && !build.missing.includes(k)),
    ]));
    return { ok: Array.isArray(got.missing) && !left.length && got.complete === answer.complete, answer, left, fields: { rows } };
  }
  if (shape(c) === 'library') {
    const kind = libraryShape(c);
    // `left`: the gaps, skills, attempts or queries the build has wrong (a gap flagged by mistake or missed counts)
    const left = kind === 'bundle'
      ? [...c.requiredManifest.filter((f) => got.missingManifest.includes(f) !== answer.missingManifest.includes(f)),
        ...c.skill.references.filter((r) => got.missingFiles.includes(r) !== answer.missingFiles.includes(r))]
      : kind === 'invocation' ? c.skills.filter(({ id }) => got.invocation[id] !== answer.invocation[id]).map(({ id }) => id)
        : [...c.attempts.filter((a) => got.shelf.includes(a.id) !== answer.shelf.includes(a.id)).map((a) => a.id),
          ...c.queries.filter(({ id }) => got.routes[id] !== answer.routes[id]).map(({ id }) => id)];
    return { ok: left.length === 0, answer, left };
  }
  if (shape(c) === 'routing') {
    const fields = Object.fromEntries(ROUTE_KEYS.map((k) => [k, got[k] === answer[k]]));
    return { ok: ROUTE_KEYS.every((k) => fields[k]), answer, fields };
  }
  const ok = JSON.stringify(got.missing) === JSON.stringify(answer.missing);
  const fields = got.missing && Object.fromEntries(DRAFT_PARTS.map((p) => [p, got.missing.includes(p) === answer.missing.includes(p)]));
  return { ok, answer, ...(fields && { fields }) };
}

// What the world does with the build as it stands (the probe), observable only, never the verdict.
// routing: {spine, bodyLoads} for the spine the errand was dragged to (null when nothing is placed or the name is no spine).
// draft: {errands: [{id, moved, of}]}, how far each test errand gets on the card as written plus the added strips.
export function consequence(c, build = {}) {
  if (shape(c) === 'library' || shape(c) === 'evidence-draft') return null; // the desk shows the bundle, the shelf and the routes as placed
  if (shape(c) === 'routing') {
    if (build.skill === undefined) return null;
    const spine = c.catalog.find((s) => s.name === build.skill);
    if (build.skill !== null && !spine) return null;
    return { spine: build.skill, bodyLoads: Boolean(spine && matches(spine, c.taskIntent)) };
  }
  const card = new Set([...c.present, ...(Array.isArray(build.missing) ? build.missing : [])]);
  return {
    errands: ERRANDS.map(({ id, needs }) => {
      const stall = needs.findIndex((p) => !card.has(p));
      return { id, moved: stall < 0 ? needs.length : stall, of: needs.length };
    }),
  };
}

// Harness tags for the build as sent. Routing: K32 on the spine and the way the body arrives, K31 on the reference thread (a placed field only).
// Draft: K33 follow when the draft is made right, violate when it is left or sent wrong. Nothing placed gives no tag.
export function actionTags(c, build = {}) {
  if (shape(c) === 'library' || shape(c) === 'evidence-draft') return c.rules.map((id) => `${id}:${check(c, build).ok ? 'follow' : 'violate'}`);
  const key = solve(c);
  const tags = [];
  if (shape(c) === 'draft') {
    if (Array.isArray(build.missing)) tags.push(check(c, build).ok ? 'K33:follow' : 'K33:violate');
    return tags;
  }
  const placed = ['skill', 'bodyArrives'].filter((k) => build[k] !== undefined);
  if (placed.length) tags.push(placed.every((k) => build[k] === key[k]) ? 'K32:follow' : 'K32:violate');
  if (build.nextReference !== undefined) tags.push(build.nextReference === key.nextReference ? 'K31:follow' : 'K31:violate');
  return tags;
}

// `rules` maps K id -> {statement, ranges: [[from, to]...]}.
export function ruling(c, answer, rules) {
  const ids = c.rules?.length ? c.rules : shape(c) === 'draft' ? ['K33'] : ['K31', 'K32'];
  const items = ids.map((id) => ({ id, ...rules[id] }));
  return {
    rules: ids,
    text: items.map((r) => r.statement).join(' '),
    lines: items.flatMap((r) => r.ranges),
    example: Boolean(c.synthetic || c.Note),
    items,
    misconception: items[0].misconception,
    ...((shape(c) === 'library' || shape(c) === 'evidence-draft') && { key: answer }),
  };
}

// The book's skill set (I-8): generators keep it and vary which skills are in the catalog, the intent and the typed command.
const BOOK = [
  { name: 'pptx', use: ['create_deck', 'edit_deck'], skip: ['pdf_report'] },
  { name: 'api-integration-tests', use: ['write_endpoint_tests'], skip: ['discuss_api_design'] },
  { name: 'price-compare', use: ['compare_delivered_prices'], skip: ['browse_styles'] },
  { name: 'my-writing-style', use: ['write_article'], skip: ['translate_text'] },
];
const INTENTS = BOOK.flatMap((s) => [...s.use, ...s.skip]);
const SKIPS = BOOK.flatMap((s) => s.skip);
const ASK = {
  skillRouting: 'Which Skill loads, how does its body arrive, and which reference does it read next?',
  skillDraft: 'What is this Skill draft missing before it is usable?',
};

// Same seed, same case; `tag` picks the shape ('skill-routing' by default, or 'skill-draft').
// Odd seed = counter-case: routing, a typed command that loads the body directly or a task no spine matches; draft, one that needs no extra clause.
// Even seed = a plain draw.
export function generate(seed, tag, variant, pool = [], previous) {
  const authored = authoredDraw(pool, previous, mulberry32(seed)); // an authored chapter plays its own cases
  if (authored) return authored;
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const odd = seed % 2 === 1 && variant !== 'retry'; // counter-case: an odd seed, never on a retry draw
  const r = mulberry32(seed);
  const t = tag ?? 'skill-routing';
  const base = { id: `skills-s${seed}${sfx ? `-${sfx}` : ''}`, tag: t, synthetic: true };
  if (t === 'skill-draft') {
    const present = odd ? [...DRAFT_PARTS] : DRAFT_PARTS.filter(() => r() < 0.7);
    return { ...base, rules: ['K33'], ask: ASK.skillDraft, present };
  }
  const catalog = BOOK.filter((_, i) => i === 0 || r() < 0.75).map((s) => ({ name: s.name, use: [...s.use], skip: [...s.skip] }));
  let taskIntent;
  let typed;
  if (odd && pickInt(r, 2) === 0) {
    const uses = catalog.flatMap((s) => s.use);
    [taskIntent, typed] = [uses[pickInt(r, uses.length)], true];
  } else if (odd) {
    [taskIntent, typed] = [SKIPS[pickInt(r, SKIPS.length)], false];
  } else {
    [taskIntent, typed] = [INTENTS[pickInt(r, INTENTS.length)], r() < 0.25];
  }
  return { ...base, rules: ['K31', 'K32'], ask: ASK.skillRouting, catalog, taskIntent, userTypedSlashCommand: typed };
}
