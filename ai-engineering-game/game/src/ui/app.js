// Screens: title, the room (hatch, desk, order rail), the leaflet sheet, the ruling slip, the lab card and the "soon" card.
import { h, html } from './dom.js';
import { mascot, pressed } from './mascot.js';
import { t } from '../i18n.js';
import { LAMPS, lastStepOf } from '../game.js';
import { plugins, drags } from './benches/index.js';
import { initDrag, markDrag } from './drag.js';
import { readingSheet } from './reading.js';
import { restoreReaderFocus } from './reader-focus.js';
import { nextRequired, chapterComplete } from '../seq/sequence.js';
import { fetchJson } from '../seq/chapter.js';
import { indexView, starRun, familyName, pointsOf, maxPoints, sealsOfRoom } from './index-view.js';
import { openingFor, roomOpening } from './room-open.js';
import { questionSheet } from './question.js';
import { glossaryButton } from './glossary.js';
import { labCard } from './lab-card.js';
import { creditsView } from './credits.js';
import { chapterEnd } from './chapter-end.js';
import { authoredRules } from '../engine/authored.js';

// Owner art, shown as delivered (decorative: the title and the Clerk's lines say what is on screen).
// The book's footnotes, parsed once; a missing file leaves the notes out.
export const loadNotes = (base) => fetchJson(`${base}book/footnotes.json`);
const LETTER = { read: 'r', challenge: 'b', lab: 'l', question: 'q' };

export function mount(root, game, { notes = {}, questions = [], onHall, lastChapter = false, openingArt = null } = {}) {
  const { chapter, readSave } = game;
  game.setQuestions(questions); // the thought questions (Spec 6a); the machine takes their related units from it
  const controller = new AbortController();
  const { signal } = controller;
  const steps = chapter.steps;
  const units = new Map(); // rendered units, loaded when a leaflet opens
  let sheetOpen = true;
  let reader = null;
  let lastKey = null;
  let jumpLine = null; // the book line of the bullet just tapped; the pager opens on the page holding it
  let jumpTo = null;
  let jumpText = null; // its text: the pager opens on the page that holds this sentence and marks it
  let railAt = { room: null, step: null, page: 0 };
  let bookOpen = false; // ruling: book lines shown instead of the key points
  let openRules = new Set(); // ruling: further rules whose bullets are open
  let indexOpen = false; // the chapter index sheet
  let indexUi = null;
  let openUi = null; // a room opening, when one is due
  let prevStep = game.state.step;
  let completedRoom = null;
  let nextRoom = null; // the room after the one just finished, for the room-end card
  let save = readSave(); // read once per render: best, seals, reviews, answers
  const chapterId = /^data\/([^/]+)\/?$/.exec(chapter.base)?.[1];

  // Report Clerk reactions to the harness. The visible portrait changes pose only on a ruling.
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let actorRev = 0;
  let actorAction = null;
  let actorPose = 'work';
  let poseHoldUntil = -1e6;
  // Every press: the Clerk blinks and gives a small squash; a ruling holds a happy or surprised face (mascot.js).
  const nod = () => pressed(root, game.state.phase === 'ruling' ? game.state.result : null);
  const stopAct = game.onAct((id, was, fromStep) => {
    const now = performance.now();
    nod();
    actorRev += 1;
    actorAction = id;
    if (game.state.phase === 'ruling' && game.state.result) actorPose = game.state.result.ok ? 'celebrate' : 'fail';
    else if (was === 'bench') actorPose = actorPose === 'work' && now < poseHoldUntil ? 'react' : 'work';
    else actorPose = actorPose === 'react' && now < poseHoldUntil ? 'work' : 'react';
    poseHoldUntil = now + 240;
    const next = game.state;
    prevStep = next.step;
    const leftStep = (id === 'continue' && (was === 'lab' || was === 'ruling')) || (id === 'done' && was === 'read');
    if (leftStep && onHall && !next.solo && !next.epSteps && fromStep && fromStep !== next.step) {
      const fromRoom = chapter.rooms.find((r) => lastStepOf(r) === fromStep);
      const toRoom = chapter.rooms.find((r) => r.steps?.[0] === next.step);
      if (fromRoom && toRoom && fromRoom !== toRoom && fromRoom !== chapter.rooms.at(-1)
          && Boolean(fromRoom.title)
          && !next.done.includes(next.step) && !(next.seenRooms ?? []).includes(toRoom.id)
          && game.roomLit(fromRoom.id)) {
        completedRoom = fromRoom;
        nextRoom = toRoom;
      }
    }
  });
  window.__GA_LIFE__ = () => {
    const world = root.querySelector('[data-ga-world]');
    const img = root.querySelector('.cwin .clerk');
    if (!world || !img || !img.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true })) return { actors: [] };
    const wr = world.getBoundingClientRect();
    const cr = img.getBoundingClientRect();
    if (!wr.width || !cr.height) return { actors: [] };
    const now = performance.now();
    return {
      actors: [{
        id: 'clerk',
        role: 'npc',
        x: (cr.left + cr.width * 0.5) - wr.left,
        y: (cr.top - wr.top) + cr.height * 0.08,
        height: cr.height * 0.9,
        state: now < poseHoldUntil ? actorPose : 'idle',
        revision: actorRev,
        action: actorAction,
      }],
    };
  };

  // Leaflet texts load once and ahead of the player (this step and the next two), so a leaflet never opens blank and a late render never swallows a tap.
  const loading = new Map();
  const load = (id) => { if (!loading.has(id)) loading.set(id, chapter.unit(id).then((u) => { units.set(id, u); return u; })); return loading.get(id); };
  const warm = () => {
    const i = Math.max(0, steps.findIndex((x) => x.step === game.state.step));
    for (const x of steps.slice(i, i + 3)) if (x.type === 'read') load(x.unit).catch(() => loading.delete(x.unit));
  };
  // Key-point and ruling sheets scroll inside themselves: a non-overlapping strip below the page says there is more below until the end is reached.
  function scrollCue(page) {
    const sheet = page.closest('.sheet');
    if (!sheet || sheet.querySelector(':scope > .morecue')) return;
    const cue = h('div.morecue', { 'aria-hidden': 'true' }, h('span', null, t('ruling.more')));
    page.after(cue);
    const sync = () => { cue.hidden = page.scrollHeight <= page.clientHeight + 4 || page.scrollTop + page.clientHeight >= page.scrollHeight - 4; };
    page.addEventListener('scroll', sync, { passive: true });
    sheet.addEventListener('click', () => requestAnimationFrame(sync));
    document.fonts?.ready?.then(() => requestAnimationFrame(sync));
    requestAnimationFrame(sync);
  }

  function layoutRail() {
    const nav = root.querySelector('.rail');
    const step = game.state.step;
    const room = steps.find((x) => x.step === step)?.room;
    if (!nav?.isConnected || !nav.clientWidth) return;
    const prev = nav.querySelector('.rail-nav.prev');
    const next = nav.querySelector('.rail-nav.next');
    const idx = nav.querySelector('.tag.idx');
    const tags = [...nav.querySelectorAll('.tag:not(.idx)')];
    nav.classList.remove('paged');
    for (const el of tags) el.hidden = false;
    if (prev) prev.hidden = true;
    if (next) next.hidden = true;
    const cs = getComputedStyle(nav);
    const gap = parseFloat(cs.columnGap || cs.gap) || 0;
    const inner = nav.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const idxW = idx && getComputedStyle(idx).display !== 'none' ? idx.offsetWidth + gap : 0;
    const totalW = tags.reduce((a, b) => a + b.offsetWidth, 0) + gap * Math.max(0, tags.length - 1);
    if (totalW + idxW <= inner + 1 || !prev || !next || !tags.length) return;
    nav.classList.add('paged');
    prev.hidden = next.hidden = false;
    const avail = Math.max(0, inner - idxW - prev.offsetWidth - next.offsetWidth - 2 * gap);
    const slot = (tags[0]?.offsetWidth || 64) + gap;
    const per = Math.max(1, Math.floor((avail + gap) / slot));
    const total = Math.ceil(tags.length / per);
    const hereIdx = Math.max(0, tags.findIndex((el) => el.classList.contains('here')));
    if (railAt.room !== room || railAt.step !== step || railAt.per !== per) railAt = { room, step, per, page: Math.floor(hereIdx / per) };
    const apply = (p) => {
      railAt.page = Math.min(Math.max(0, p), total - 1);
      const from = railAt.page * per;
      const to = from + per;
      tags.forEach((el, i) => { el.hidden = i < from || i >= to; });
      prev.disabled = railAt.page <= 0;
      next.disabled = railAt.page >= total - 1;
    };
    prev.onclick = () => apply(railAt.page - 1);
    next.onclick = () => apply(railAt.page + 1);
    apply(railAt.page);
  }
  window.addEventListener('resize', layoutRail, { signal });

  const showIndex = (on) => { indexOpen = on; render(); };
  let creditsOpen = false; // the Credits page, opened from the title, the index or the chapter-complete scene; Back returns there
  const showCredits = (on) => { creditsOpen = on; render(); if (!on) root.querySelector('[data-credits]')?.focus({ preventScroll: true }); };

  function render() {
    if (signal.aborted || root.querySelector('.glossary[open]')) return;
    const s = game.state;
    const key = `${s.phase}:${s.step}`;
    const benchScroll = key === lastKey ? root.querySelector('.deskwork')?.scrollTop : 0;
    if (s.step !== prevStep) {
      prevStep = s.step;
      completedRoom = null;
    }
    if (key !== lastKey) {
      sheetOpen = true;
      bookOpen = false;
      openRules = new Set();
      indexOpen = false;
    }
    lastKey = key;
    reader?.dispose();
    reader = null;
    indexUi = null;
    openUi = null;
    save = readSave();
    if (completedRoom) {
      const title = t('roomEnd.complete', { room: completedRoom.title ?? t(completedRoom.nameKey) });
      const heading = h('h2', { tabindex: -1 }, title);
      const roomStars = [...new Set(steps.filter((x) => x.room === completedRoom.id && x.family).map((x) => x.family))].reduce((n, f) => n + (save.best[f] ?? 0), 0);
      root.replaceChildren(h('main.screen', null,
        h('header.bar.chapter-navigation', null, hallButton()),
        h('article.sheet.compact.opening.roomend', { 'aria-label': title },
          h('div.opentext', null, heading,
            h('p.reStars', null, t('roomEnd.stars', { n: roomStars })),
            nextRoom ? h('p.reNext', null, t('roomEnd.next', { room: nextRoom.title ?? t(nextRoom.nameKey) })) : null,
            h('div.cardrow', null,
              h('button.pill.fwd', { type: 'button', onclick: () => { completedRoom = null; render(); } }, t('roomOpen.continue')))))));
      heading.focus();
      return;
    }
    // Credits and the chapter-complete scene (all required steps done; the index opens over the room) are whole pages
    if (creditsOpen || (s.phase === 'soon' && chapterComplete(steps, s.done) && !indexOpen)) {
      const page = creditsOpen ? creditsView({ onClose: () => showCredits(false) }) : chapterEnd(game, { chapterId, openingArt, lastChapter, onIndex: () => showIndex(true), onCredits: () => showCredits(true), onHall });
      if (creditsOpen && onHall) page.el.querySelector('header')?.append(hallButton());
      root.replaceChildren(page.el);
      page.focus();
      return;
    }
    warm();
    root.replaceChildren(s.phase === 'title' ? titleView() : roomView(s));
    if (benchScroll) root.querySelector('.deskwork')?.scrollTo(0, benchScroll);
    reader?.layout();
    if (s.family) plugins[s.family].after?.(root, game);
    if (s.family && s.phase === 'bench') markDrag(root, drags[s.family]);
    const cuePage = root.querySelector('.sheet.ruling .page, .sheet.kp .page');
    if (cuePage) scrollCue(cuePage);
    // the rail opens on the page holding the current step, with whole chips only
    layoutRail();
    if (indexUi) { indexUi.reveal(); indexUi.focus(); return; }
    if (openUi) { openUi.focus(); return; }
    const stepHead = root.querySelector('.stepcard h2'); // lab and soon cards have no sheet: focus lands on their heading, not the page body
    if (stepHead) stepHead.tabIndex = -1;
    (root.querySelector('.sheet .pt') ?? root.querySelector('.sheet [data-focus]') ?? root.querySelector('.sheet .tab.next') ?? stepHead)?.focus({ preventScroll: true });
  }

  function titleView() {
    const file = 'art/title-desktop.webp';
    return h('main.screen.title', { 'data-ga-world': '', 'data-room': 'title', 'data-room-art': file },
      onHall ? h('header.bar.chapter-navigation', null, hallButton()) : null,
      h('div.titlewrap', null,
        h('figure.keyframe', { 'aria-hidden': 'true' }, h('picture', null,
          h('source', { media: '(max-width: 700px)', srcset: 'art/title-phone.webp' }),
          h('img.keyimg', { src: file, alt: '' }))),
        h('section.plate', null,
          h('span.area', null, t('title.area')), h('span.eyebrow', { 'data-ga-copy': 'subtitle' }, t('subtitle')), h('h1', { 'data-ga-copy': 'title' }, t('title')), h('span.src', null, t('title.source')),
          h('div.lampline', { 'aria-hidden': 'true' }, ...[0, 1, 2].map(() => h('div.lamp'))),
          h('p.how', { 'data-ga-goal': '' }, t('title.how')),
          h('button.go', { type: 'button', 'data-primary': '', 'data-ga-action': 'start', 'data-ga-prompt': 'start', 'data-ga-ui': 'start' }, t('title.go')))),
      h('button.pill.credbtn', { type: 'button', 'data-credits': '', onclick: () => showCredits(true) }, t('credits.title')));
  }

  function customerSlip(s) {
    const c = s.case;
    // a bench states its task as an action; a family with no line of its own keeps the first sentence of the capsule's question
    const taskKey = `bench.task.${s.family}`;
    const hasTask = t(taskKey) !== taskKey;
    const own = c ? plugins[s.family]?.ask?.(c) : null; // a mode of the family (links) states its own task
    const rawAsk = c ? (own ?? c.ask) : '';
    const ask = c ? (authoredRules(c) && c.ask ? rawAsk : hasTask && own == null ? t(taskKey) : rawAsk.split(/(?<=[.?!]) /)[0]) : '';
    return h('div.slipnote', null,
      h('small', null, h('span.cs', null, t('bench.customer'), s.nCases > 1 ? ' · ' : ''), s.nCases > 1
        ? h('span.capnum', null, h('span.sr', null, t('bench.capsule', { n: s.caseIdx + 1, total: s.nCases })),
          h('span.cdots', { 'aria-hidden': 'true' }, ...Array.from({ length: s.nCases }, (_, i) => h(`i${i === s.caseIdx ? '.on' : ''}`))),
          h('span', { 'aria-hidden': 'true' }, `${s.caseIdx + 1} / ${s.nCases}`)) : ''),
      ask, c.synthetic || c.Note ? h('span.eg', null, t('example.data')) : null);
  }

  function band(s) {
    const bench = s.phase === 'bench' || s.phase === 'ruling';
    const here = chapter.rooms.findIndex((r) => r.steps && steps.find((x) => x.step === s.step)?.room === r.id);
    // The Clerk changes pose when answering a ruling (art.css).
    const mood = s.phase === 'ruling' ? (s.result.ok ? '.mood-win' : '.mood-wrong') : '';
    const lab = s.phase === 'lab' ? game.labs.find((l) => l.id === steps.find((x) => x.step === s.step)?.lab) : null;
    const note = bench ? progress(s) : null;
    // one compact status band: the Clerk, the customer slip (or a lab's note), the lamps and the hall map
    return h(`section.band${bench ? '.work' : ''}${s.phase === 'lab' ? '.lab' : ''}`, { 'aria-label': t('title.name') },
      h(`div.cwin${mood}`, null, mascot(root)),
      h('div.bmid', null,
        bench ? customerSlip(s) : null,
        s.phase === 'lab' ? h('div.slipnote.say', null, t(lab?.url ? 'lab.note' : 'lab.nocode')) : null,
        note || (bench && s.stake) ? h('div.bnotes', null, note ? h('p.pnote', null, note) : null,
          bench && s.stake ? h('span.bcold', null, t('bench.cold')) : null) : null), // the stake this bench opened with, not the mark a wrong commit just lit
      h('div.bside', null,
        bench ? h('div.blamps', { role: 'img', 'aria-label': `${t('bench.lamps')} ${s.lamps} / ${LAMPS}` }, ...Array.from({ length: LAMPS }, (_, i) => h(`div.lamp${i < s.lamps ? '' : '.dark'}`))) : null,
        bench ? h('span.lampnote', null, t('bench.lampsHelp')) : null,
        h('div.bmap', { 'aria-hidden': 'true' }, h('span', null, t('bench.hall')), ...chapter.rooms.map((r, i) => h(`div.lamp${game.roomLit(r.id) ? '' : '.dark'}${i === here ? '.here' : ''}${sealsOfRoom(steps, save, r.id) ? '.sealed' : ''}`)))));
  }

  // A bench of several capsules: the stars earned so far, and when the challenge point is given (all capsules checked), not per capsule.
  const progress = (s) => (s.nCases > 1 && !s.review
    ? `${t('bench.starsSoFar', { list: s.caseStars.length ? s.caseStars.join(', ') : t('bench.starsNone') })}. ${t('bench.pointNote', { total: s.nCases })}`
    : null);

  // Top bar: title, room name, the family tag on a bench (stars from `best`, brass seal count), the review mark, points, the index.
  // on a phone a bar button shows its glyph only; the word stays in the DOM (visually hidden) and in aria-label
  const barBtn = (cls, glyph, word, props) => h(`button.pill.${cls}`, { type: 'button', 'aria-label': word, ...props }, h('span.ico', { 'aria-hidden': 'true' }, glyph), h('span.blbl', null, word));
  const hallButton = (onClick = onHall) => barBtn('hallbtn', '\u2302', t('hall.back'), { onclick: onClick });
  function bar(s, st, roomName) {
    const fam = st.family;
    const seals = fam ? save.seals[fam] ?? 0 : 0;
    const full = chapterComplete(steps, s.done);
    const chNo = /ch(\d+)/.exec(chapter.base ?? '')?.[1];
    // the machine files a bench (points, best) when its last ruling is closed; the header shows that state already while the ruling is open
    const filing = fam && !s.review && s.phase === 'ruling' && s.result.ok && s.caseIdx + 1 >= s.nCases && !s.done.includes(s.step);
    const pts = pointsOf(game, save) + (filing ? 1 : 0);
    // stars show the saved best; the bench's own stars join them only when its last capsule is won (until then the bench line says "so far")
    const stars = Math.max(save.best[fam] ?? 0, filing ? Math.min(...s.caseStars) : 0);
    return h('header.bar', null,
      h('h1', null, t('title.name')),
      h('span.where', null, chNo ? h('span.chn', null, t('bar.chapter', { n: chNo }), h('i.sep', { 'aria-hidden': 'true' }, '\u203A')) : null, roomName),
      fam ? h('span.famtag', null, h('span.fnm', null, familyName(fam)), h('span.slbl', null, t('bar.stars')), starRun(stars), seals ? h('span.sealchip', { 'aria-label': t('index.seals', { n: seals }) }, h('i.seal'), seals) : null) : null,
      s.review ? h('span.revtag', { title: t('review.note') }, t('review.tag')) : null,
      h(`span.pts${full ? '.full' : ''}`, null, h('b', null, pts), h('span.u', null, t(pts === 1 ? 'points.unitOne' : 'points.unit')), h('span.us', { 'aria-hidden': 'true' }, t(pts === 1 ? 'points.shortOne' : 'points.short'))),
      h('div.hbtns', null,
        barBtn('idxbtn', '\u2261', t('index.open'), { 'aria-haspopup': 'dialog', onclick: () => showIndex(true) }),
        onHall ? hallButton() : null));
  }

  // The current room's steps: R read, B bench, L lab. A done or open tag opens its step.
  function rail(s) {
    const cur = steps.find((x) => x.step === s.step);
    const front = nextRequired(steps, s.done);
    const state = (id) => (s.done.includes(id) ? 'done' : id === front ? 'next' : game.isOpen(id) ? 'open' : 'later');
    const inRoom = steps.filter((x) => x.room === cur?.room);
    // a chip names its kind and its place in the room ("Leaflet 1", "Bench 5"); the step code and its state go in the label
    const tag = (x, i) => {
      const st = state(x.step);
      const here = x.step === s.step;
      const name = `${t(`rail.kind.${LETTER[x.type]}`)} ${x.step}`;
      return h(`button.tag.${st}${x.type === 'lab' ? '.lab' : ''}${here ? '.here' : ''}`, {
        type: 'button',
        disabled: st === 'later',
        'aria-current': here ? 'step' : null,
        'aria-label': t('rail.aria', { n: i + 1, m: inRoom.length, name, state: t(`rail.${st}`) }),
        title: name,
        'data-ga-action': st !== 'later' && !here ? `open:${x.step}` : null,
      }, h('span.n', null, i + 1));
    };
    const prev = h('button.rail-nav.prev', { type: 'button', 'aria-label': t('rail.prev'), hidden: true }, '‹');
    const next = h('button.rail-nav.next', { type: 'button', 'aria-label': t('rail.nextSteps'), hidden: true }, '›');
    const all = h('button.tag.idx', { type: 'button', 'aria-label': t('index.title'), onclick: () => showIndex(true) }, h('b', null, '≡'), t('index.rail'));
    // progress strip: the fill width comes from --done (0 to 1), set through CSSOM
    const doneN = inRoom.filter((x) => s.done.includes(x.step)).length;
    const railbar = h('span.railbar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuenow': String(doneN), 'aria-valuemax': String(inRoom.length), 'aria-label': t('rail.progress') });
    railbar.style.setProperty('--done', inRoom.length ? doneN / inRoom.length : 0);
    return h('nav.rail', { 'aria-label': t('rail.label') }, railbar, prev, ...inRoom.map(tag), next, all);
  }

  // lab and soon steps show a card on the desk, so the rail stays usable
  function card(s) {
    const st = steps.find((x) => x.step === s.step);
    if (s.phase === 'lab') {
      return labCard(game, st);
    }
    return h('div.stepcard', null, h('small', null, st.step), h('h2', null, st.heading), h('p', null, t('seq.soon'))); // a finished chapter shows the chapter-complete scene instead (chapter-end.js)
  }

  // the last button of a leaflet names the step that follows it
  function nextLabel(st) {
    const nxt = steps[steps.findIndex((x) => x.step === st.step) + 1];
    if (!nxt || nxt.room !== st.room) return t('read.toEnd');
    return t({ challenge: 'read.toBench', read: 'read.toRead', question: 'read.toQuestion', lab: 'read.toLab' }[nxt.type] ?? 'read.toEnd');
  }

  // Restart sits in the index sheet, behind one confirm step
  function restartRow(s) {
    const box = h('span.restart');
    const ask = () => box.replaceChildren(
      h('span.rq', null, t('index.restartAsk')),
      h('button.pill.pbtn.resetbtn', { type: 'button', 'data-ga-ui': 'reset', onclick: () => { if (window.__GA__?.reset) window.__GA__.reset(s.seed); else game.reset(1); } }, t('index.restartYes')),
      h('button.pill.pbtn', { type: 'button', onclick: idle }, t('index.restartNo')));
    const idle = () => box.replaceChildren(h('button.pill.pbtn', { type: 'button', onclick: ask }, t('ui.restart')));
    idle();
    return box;
  }

  function roomView(s) {
    const st = steps.find((x) => x.step === s.step);
    const roomMeta = chapter.rooms.find((r) => r.id === st.room);
    const roomName = roomMeta.title ?? t(roomMeta.nameKey);
    const plug = plugins[s.family];
    // Rooms temporarily replaces the opening, without marking it as seen.
    const due = indexOpen ? null : openingFor(chapter, s);
    // While a leaflet, question, index or opening sheet is open nothing but the bar and the rail is drawn behind it: a flat surround
    const bare = !game.paused && (Boolean(due) || indexOpen || ((s.phase === 'read' || s.phase === 'question') && sheetOpen));
    let desk;
    if (bare) desk = h('section.desk');
    else if (s.phase === 'bench' || s.phase === 'ruling') {
      desk = plug.desk(game);
      desk.classList.add('work-desk');
      // the work area scrolls on its own; the hint, Probe and Send stay in a footer above the step rail
      const kids = [...desk.children];
      const foot = kids.filter((el) => el.matches('.hint, .lever, .probeslip'));
      desk.replaceChildren(h('div.deskwork', null, ...kids.filter((el) => !foot.includes(el))), h('div.deskfoot', null, ...foot));
    }
    else if (s.phase === 'lab' || s.phase === 'soon') desk = h('section.desk', null, card(s));
    else desk = h('section.desk', null, !sheetOpen ? h('button.openleaf', { type: 'button', onclick: () => { sheetOpen = true; render(); } }, t(s.phase === 'question' ? 'question.open' : 'read.open', { step: st.step, title: st.heading })) : null);
    const room = h('div.room', null,
      bar(s, st, roomName),
      bare ? null : band(s), desk, rail(s));
    const main = h('main.screen.bench', { 'data-ga-world': '', 'data-room': roomMeta.id }, room);
    let overlay = null;
    if (due) {
      openUi = roomOpening(chapter, due, (roomId) => { if (!game.act('continue')) { game.markRoomOpened(roomId); render(); } }, { art: openingArt });
      // Continue is the one live action while the opening is up (game.legal says so); the first room's opening carries the title/goal context for first-screen checks
      const go = openUi.el.querySelector('.openleaf');
      go.dataset.gaAction = go.dataset.gaPrompt = 'continue';
      openUi.el.querySelector('p')?.setAttribute('data-ga-goal', '');
      if (due === chapter.rooms[0]) {
        openUi.el.querySelector('.opentext')?.prepend(
          h('div.opencopy', null,
            h('span.eyebrow', { 'data-ga-copy': 'subtitle' }, t('subtitle')),
            h('p.opencopy-t', { 'data-ga-copy': 'title' }, t('title'))),
        );
      }
      overlay = openUi.el;
    } else if (indexOpen) {
      indexUi = indexView(game, { onClose: () => showIndex(false), onPick: (id) => { indexOpen = false; game.openStep(id); render(); } });
      indexUi.el.querySelector('.pacts')?.append(restartRow(s), glossaryButton(root, chapter.base), h('button.pill.pbtn', { type: 'button', 'data-credits': '', onclick: () => showCredits(true) }, t('credits.title')));
      overlay = indexUi.el;
    } else if (s.phase === 'read' && sheetOpen) {
      const unit = units.get(st.unit);
      if (!unit) load(st.unit).then(() => { if (game.state.step === st.step) render(); }).catch(() => {});
      else {
        const readerStep = st.step;
        const closeReader = () => {
          sheetOpen = false;
          render();
          restoreReaderFocus(root, game.state, readerStep);
        };
        reader = readingSheet(game, unit, { next: nextLabel(st), room: roomName, points: chapter.keyPoints.units[unit.id]?.points, jump: jumpLine, jumpTo, jumpText, notes, onClose: closeReader });
        reader.el.querySelector('.hbtns').prepend(glossaryButton(root, chapter.base));
        jumpLine = jumpTo = jumpText = null;
        overlay = reader.el;
      }
    } else if (s.phase === 'question' && sheetOpen) {
      const q = questions.find((x) => x.id === st.question);
      if (q) overlay = questionSheet(game, q, { room: roomName, points: chapter.keyPoints.answers?.[q.id]?.points, onClose: () => { sheetOpen = false; render(); } });
    } else if (s.phase === 'ruling') overlay = rulingSheet(s);
    if (overlay) {
      // Only the top bar stays live outside the overlay. Pause and index leave only Book hall enabled.
      const bar = overlay === reader?.el || overlay.classList.contains('ruling') || overlay.classList.contains('qsheet');
      const keepBar = bar || overlay === openUi?.el;
      for (const el of room.children) {
        if (onHall && !keepBar && el.classList.contains('bar')) {
          for (const button of el.querySelectorAll('button:not(.hallbtn)')) button.disabled = true;
          continue;
        }
        if (!(keepBar && el.classList.contains('bar'))) {
          el.inert = true;
          el.setAttribute('aria-hidden', 'true');
        }
      }
      main.classList.toggle('livebar', bar);
      main.classList.toggle('pausebar', !bar && (keepBar || Boolean(onHall)));
      if (!bare) main.append(h('div.dim')); // nothing to dim behind a bare surround (append(null) would print the word "null")
      main.append(overlay);
    }
    if (!s.saved) main.append(h('p.notsaved', { role: 'status' }, t('save.failed')));
    return main;
  }

  // Book lines a rule cites: the blocks of the read unit that holds the range, loaded when the ruling opens.
  async function bookBlocks([from, to]) {
    const ids = steps.filter((x) => x.type === 'read' && x.lines && x.lines[0] <= to && x.lines[1] >= from).map((x) => x.unit);
    const list = await Promise.all(ids.map((id) => chapter.unit(id)));
    return list.flatMap((u) => u.blocks).filter((b) => b.lines && b.lines[0] <= to && b.lines[1] >= from);
  }

  // a rule shows its name; a rule with no name yet shows its short scope from the chapter data, never its code
  const ruleName = (id) => {
    const n = t(`ruling.name.${id}`);
    return n === `ruling.name.${id}` ? (chapter.rules[id]?.scope?.replace(/\.$/, '') ?? t('ruling.rule')) : n;
  };

  function rulingSheet(s) {
    const r = s.result;
    // `effects` is optional for a plugin: without it the consequence entries are shown as they come
    const effects = plugins[s.family].effects?.({ case: s.case, build: s.build }, r.consequence, r.left, r.ruling) ?? (r.consequence ?? []).map((d) => d?.text ?? String(d));
    // a win opens with what the player's move did about each defect (the plugin's `won`), never with the failure lines of the defects it pinned
    const won = r.ok ? plugins[s.family].won?.({ case: s.case, build: s.build }, r.consequence) : null;
    const resultLines = won ?? effects;
    const more = s.caseIdx + 1 < s.nCases;
    // the button names where it leads: the next capsule, or the step that opens when this bench is filed
    const nxt = steps[steps.findIndex((x) => x.step === s.step) + 1];
    const afterId = s.review ? nextRequired(steps, s.done) : nxt?.type === 'lab' ? nxt.step : nextRequired(steps, [...s.done, s.step]);
    const after = steps.find((x) => x.step === afterId);
    const afterTitle = after ? (after.type === 'lab' ? (game.labs.find((l) => l.id === after.lab)?.title ?? after.heading) : after.heading) : '';
    const goLabel = !r.ok ? t('ruling.retry') : more ? t('ruling.next', { n: s.caseIdx + 2, total: s.nCases }) : after ? t(after.type === 'challenge' ? 'ruling.toBench' : after.type === 'lab' ? 'ruling.toLab' : 'ruling.toRead', { step: afterId, title: afterTitle }) : t('ruling.finish');
    const filing = r.ok && !more && !s.review && !s.done.includes(s.step);
    const lineLabel = ([from, to]) => (from === to ? t('ruling.lineOne', { from }) : t('ruling.lines', { from, to }));
    const items = r.ruling.items;
    const bullets = (it) => (chapter.keyPoints.rules[it.id]?.points ?? [{ text: it.statement }]).map((p) => h('li', null, p.text));
    // the first rule shows its key points; each further rule is a collapsed row
    const fold = (it) => {
      const open = openRules.has(it.id);
      const list = h('ul.rpoints', { id: `rp-${it.id}`, hidden: !open }, ...bullets(it));
      const row = h('button.rulerow', { type: 'button', 'aria-expanded': String(open), 'aria-controls': `rp-${it.id}`, onclick: () => {
        const on = list.hidden;
        list.hidden = !on;
        row.setAttribute('aria-expanded', String(on));
        if (on) openRules.add(it.id); else openRules.delete(it.id);
      } }, ruleName(it.id));
      return h('div.fold', null, row, list);
    };
    const rules = h('section.rules', { hidden: bookOpen },
      h('article.rule', null, h('h3', null, ruleName(items[0].id)), h('ul.rpoints', null, ...bullets(items[0]))),
      ...items.slice(1).map(fold));
    // the book lines, exactly as the ruling showed them before key points came first
    const book = h('section.book', { hidden: !bookOpen }, ...items.map((it) => {
      const lines = it.ranges.map((rg) => {
        const box = h('div.bookline', null, h('small', null, lineLabel(rg)));
        bookBlocks(rg).then((bs) => box.append(...bs.map((b) => html('div.bk', null, b.html)))).catch(() => {});
        return box;
      });
      return h('article.rule', null, h('h3', null, ruleName(it.id)), h('p.statement', null, it.statement), ...lines);
    }));
    const bookBtn = h('button.tab.back', { type: 'button', 'aria-label': t('ruling.bookAria'), 'aria-pressed': String(bookOpen), onclick: () => {
      bookOpen = !bookOpen;
      rules.hidden = bookOpen;
      book.hidden = !bookOpen;
      bookBtn.setAttribute('aria-pressed', String(bookOpen));
      (bookOpen ? book : rules).scrollIntoView({ block: 'start' });
    } }, t('ruling.book'));
    return h('article.sheet.ruling', { 'aria-label': t('ruling.title') },
      h('header', null, h('span.leaf', null, t('ruling.title') + (s.nCases > 1 ? ` · ${t('bench.capsule', { n: s.caseIdx + 1, total: s.nCases })}` : ''))),
      h('section.page', null,
        h(`figure.clerkrule.mood-${r.ok ? 'win' : 'wrong'}`, { 'aria-hidden': 'true' }, mascot(root, { actor: false })),
        h('h2', null, t(r.ok ? 'ruling.right' : 'ruling.wrong')),
        resultLines.length ? h(`ul.effects${r.ok ? '.ok' : ''}`, null, ...resultLines.map((e) => h('li', null, e))) : null,
        h('p.verdict', null, s.review ? t(r.ok ? 'review.right' : 'review.wrong') : r.ok ? `${t('ruling.stars', { n: r.stars })}${filing ? ` ${t('ruling.filed')}` : ''}` : `${t('ruling.burn', { n: s.lamps, total: LAMPS })} ${t('ruling.cold')}`, r.ruling.example ? h('span.eg', null, t('example.data')) : null),
        rules, book),
      h('footer.controls', null, bookBtn, h('button.tab.next.wide', { type: 'button', 'data-ga-action': 'continue' }, goLabel)));
  }

  const fast = new URLSearchParams(location.search).get('fast') === '1';
  let stamping = false;
  let stampTimer = null;
  function triggerLanded(id = 'done') {
    const now = performance.now();
    actorRev += 1;
    actorAction = id;
    actorPose = actorPose === 'react' && now < poseHoldUntil ? 'work' : 'react';
    poseHoldUntil = now + 240;
    nod();
  }

  function fileIt(btn) {
    if (stamping && root.querySelector('.stamp')) return; // a render that dropped the stamp (restore, jump) frees the next press at once
    stamping = true;
    const step = game.state.step;
    const turn = game.state.turn;
    triggerLanded('done');
    btn?.setAttribute('aria-pressed', 'true');
    root.querySelector('.sheet')?.append(h('div.stamp', { 'aria-hidden': 'true', 'data-ga-feedback': 'filed' }, t('read.filed')));
    clearTimeout(stampTimer);
    stampTimer = setTimeout(() => {
      stamping = false;
      if (game.state.phase === 'read' && game.state.step === step && game.state.turn === turn && !game.paused) game.act('done');
    }, 700);
  }

  // ---- input: taps and clicks on data-ga-action, keys, and mouse/touch drags
  let swallow = 0;
  // A press on Done whose button was replaced by a render before the release gets no click of its own: treat a release at the same spot as the tap.
  let down = null;
  root.addEventListener('pointerdown', (e) => { down = { el: e.target.closest('[data-ga-action]'), x: e.clientX, y: e.clientY, at: Date.now() }; }, { capture: true, signal });
  root.addEventListener('click', (e) => {
    if (Date.now() < swallow) return;
    let el = e.target.closest('[data-ga-action]');
    if (!el && down?.el && !down.el.isConnected && down.el.dataset.gaAction === 'done' && Date.now() - down.at < 1500 && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 10) el = root.querySelector('[data-ga-action="done"]');
    if (!el || !el.dataset.gaAction) return;
    if (el.dataset.gaAction === 'done' && game.state.phase === 'read' && !fast && !still.matches) return fileIt(el); // the stamp thuds first
    if (el.dataset.line) { jumpLine = Number(el.dataset.line); jumpTo = el.dataset.lineTo ? Number(el.dataset.lineTo) : jumpLine; jumpText = el.dataset.text ?? null; }
    if (!game.act(el.dataset.gaAction)) jumpLine = jumpTo = jumpText = null;
  }, { signal });
  document.addEventListener('keydown', (e) => {
    const s = game.state;
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || root.querySelector('dialog[open]') || creditsOpen) return;
    if (s.phase === 'title') {
      if (e.key === 'Enter' && !e.target.closest('button, a, input, textarea, select')) {
        e.preventDefault();
        game.act('start');
      }
      return;
    }
    if (game.paused) {
      if (e.key === 'Escape') { e.preventDefault(); game.setPaused(false); }
      else if ((e.key === 'r' || e.key === 'R') && !e.target.closest('input, textarea, select')) {
        e.preventDefault();
        if (window.__GA__?.reset) window.__GA__.reset(s.seed);
        else game.reset(1);
      }
      return;
    }
    if (e.key === 'Escape') {
      if (completedRoom) return;
      if (indexOpen) showIndex(false);
      else if (s.held) game.act('cancel');
      else if (reader?.el?.isConnected) return;
      else if (!openUi && (s.phase === 'question' || (s.phase === 'read' && !reader)) && sheetOpen) { sheetOpen = false; render(); }
    } else if (s.phase === 'read' && !reader && sheetOpen && s.view === 'full' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) game.act(e.key === 'ArrowRight' ? 'next' : 'back');
    else if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset?.live) { e.preventDefault(); game.act(e.target.dataset.gaAction); }
  }, { signal });
  // drags on every bench: ui/drag.js plays the same action ids as tap-pick then tap-drop (descriptors in benches/index.js)
  initDrag({ root, game, drags, signal, onDrag: () => { swallow = Date.now() + 60; } });
  addEventListener('resize', () => {
    if (game.state.phase === 'title') return; // the title is laid out by CSS alone
    if (document.activeElement?.tagName !== 'TEXTAREA') render();
  }, { signal }); // a phone keyboard resizes the window: keep the typing

  // a room opening freezes the room under it: the game lists its Continue (and nothing else) while it is up
  game.setOpening({
    due: (s) => !game.paused && Boolean(openingFor(chapter, s)),
    done: () => {
      const due = openingFor(chapter, game.state);
      if (due) game.markRoomOpened(due.id);
    },
  });
  const stopRender = game.subscribe(() => {
    if (game.state.phase !== 'read' || game.state.turn === 0) {
      clearTimeout(stampTimer);
      stamping = false;
    }
    render();
  });
  render();
  return () => {
    controller.abort();
    stopAct();
    stopRender();
    clearTimeout(stampTimer);
    reader?.dispose();
    delete window.__GA_LIFE__;
    root.replaceChildren();
  };
}
