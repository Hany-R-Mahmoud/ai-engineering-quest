// The step machine over the chapter's steps, in book order. No DOM. The UI and window.__GA__ both drive it through act(actionId).
// Phases: title, read, question, bench, ruling, lab, soon. A bench family plugs in through ui/benches/index.js (interface written there).
// The machine owns lamps, probes, commits, the ruling, retry, the first-pass list, stars, `best`, the room's cold mark and the save.
import { families } from './engine/index.js';
import { plugins } from './ui/benches/index.js';
import * as saves from './save.js';
import { nextRequired, isOpen, roomOf, roomLit } from './seq/sequence.js';
import { answerLength, MIN_ANSWER_LENGTH } from './seq/answer.js';

export const LAMPS = 3;
// rooms.json lists every step of the room; the room ends on its last one.
export const lastStepOf = (room) => room.steps?.at(-1);
const enough = (text) => answerLength(text) >= MIN_ANSWER_LENGTH;
const SAMPLE = 'Keep the task and the key state in every round, then compare repeats against the full history.'; // what the `type` move writes
// The bench fields kept per step in `state.mem` while the session lives. The save also keeps the current bench's lamp and retry counters.
const BENCH = ['phase', 'family', 'caseIdx', 'nCases', 'caseStars', 'retries', 'stake', 'lamps', 'case', 'build', 'held', 'probe', 'probes', 'result', 'counter', 'sealed'];
const fastClone = (x) => {
  if (!x || typeof x !== 'object') return x;
  if (Array.isArray(x)) return x.map(fastClone);
  const o = {};
  for (const k of Object.keys(x)) o[k] = fastClone(x[k]);
  return o;
};
const cloneSnap = (obj) => {
  const { case: c, mem, epSteps, ...rest } = obj;
  const copy = fastClone(rest);
  copy.case = c;
  copy.epSteps = epSteps;
  if (mem) {
    copy.mem = {};
    for (const [k, v] of Object.entries(mem)) {
      const { case: mc, ...mr } = v;
      const mcopy = fastClone(mr);
      mcopy.case = mc;
      copy.mem[k] = mcopy;
    }
  }
  return copy;
};

// chapter: loadChapter() result; cases: {family: {cases}} for every family that has a plugin; labs: data/labs.json `labs`.
export function createGame({ chapter, cases, labs = [], store = saves, sandboxed = false }) {
  const { readSave, writeSave, isSaved, onSaveChange, scratch, isScratch } = store;
  const { union } = saves;
  const steps = chapter.steps;
  const questionOpening = steps.find((step) => step.type === 'question' && step.unit === 'thought-questions');
  const stepOf = (id) => steps.find((x) => x.step === id);
  // engine rulings read {statement, ranges: [[from, to], ...]}; Stage A rules.json has `ranges` (pairs) beside a flat `lines` pair; older data has only `lines`; K36 has neither
  const rangesOf = (r) => r.ranges ?? (!r.lines ? [] : Array.isArray(r.lines[0]) ? r.lines : [r.lines]);
  const rules = Object.fromEntries(Object.entries(chapter.rules).map(([k, r]) => [k, { ...r, ranges: rangesOf(r) }]));
  const listeners = new Set();
  const actors = new Set(); // told of each action that moved the game (id, phase it was taken in) before the UI redraws
  let quiet = false;
  let paused = false;
  let s;
  let opening = { due: () => false, done: () => {} };
  let cacheCase = null;
  const scoreCache = new Map();

  const emit = () => { if (!quiet) listeners.forEach((f) => f(s)); };
  const fresh = (seed) => ({
    phase: 'title', step: null, seed, solo: false, epSteps: null, epIdx: 0, finished: false, retries: 0, turn: 0, pressure: 0, seenRooms: [],
    view: 'points', page: 0, pages: 2, block: 0, // a leaflet opens on its key points; 'full' is the pager; `block` = the block to resume at
    family: null, review: false, caseIdx: 0, nCases: 0, case: null, build: null, held: null, probe: null, probes: 0,
    lamps: LAMPS, stake: 0, cold: null, caseStars: [], result: null, counter: false, sealed: false,
    done: [], best: {}, labs: [], saved: true, mem: {},
    get answers() { return readSave().answers; }, // read-only view of the saved answers for __abg.state()
    drafts: {}, revealed: false, full: false, intro: false, ret: null, // questions: typed text per question id, the book's answer open, its full text open, S075's opening pages, the question a related unit returns to
  });
  const syncPressure = () => {
    if (s.phase === 'title') { s.pressure = 0; return; }
    const turnFrac = Math.min(1, s.turn / 32);
    const epFrac = s.epSteps?.length
      ? (s.epIdx + (s.nCases ? s.caseIdx / s.nCases : 0)) / s.epSteps.length
      : (s.nCases ? s.caseIdx / s.nCases : 0);
    const lampFrac = (LAMPS - s.lamps) / LAMPS;
    s.pressure = Math.round(Math.min(1, Math.max(0.05, 0.05 + 0.70 * turnFrac + 0.20 * epFrac + 0.05 * lampFrac)) * 1000) / 1000;
  };

  const fam = () => families[s.family];
  const plug = () => plugins[s.family];
  const retryRank = (c) => (c.variant === 'misconception' || c.misconceptionBuild || c.temptingBuild ? 0
    : c.variant === 'replay' ? 2 : 1);
  const draw = (step, seed, variant, previous) => {
    const all = cases[step.family]?.cases ?? [];
    const sameTag = all.filter((c) => c.tag === step.tag);
    const others = sameTag.filter((c) => !step.firstPass?.includes(c.id)).sort((a, b) => retryRank(a) - retryRank(b));
    const idx = s.review ? (readSave().reviews[step.step] ?? 0) + s.retries : Math.max(0, s.retries - 1);
    if (idx < others.length) return fam().generate(seed, step.tag, variant, [others[idx]], previous);
    // Exhausted other authored cases: try a generated case first, else cycle the step's authored pool for families without a generator.
    try {
      const generated = fam().generate(seed, step.tag, variant, [], previous);
      if (generated) return generated;
    } catch {}
    const pool = sameTag.length ? sameTag : all.filter((c) => step.firstPass?.includes(c.id));
    return fam().generate(seed, step.tag, variant, pool.length ? [pool[(idx - others.length) % pool.length]] : [], previous);
  };
  // what a plugin sees: the case, the build, the held item (read and write) and the engine family
  const ctx = () => ({ case: s.case, build: s.build, get held() { return s.held; }, set held(v) { s.held = v; }, fam: fam() });
  const room = () => (s.step ? roomOf(steps, s.step) : null);
  const openable = (id) => s.done.includes(id) || isOpen(steps, s.done, id);

  function persist({ unit, review, seal, answer, step = s.step } = {}) {
    const bench = s.family && !s.review && (s.phase === 'bench' || s.phase === 'ruling');
    const wonCapsule = bench && s.phase === 'ruling' && s.result?.ok;
    const retryOnResume = bench && s.phase === 'ruling' && !s.result?.ok;
    s.saved = writeSave((cur) => ({
      ...cur,
      answers: answer ? { ...cur.answers, [answer[0]]: answer[1] } : cur.answers,
      done: union(cur.done, s.done),
      best: Object.fromEntries(Object.keys({ ...cur.best, ...s.best }).map((k) => [k, Math.max(cur.best[k] ?? 0, s.best[k] ?? 0)])),
      at: {
        step, block: s.block,
        ...(s.cold ? { cold: s.cold } : {}),
        ...(bench && s.caseStars.length ? { stars: s.caseStars } : {}),
        ...(bench ? { stake: s.stake } : {}),
        ...(bench && !wonCapsule ? { lamps: s.lamps, retries: s.retries + Number(retryOnResume), probes: retryOnResume ? 0 : s.probes } : {}),
      },
      reads: unit ? { ...cur.reads, [unit]: (cur.reads[unit] ?? 0) + 1 } : cur.reads,
      reviews: review ? { ...cur.reviews, [review]: (cur.reviews[review] ?? 0) + 1 } : cur.reviews,
      seals: seal ? { ...cur.seals, [seal]: (cur.seals[seal] ?? 0) + 1 } : cur.seals, // a beaten counter-case (I-15); local only
    }));
  }

  const caseSeed = (n) => (((Math.imul(s.seed, 2654435761) + n * 40503) >>> 0) % 2147483646) + 1;

  // `counter`: the replay seed is odd (a counter-case); only the bench's first replay case counts for a seal
  function startCase(c, counter = false) {
    s.counter = counter;
    s.sealed = false;
    s.case = c;
    s.build = plug().init(c);
    s.held = null;
    s.probe = null;
    s.probes = 0;
    s.result = null;
    s.phase = 'bench';
  }

  // Opens any step. A finished step reopens: reading from page 1, or a seeded replay of its bench.
  function open(id, { resume = 0, skipIntro = false, ret = null, progress = {} } = {}) {
    const st = stepOf(id);
    if (!st) return false;
    if (s.step && s.step !== id && !s.review && (s.phase === 'bench' || s.phase === 'ruling')) s.mem[s.step] = cloneSnap(Object.fromEntries(BENCH.map((k) => [k, s[k]])));
    if (s.cold && s.cold !== st.room) s.cold = null; // the mark goes out at the next room's door
    Object.assign(s, { step: id, finished: false, view: resume > 0 ? 'full' : 'points', page: 0, block: resume, result: null, case: null, build: null, held: null, probe: null, family: null, review: s.done.includes(id), endSeen: false, ret, intro: false, revealed: false, full: false });
    if (st.type === 'read') s.phase = 'read';
    else if (st.type === 'lab') s.phase = 'lab';
    else if (st.type === 'question') {
      // Q1's step opens on the `thought-questions` unit as paged reading (PLAN I-1); a reopened answer shows the book's answer at once
      s.revealed = enough(readSave().answers[st.question]);
      s.intro = st === questionOpening && !skipIntro;
      s.phase = s.intro ? 'read' : 'question';
    }
    else if (st.type === 'challenge' && plugins[st.family] && cases[st.family]) {
      const list = st.firstPass ?? [];
      const pool = cases[st.family].cases;
      if (!s.review && s.mem[id]) Object.assign(s, cloneSnap(s.mem[id])); // back on a step left mid-bench: same case, same lamps
      else if (s.review || (list.length && list.every((c) => pool.some((x) => x.id === c)))) {
        s.family = st.family;
        const stars = progress.stars ?? [];
        const won = s.review ? 0 : Math.min(stars.length, list.length); // capsules already won before a reload
        const stake = s.review ? 0 : progress.stake ?? Number(s.cold === st.room);
        const retries = s.review ? 0 : progress.retries ?? 0;
        Object.assign(s, { caseIdx: Math.min(won, list.length - 1), nCases: s.review ? 1 : list.length, caseStars: stars.slice(0, won), retries, stake });
        s.lamps = s.review ? LAMPS : Math.min(progress.lamps ?? LAMPS, LAMPS - stake);
        const seed = s.review ? caseSeed((readSave().reviews[id] ?? 0) + 1) : 0;
        const capsule = s.review ? draw(st, seed, 'review')
          : retries ? draw(st, caseSeed(1000 + retries), 'retry')
          : pool.find((c) => c.id === list[s.caseIdx]);
        startCase(capsule, seed % 2 === 1);
        if (!s.review) s.probes = progress.probes ?? 0;
      } else s.phase = 'soon'; // an empty or missing first-pass case: the step stops here instead of throwing
    } else s.phase = 'soon'; // no plugin for this family yet (and question steps): the run stops here
    persist();
    return true;
  }

  // The lab card that follows a step in book order (S011 after S010), or null.
  const labAfter = (id) => {
    const x = steps[steps.findIndex((y) => y.step === id) + 1];
    return x?.type === 'lab' ? x.step : null;
  };

  // Walks on: to `lab` when given, else to the next required step; none left ends the chapter.
  function goOn(lab) {
    const n = lab ?? nextRequired(steps, s.done);
    if (n) open(n);
    else Object.assign(s, { phase: 'soon', finished: true });
  }

  // Done on a step: counts, saves, then walks on to the next episode step, its lab card (first time only) or the next required step (a `?step=` run stays and reports won).
  function finish(st, { unit, review, seal } = {}) {
    const first = !s.done.includes(st.step);
    s.done = union(s.done, [st.step]);
    persist({ unit, review, seal });
    if (s.epSteps) {
      s.epIdx += 1;
      if (s.epIdx < s.epSteps.length) {
        const nxt = s.epSteps[s.epIdx];
        const nxtRoom = stepOf(nxt)?.room;
        if (nxtRoom && !s.seenRooms.includes(nxtRoom)) s.seenRooms.push(nxtRoom);
        open(nxt);
      } else {
        s.finished = true;
      }
    } else if (s.solo) s.finished = true;
    else goOn(first ? labAfter(st.step) : null);
    delete s.mem[st.step]; // after goOn: leaving the finished bench parks it first
  }

  // A lab is never required: Continue goes to the next lab in a row, else the next required step.
  function leaveLab() {
    if (s.solo) s.finished = true;
    else goOn(labAfter(s.step));
  }

  function resume() {
    const save = readSave();
    s.done = save.done;
    s.best = save.best;
    s.labs = save.labs;
    s.saved = isSaved();
    // a reload on Q1 after its opening pages were read goes straight to the question (block 0 and a read on file)
    if (save.at.step && stepOf(save.at.step)) {
      s.cold = save.at.cold ?? null;
      open(save.at.step, { resume: save.at.block, skipIntro: save.at.block === 0 && (save.reads[questionOpening?.unit] ?? 0) > 0, progress: save.at });
      // a reload on the last ruling: every capsule is won, so the bench is filed and play moves on
      if (s.family && !s.review && s.caseStars.length >= s.nCases) {
        s.best[s.family] = Math.max(s.best[s.family] ?? 0, Math.min(...s.caseStars));
        finish(stepOf(save.at.step));
      }
    }
  }

  // ---- thought questions (Spec 6a). Related-unit data comes from the UI (data/ch2/questions.json) through setQuestions.
  let related = {}; // question id -> [unit ids that are read steps]
  const draftOf = (q) => s.drafts[q] ?? readSave().answers[q] ?? '';

  // Save: the answer goes into `answers`, the step is done (the point is derived from `answers`, so a second save adds none), the book's answer opens.
  function saveAnswer(st) {
    const text = draftOf(st.question).trim();
    s.drafts[st.question] = text;
    s.done = union(s.done, [st.step]);
    s.revealed = true;
    persist({ answer: [st.question, text] });
  }

  // Continue after a question: a reopened one counts one review pass; then on to the next required step.
  function afterQuestion(st) {
    if (s.review) persist({ review: st.step });
    if (s.solo) s.finished = true;
    else goOn(s.review ? null : labAfter(st.step));
  }

  // A related unit reopens from page 1 (the reopen path); its Done returns to the question that sent the player.
  function openUnit(unit) {
    const rs = steps.find((x) => x.type === 'read' && x.unit === unit);
    if (rs) open(rs.step, { ret: s.step });
  }

  // Done with a return address: the read counts, then back to the question with its draft.
  function readBack(st) {
    const back = s.ret;
    s.done = union(s.done, [st.step]);
    persist({ unit: st.unit });
    open(back, { skipIntro: true });
  }

  const episodePlan = (seed) => {
    const n = Number(seed);
    if (!Number.isFinite(n) || n <= 1) return null;
    const ok = steps.filter((x) => x.type === 'challenge' && plugins[x.family] && cases[x.family] && x.firstPass?.length && x.firstPass.every((c) => cases[x.family].cases.some((y) => y.id === c)));
    if (!ok.length) return null;
    const i0 = Math.abs(Math.trunc(n)) % ok.length;
    const picks = [ok[i0].step, ok[(i0 + 7) % ok.length].step, ok[(i0 + 14) % ok.length].step];
    return [steps[0].step, ...new Set(picks)];
  };

  function reset(seed = 1, step = null, { scratch: forceScratch = false, episode = false } = {}) {
    paused = false;
    s = fresh(Number.isInteger(seed) && seed > 0 ? seed : 1);
    const solo = Boolean(step && stepOf(step));
    const plan = !solo && episode ? episodePlan(s.seed) : null;
    scratch(sandboxed || solo || forceScratch || Boolean(plan)); // a `?step=` or fast harness run starts on a blank save kept in memory, never localStorage
    if (solo) {
      s.solo = true;
      open(step);
    } else if (plan) {
      s.epSteps = plan;
      s.epIdx = 0;
      open(plan[0]);
    }
    syncPressure();
    emit();
    return s;
  }

  function send() {
    const st = stepOf(s.step);
    const p = plug();
    const eb = p.engineBuild(ctx());
    const r = fam().check(s.case, eb);
    const consequence = fam().consequence(s.case, eb);
    const ruling = fam().ruling(s.case, p.rulingAnswer ? p.rulingAnswer(r) : r.answer, rules);
    let stars = 0;
    if (r.ok) {
      stars = Math.max(1, s.lamps);
      if (!s.review) s.caseStars.push(stars); // a reload mid-bench or on the last ruling keeps the won capsules
      else if (s.counter && s.retries === 0) s.sealed = true; // beaten on the first send; saved with the replay count at Continue
    } else {
      s.lamps = Math.max(0, s.lamps - 1);
      if (!s.review) s.cold = st.room; // lights the room's cold mark for later benches, not for the next case of this bench
    }
    s.result = { ok: r.ok, left: r.left ?? [], consequence, ruling, stars };
    s.held = null;
    s.probe = null;
    s.phase = 'ruling';
    if (!s.review) persist();
  }

  function next() {
    const st = stepOf(s.step);
    if (!s.result.ok) {
      s.retries += 1;
      startCase(draw(st, caseSeed(1000 + s.retries), 'retry', s.case)); // same slot, new seed, one lamp lighter
      if (!s.review) persist();
    } else if (s.caseIdx + 1 < s.nCases) {
      s.caseIdx += 1;
      s.lamps = LAMPS - s.stake; // each case of a bench opens with fresh lamps
      startCase(cases[s.family].cases.find((c) => c.id === st.firstPass[s.caseIdx]));
      if (!s.review) persist();
    } else if (s.review) finish(st, { review: st.step, seal: s.sealed ? s.family : null }); // a replay: no new points, one more in `reviews`
    else {
      const stars = Math.min(...s.caseStars); // the step's stars = the lowest of its cases
      s.best[s.family] = Math.max(s.best[s.family] ?? 0, stars);
      finish(st);
    }
  }

  function probe() {
    const eb = plug().engineBuild(ctx());
    const refused = fam().refusal?.(s.case, eb); // a refused probe burns no lamp
    if (refused) s.probe = { refused };
    else {
      s.lamps -= 1;
      s.probes += 1;
      s.probe = { consequence: fam().consequence(s.case, eb) };
      if (!s.review) persist();
    }
  }

  function mark(st) {
    const lab = st.step;
    writeSave((cur) => ({ ...cur, labs: cur.labs.includes(lab) ? cur.labs.filter((x) => x !== lab) : union(cur.labs, [lab]) }));
    s.labs = readSave().labs;
    s.saved = isSaved();
  }

  function markEnd(force = false) { if (s.phase === 'read' && (force || (s.view === 'full' && s.page >= s.pages - 1))) s.endSeen = true; }

  function act(id) {
    if (paused) return false;
    const key = String(id?.id ?? id);
    if (!legal().some((x) => x.id === key)) return false;
    const [kind, a] = key.split(':');
    const st = stepOf(s.step);
    const was = s.phase;
    if (kind === 'idle') return true;
    s.turn = (s.turn ?? 0) + 1;
    if (kind === 'start') open(nextRequired(steps, s.done) ?? steps[0].step);
    else if (kind === 'open') { if (stepOf(a)) open(a); else openUnit(a); }
    else if (kind === 'full') Object.assign(s, { view: 'full', page: 0 });
    else if (kind === 'points') s.view = 'points';
    else if (kind === 'next') s.page += 1;
    else if (kind === 'back') s.page -= 1;
    else if (kind === 'done') {
      if (s.intro) { Object.assign(s, { intro: false, phase: 'question', block: 0 }); persist({ unit: st.unit }); } // the opening pages are read: on to Q1
      else if (s.ret) readBack(st);
      else finish(st, { unit: st.unit });
    } else if (kind === 'type') s.drafts[st.question] = SAMPLE;
    else if (kind === 'save') saveAnswer(st);
    else if (kind === 'mark') mark(st);
    else if (kind === 'probe') probe();
    else if (kind === 'send') send();
    else if (kind === 'continue') { if (opening.due(s)) opening.done(); else if (s.phase === 'lab') leaveLab(); else if (s.phase === 'question') afterQuestion(st); else next(); }
    else { const moved = plug().act(ctx(), key); if (moved && moved !== 'same') s.probe = null; } // only a changed arrangement wipes the probe slip
    markEnd();
    syncPressure();
    actors.forEach((f) => f(key, was, st?.step));
    emit();
    return true;
  }

  function legal() {
    const idle = { id: 'idle', label: 'Wait', idle: true };
    if (s.phase === 'title') return [{ id: 'start' }, idle];
    if (s.finished && s.solo) return [idle]; // a `?step=` run ends here; at the chapter's end the steps stay open
    if (opening.due(s)) return [{ id: 'continue' }, idle]; // a room opening covers the room until Continue
    const r = room();
    const opens = s.solo || s.epSteps ? [] : steps.filter((x) => x.room === r && x.step !== s.step && openable(x.step)).map((x) => ({ id: `open:${x.step}` }));
    if (s.phase === 'read') {
      // key points: Done counts the leaflet as read only once the full text's last page was reached (or on a replay); a unit without points opens on its pager and sets endSeen there
      if (s.view === 'points') return [{ id: 'full' }, ...(s.endSeen || s.review || s.epSteps ||s.done.includes(s.step) ? [{ id: 'done' }] : []), ...opens, idle];
      return [...(s.page > 0 ? [{ id: 'back' }] : []), { id: 'points' }, ...(s.page < s.pages - 1 ? [{ id: 'next' }] : [{ id: 'done' }]), ...opens, idle];
    }
    if (s.phase === 'question') {
      const q = stepOf(s.step).question;
      return [{ id: 'type' }, ...(enough(draftOf(q)) ? [{ id: 'save' }] : []), ...(s.revealed ? [{ id: 'continue' }] : []), ...(related[q] ?? []).map((u) => ({ id: `open:${u}` })), ...opens, idle];
    }
    if (s.phase === 'ruling') return [{ id: 'continue' }, idle];
    if (s.phase !== 'bench') return [...(s.phase === 'lab' ? [{ id: 'continue' }, { id: 'mark' }] : []), ...opens, idle];
    const maxP = typeof plug().maxProbes === 'function' ? plug().maxProbes(ctx()) : plug().maxProbes; // a number, or per case (skills draft: 3)
    const canProbe = maxP > s.probes && s.lamps > 1; // a probe never burns the last lamp
    return [...plug().legal(ctx()), ...(canProbe ? [{ id: 'probe' }] : []), { id: 'send' }, ...opens, idle];
  }

  const tags = (id) => (s.phase === 'bench' ? plug().tags(ctx(), String(id?.id ?? id)) : []);

  reset(1, null, { scratch: sandboxed });
  if (!sandboxed) resume();
  // another tab changed the save: take its progress in (our own writes re-read first, so nothing is lost). reviews and seals are read from the save when drawn.
  const absorb = (save = readSave()) => {
    if (isScratch()) return;
    s.done = union(s.done, save.done);
    for (const [k, v] of Object.entries(save.best)) s.best[k] = Math.max(s.best[k] ?? 0, v);
    s.labs = save.labs;
    emit();
  };
  const stopSave = onSaveChange(absorb);
  // the builder hooks work on a copy of the save in memory
  const sandbox = () => { if (!isScratch()) scratch(true, readSave()); };
  return {
    get state() { return s; },
    get paused() { return paused; },
    setPaused: (on) => { paused = Boolean(on) && s.phase !== 'title' && !s.finished; emit(); },
    markRoomOpened: (roomId) => { if (roomId && !s.seenRooms.includes(roomId)) s.seenRooms.push(roomId); },
    chapter, labs, rules, readSave, isScratch, absorb,
    destroy: () => { stopSave(); listeners.clear(); actors.clear(); },
    reset, act, legal, tags, subscribe: (f) => (listeners.add(f), () => listeners.delete(f)), onAct: (f) => (actors.add(f), () => actors.delete(f)),
    isOpen: openable,
    startChapter: () => {
      if (s.phase === 'title' && nextRequired(steps, s.done)) return act('start');
      if (!nextRequired(steps, s.done) && s.phase !== 'lab') {
        Object.assign(s, { step: s.step ?? steps.at(-1).step, phase: 'soon', finished: true });
        emit();
      }
    },
    setOpening: (o) => { opening = o; }, // the UI says when a room opening is up (ui/room-open.js) and how to dismiss it
    // a harness episode (window.__GA__.reset without ?step= for seed > 1) walks S001 then three benches
    episodeStep: (seed) => episodePlan(seed)?.[1] ?? null,
    progressValue: () => {
      if (s.phase === 'title') return 0;
      if (s.finished || (!s.epSteps && s.done.includes(s.step) && !s.review)) return 1;
      const permSim = (g, a) => {
        if (!g.length || g.length !== a.length) return 0;
        const pos = new Map(a.map((x, i) => [x, i]));
        if (!g.every((x) => pos.has(x))) return 0;
        const r = g.map((x) => pos.get(x));
        let inv = 0;
        for (let i = 0; i < r.length; i += 1) for (let j = i + 1; j < r.length; j += 1) if (r[i] > r[j]) inv += 1;
        const maxInv = Math.max(1, (a.length * (a.length - 1)) / 2);
        const exact = r.filter((x, i) => x === i).length / a.length;
        return 0.7 * (1 - inv / maxInv) + 0.3 * exact;
      };
      const approx = (g, a, alt) => {
        if (a == null) return g == null ? 1 : 0;
        if (Array.isArray(a)) {
          if (!Array.isArray(g)) return 0;
          if (!a.length) return g.length === 0 ? 1 : Math.max(0, 1 - g.length * 0.25);
          if (g.length === a.length && a.every((x) => typeof x !== 'object') && new Set(a).size === a.length && a.every((x) => g.includes(x))) return permSim(g, a);
          const pool = [...g];
          let hits = 0;
          for (const x of a) {
            const idx = pool.findIndex((y) => JSON.stringify(y) === JSON.stringify(x));
            if (idx >= 0) { hits += 1; pool.splice(idx, 1); }
          }
          return (2 * hits) / (g.length + a.length);
        }
        if (typeof a === 'object') {
          const ks = Object.keys(a);
          if (!ks.length) return 1;
          return ks.reduce((acc, k) => acc + approx(g?.[k] ?? alt?.[k], a[k], alt?.[k]), 0) / ks.length;
        }
        if (typeof a === 'number') {
          const v = typeof g === 'number' ? g : typeof alt === 'number' ? alt : null;
          if (v === a) return 1;
          if (v === null || !Number.isFinite(v)) return 0;
          const d = Math.abs(v - a);
          const lin = Math.max(0, 1 - d / Math.max(1, Math.abs(a), Math.abs(v)));
          const rt = 1 / (1 + Math.sqrt(d));
          return (0.3 * lin + 0.7 * rt) * 0.9;
        }
        const v = g !== undefined ? g : alt;
        return v === a ? 1 : 0;
      };
      let stepFrac = 0.2;
      if (s.phase === 'read') stepFrac = s.view === 'full' ? 0.3 + 0.5 * ((s.page + 1) / Math.max(1, s.pages)) : 0.15;
      else if (s.phase === 'question') stepFrac = s.revealed ? 0.85 : enough(draftOf(stepOf(s.step)?.question)) ? 0.5 : 0.15;
      else if (s.phase === 'lab') stepFrac = 0.5;
      else if (s.phase === 'ruling') {
        const caseScore = s.result?.ok ? 0.96 : 0.005;
        stepFrac = (s.caseIdx + caseScore) / Math.max(1, s.nCases);
      } else if (s.phase === 'bench' && fam() && plug() && s.case) {
        if (cacheCase !== s.case) { cacheCase = s.case; scoreCache.clear(); }
        let caseScore = 0.04 + (s.held ? 0.02 : 0);
        try {
          const eb = plug().engineBuild(ctx());
          const ck = `${s.probes}|${Boolean(s.held)}|${JSON.stringify(eb)}`;
          if (scoreCache.has(ck)) {
            caseScore = scoreCache.get(ck);
          } else {
            const r = fam().check(s.case, eb);
            caseScore = r.ok ? 0.92 : Math.min(0.88, 0.04 + 0.83 * approx(eb, r.answer, r.got) + (s.held ? 0.02 : 0));
            if (scoreCache.size < 2000) scoreCache.set(ck, caseScore);
          }
        } catch {}
        stepFrac = (s.caseIdx + caseScore) / Math.max(1, s.nCases);
      }
      if (s.epSteps?.length) return Math.min(0.99, (s.epIdx + stepFrac) / s.epSteps.length);
      if (s.solo) return Math.min(0.99, stepFrac);
      const idx = Math.max(0, steps.findIndex((x) => x.step === s.step));
      return Math.min(0.99, (idx + stepFrac) / steps.length);
    },
    roomLit: (r) => roomLit(steps, s.done, r),
    // the engine build of the capsule as sent (messages ribbons need it)
    sent: () => plug().engineBuild(ctx()),
    setPages: (k, at = s.page) => { s.pages = Math.max(1, k); s.page = Math.min(at, s.pages - 1); markEnd(); },
    markEnd,
    // reading.js calls this on every page turn with the first block on the page; saved as `at.block`
    atBlock: (i) => { s.block = i; persist(); },
    // questions: the typed text per question id (no redraw, the textarea keeps focus); the UI hands over data/ch2/questions.json
    setDraft: (text) => { const q = stepOf(s.step)?.question; if (q) s.drafts[q] = text; },
    draftOf: (q) => draftOf(q),
    setQuestions: (list) => { related = Object.fromEntries(list.map((x) => [x.id, x.related.map((r) => r.id).filter((u) => steps.some((y) => y.type === 'read' && y.unit === u))])); },
    snapshot: () => cloneSnap(s),
    restore: (snap) => { paused = false; s = cloneSnap(snap); emit(); },
    withoutNotifications: (run) => { const was = quiet; quiet = true; try { return run(); } finally { quiet = was; } },
    // the chapter index opens any done or open step (a finished one starts review mode)
    openStep: (id) => { if (!openable(id)) return false; s.solo = false; const ok = open(id); emit(); return ok; },
    // builder hooks (?hook=1)
    jump: (id) => { sandbox(); s.solo = false; const ok = open(id); emit(); return ok; },
    finishAll: () => {
      sandbox();
      s.done = steps.map((x) => x.step);
      for (const x of steps) if (x.family) s.best[x.family] = 3;
      // a played chapter has an answer saved per question step (saveAnswer); the points count answers, not done steps
      writeSave((cur) => ({ ...cur, answers: { ...Object.fromEntries(steps.filter((x) => x.type === 'question').map((x) => [x.question, SAMPLE])), ...cur.answers } }));
      Object.assign(s, { step: steps.at(-1).step, block: 0, phase: 'soon', finished: true, case: null });
      persist();
      emit();
    },
  };
}
