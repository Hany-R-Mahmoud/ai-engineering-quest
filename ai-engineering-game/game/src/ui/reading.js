// Reading sheet: a leaflet opens on its key points (O-1); the full text is the pager (Spec 1b). The step label comes from game.state.step.
// Each unit block holds rendered HTML and inclusive source lines; a key point can jump to those lines.
// `notes` maps footnote IDs to HTML for the current chapter.
// Pages hold whole blocks, or sentence-split parts of a paragraph or list item; the packing is in book/pager.js and uses measured heights.
// The app rebuilds the sheet on every game change, so `seen` tells a rebuild (game.state.page rules) from a fresh open (game.state.block resumes).
import { h, html } from './dom.js';
import { t } from '../i18n.js';
import { pack, sentenceCuts } from '../book/pager.js';

const seen = new WeakMap(); // game -> { id, block, key }
const FRAME = { code: 'read.code', table: 'read.table', math: 'read.formula' }; // kinds that scroll sideways inside their own block
const ZOOM = 'img[role="button"]';

export function readingSheet(game, unit, { room, points, jump = null, jumpTo = null, jumpText = null, notes = {}, next = null, onClose }) {
  const isFull = game.state.view === 'full' || !points?.length;
  const sheet = h(`article.sheet${isFull ? '.book' : '.kp'}`, { 'aria-label': t('read.leaflet', { step: game.state.step, room }) });
  const head = h('header', null,
    h('span.leaf', { title: t('read.leaflet', { step: game.state.step, room }) }, h('span.lfw', null, `${t('read.leafWord')} `), `${game.state.step} · ${room}`), // the word is read aloud but hidden on a phone
    h('div.hbtns', null,
      isFull ? h('button.pill', { type: 'button', 'data-ga-action': 'points', 'aria-label': t('kp.pointsAria') }, t('kp.points')) : null,
      h('button.close', { type: 'button', 'aria-label': t('read.close'), onclick: onClose }, '×')));
  const body = h('div.body');
  const notesEl = h('aside.notes', { 'aria-label': t('read.notes'), hidden: true });
  const page = h('section.page', null, ...(isFull ? [body, notesEl] : []));
  const controls = h('footer.controls');
  sheet.append(head, page, controls);

  const whole = (b, i) => ({ block: i, kind: b.kind, html: b.html, quote: !!b.quote, lines: b.lines, splittable: b.kind === 'p' || b.kind === 'li', h: 0, notes: [] });
  const titlePiece = { block: -1, kind: 'title', html: unit.heading, h: 0, notes: [] };
  const parts = [titlePiece, ...(unit.header ? [{ ...titlePiece, kind: 'metadata', html: unit.header }] : []), ...unit.blocks.map(whole)];
  let pages = [{ parts, notes: [], first: 0, tall: false }]; // one unmeasured page until layout()
  let cur = -1; // first block of the page on show
  let lastKey = '';
  let jumped = false;
  let laidOut = false;
  let pop = null;

  // ---- nodes ----
  const noteNode = (n, id) => html('p.note', { 'data-note': id }, `<span class="n">${n}</span><span>${notes[id]}</span>`); // note text built at data time from escaped source
  function numberRefs(el) {
    const nums = new Map();
    for (const sup of el.querySelectorAll('sup.fn[data-fn]')) {
      const id = sup.dataset.fn;
      if (!notes[id]) continue;
      if (!nums.has(id)) nums.set(id, nums.size + 1);
      const n = nums.get(id);
      sup.replaceChildren(h('button.fnref', { type: 'button', 'data-note': id, 'aria-label': t('read.note', { n }) }, String(n)));
    }
    return nums;
  }
  function nodeOf(p) {
    if (p.kind === 'title') return h('h2', null, p.html);
    const framed = FRAME[p.kind] || p.tall;
    const el = html(`div.blk.k-${p.kind}${p.quote ? '.quote' : ''}${p.cont ? '.cont' : ''}${p.tall ? '.tall' : ''}`,
      { 'data-block': p.block, 'data-lines': p.lines?.join('-'), 'data-cont': p.cont ? '' : null, tabindex: framed ? '0' : null, role: framed ? 'region' : null, 'aria-label': framed ? t(FRAME[p.kind] ?? 'read.frame') : null }, p.html);
    const img = el.querySelector('img');
    if (img) {
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      img.setAttribute('aria-label', t('read.zoom', { caption: el.querySelector('figcaption')?.textContent ?? img.alt }));
      if (p.img) {
        img.width = p.img[0];
        img.height = p.img[1];
      }
    }
    return el;
  }

  // ---- measuring and splitting (inside the hidden probe, which has the page's width and padding) ----
  let probeBody = null;
  let boxH = 0;
  function measure(p) {
    const node = nodeOf(p);
    numberRefs(node);
    probeBody.append(node);
    const out = { ...p };
    const img = node.querySelector('img');
    if (img) { // the picture, scaled to the page width and to the page height minus caption, gap and padding
      const [iw, ih] = [+img.getAttribute('width'), +img.getAttribute('height')];
      img.width = img.height = 0;
      const rest = node.offsetHeight;
      const capH = innerWidth > 600 && innerHeight > 540 ? Math.min(boxH - rest - 2, Math.max(360, Math.floor(boxH * 0.72))) : boxH - rest - 2;
      const k = Math.min(1, node.querySelector('figure').clientWidth / iw, capH / ih);
      out.img = [Math.max(1, Math.floor(iw * k)), Math.max(1, Math.floor(ih * k))];
      img.width = out.img[0];
      img.height = out.img[1];
    }
    const cs = getComputedStyle(node);
    out.h = node.offsetHeight + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
    out.notes = [...new Set([...node.querySelectorAll('sup.fn[data-fn]')].map((s) => s.dataset.fn).filter((id) => notes[id]))];
    node.remove();
    return out;
  }
  const textNodes = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const out = [];
    for (let n = walker.nextNode(), at = 0; n; n = walker.nextNode()) {
      out.push({ n, from: at });
      at += n.data.length;
    }
    return out;
  };
  const plain = (markup) => { const d = h('div'); d.innerHTML = markup ?? ''; return d.textContent; };
  // a key point paraphrases the book, so the sentence it stands for is the one that shares most of its words
  const stems = (x) => new Set((x.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).map((w) => w.slice(0, 5)));
  const MATCH = 0.34;
  function bestSentence(text, point) {
    const want = stems(point);
    let best = [0, 0, 0];
    for (const m of text.matchAll(/[^.!?]*[.!?]+["'\u201D\u2019)]*\s*|[^.!?]+$/g)) {
      const have = stems(m[0]);
      const score = [...want].filter((w) => have.has(w)).length / (want.size || 1);
      if (score > best[2]) best = [m.index, m.index + m[0].trimEnd().length, score];
    }
    return best;
  }
  // mark the sentence the tapped key point stands for, on the page that shows it
  function markSentence() {
    if (!jumpText) return;
    const inRange = (blk) => {
      if (jump == null || !blk.dataset.lines) return true;
      const [a, b] = blk.dataset.lines.split('-').map(Number);
      return b >= jump && a <= (jumpTo ?? jump);
    };
    const allBlks = [...body.querySelectorAll('.blk')].filter((b) => !b.matches('.k-code, .k-math'));
    const scoped = allBlks.filter(inRange);
    let top = null;
    for (const blk of (scoped.length ? scoped : allBlks)) {
      const runs = textNodes(blk);
      const [from, to, score] = bestSentence(runs.map((x) => x.n.data).join(''), jumpText);
      if (score >= MATCH && (!top || score > top.score)) top = { runs, from, to, score };
    }
    if (!top) return;
    const a = top.runs.find((x) => top.from < x.from + x.n.data.length);
    const b = top.runs.find((x) => top.to <= x.from + x.n.data.length);
    if (!a || !b) return;
    const range = document.createRange();
    range.setStart(a.n, top.from - a.from);
    range.setEnd(b.n, top.to - b.from);
    const mark = h('mark.kpmark');
    try { range.surroundContents(mark); } catch { mark.replaceChildren(range.extractContents()); range.insertNode(mark); }
  }
  function split(p, fits) {
    const wrap = h('div');
    wrap.innerHTML = p.html;
    const runs = textNodes(wrap.firstElementChild);
    const text = runs.map((r) => r.n.data).join('');
    const blocked = runs.filter((r) => r.n.parentElement.closest('code, a, math, pre')).map((r) => [r.from, r.from + r.n.data.length]);
    const cuts = sentenceCuts(text, blocked);
    for (let i = cuts.length - 1; i >= 0; i--) {
      const w = h('div');
      w.innerHTML = p.html;
      const root = w.firstElementChild;
      const run = textNodes(root).find((r) => cuts[i] < r.from + r.n.data.length);
      const range = document.createRange();
      range.setStart(run.n, cuts[i] - run.from);
      range.setEnd(root, root.childNodes.length);
      const tail = root.cloneNode(false);
      tail.append(range.extractContents());
      const headPiece = measure({ ...p, html: root.outerHTML });
      if (fits(headPiece)) return { head: headPiece, tail: measure({ ...p, html: tail.outerHTML, cont: true }) };
    }
    return null;
  }

  let lastOuter = '';
  const outerKey = () => `${page.clientWidth}x${sheet.parentElement?.clientHeight ?? innerHeight}`;

  function layout() {
    if (!sheet.isConnected || !isFull) return;
    sheet.classList.remove('fit');
    sheet.style.height = '';
    if (page.clientHeight < 80) return;
    const cs = getComputedStyle(page);
    boxH = page.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const fullH = sheet.offsetHeight;
    lastOuter = outerKey();
    lastKey = `${page.clientWidth}x${fullH}`;
    const probe = h('section.page.probe', null, h('div.body'), h('aside.notes'));
    sheet.append(probe);
    probeBody = probe.firstChild;
    const probeNotes = probe.lastChild;
    const gap = parseFloat(getComputedStyle(probeBody).rowGap) || 0;
    const ids = [...new Set(unit.blocks.flatMap((b) => b.notes ?? []))].filter((id) => notes[id]);
    const noteH = {};
    let noteBase = 0;
    const ncs = getComputedStyle(probeNotes);
    for (const id of ids) {
      const n = noteNode(1, id);
      probeNotes.append(n);
      noteH[id] = n.offsetHeight + parseFloat(ncs.rowGap);
      if (!noteBase) noteBase = probeNotes.offsetHeight - n.offsetHeight + parseFloat(ncs.marginTop) - parseFloat(ncs.rowGap);
      n.remove();
    }
    const pieces = parts.map(measure);
    pages = pack(pieces, { boxH: boxH - 2, gap, noteBase, noteH, split });
    probe.remove();
    // size a short desktop book sheet to its tallest page so short units do not leave a large blank panel
    if (innerWidth > 600 && innerHeight > 540 && !pages.some((p) => p.tall)) {
      const usedOf = (pg) => pg.parts.reduce((a, x) => a + x.h, 0) + gap * Math.max(0, pg.parts.length - 1)
        + (pg.notes.length ? noteBase + pg.notes.reduce((a, id) => a + (noteH[id] ?? 0), 0) : 0);
      const maxUsed = Math.ceil(Math.max(0, ...pages.map(usedOf)));
      if (maxUsed > 0 && maxUsed < boxH - 40) {
        sheet.classList.add('fit');
        sheet.style.height = `${fullH - (boxH - maxUsed) + 2}px`;
      }
    }
    // where to open: a bullet's line (first layout only), the page on show (re-layout), the page the game holds (rebuild), else the saved block (fresh open)
    const s = game.state;
    const prev = seen.get(game)?.id === unit.id ? seen.get(game) : null;
    const pageOf = (b) => {
      const i = pages.findIndex((p) => p.first === b);
      return i >= 0 ? i : pages.findIndex((p) => p.parts.some((x) => x.block === b));
    };
    const overlap = (x) => jump != null && x.lines && x.lines[1] >= jump && x.lines[0] <= (jumpTo ?? jump);
    const hasOverlap = jump != null && unit.blocks.some(overlap);
    const jumpBlock = jump == null || jumped ? -1 : unit.blocks.findIndex((b) => b.lines && jump <= b.lines[1]);
    // a leaflet's key points can all cite one book line, so the sentence the point stands for says which page: the page with the closest sentence
    let sentencePage = -1;
    if (jump != null && !jumped && jumpText) {
      let top = MATCH;
      pages.forEach((p, i) => {
        const parts = p.parts.filter((x) => x.block >= 0 && (!hasOverlap || overlap(x)));
        const score = Math.max(0, ...parts.map((x) => bestSentence(plain(x.html), jumpText)[2]));
        if (score >= top) { top = score + 1e-9; sentencePage = i; }
      });
    }
    jumped = true;
    let at = -1;
    if (sentencePage >= 0) at = sentencePage;
    else if (jumpBlock >= 0) at = pageOf(jumpBlock);
    else if (cur >= 0) at = pageOf(cur);
    else if (prev?.key === lastKey) at = s.page;
    else if (prev) at = pageOf(prev.block);
    else if (s.block > 0) at = pageOf(s.block);
    game.setPages(pages.length, at < 0 ? s.page : at);
    laidOut = true;
    paint();
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(layout);
  }

  // ---- painting ----
  function paintPoints() {
    page.replaceChildren(
      nodeOf(titlePiece),
      h('span.kplabel', null, t('kp.label')),
      h('p.kphint', null, t('kp.hint')),
      h('ol.points', null, ...points.map((p) => h('li', null, h('button.pt', { type: 'button', 'data-ga-action': 'full', 'data-line': p.lines[0], 'data-line-to': p.lines[1], 'data-text': p.text }, p.text)))));
    const doneOk = game.legal().some((x) => x.id === 'done');
    controls.replaceChildren(
      h('button.tab.back', { type: 'button', 'data-ga-action': 'full', 'aria-label': t('kp.full') }, t('kp.book')),
      // R4: Done is offered once the full text's last page was reached; before that the same slot opens the book
      doneOk
        ? h('button.tab.next', { type: 'button', 'data-ga-action': 'done' }, next ?? t('read.done'))
        : h('button.tab.next', { type: 'button', onclick: () => game.act('full') }, t('read.next'))); // no data-ga-action: the Book tab owns `full`
  }

  function paint() {
    if (!isFull) return paintPoints();
    closeNote();
    const s = game.state;
    const idx = Math.min(Math.max(s.page, 0), pages.length - 1);
    const pg = pages[idx];
    body.replaceChildren(...pg.parts.map(nodeOf));
    const nums = numberRefs(body);
    markSentence();
    notesEl.replaceChildren(...[...nums].map(([id, n]) => noteNode(n, id)));
    notesEl.hidden = !nums.size;
    const last = idx >= pages.length - 1;
    const pbar = pages.length > 5 ? h('span.pbar', { 'aria-hidden': 'true' }, h('i.pbar-fill')) : null;
    if (pbar) pbar.firstChild.style.width = `${Math.round(((idx + 1) / pages.length) * 100)}%`;
    controls.replaceChildren(
      h('button.tab.back', { type: 'button', 'data-ga-action': idx > 0 ? 'back' : 'points' }, t('read.back')), // Back on the first page returns to the key points
      h('div.count', null,
        pages.length <= 5 ? h('span.ticks', { 'aria-hidden': 'true' }, ...pages.map((_, i) => h(`i${i === idx ? '.on' : ''}`))) : pbar,
        h('span', null, t('read.page', { n: idx + 1, total: pages.length }))),
      h('button.tab.next', { type: 'button', 'data-ga-action': last ? 'done' : 'next' }, last ? next ?? t('read.done') : t('read.next')));
    if (!laidOut) return; // the unmeasured first paint is not a page the reader saw
    if (last) game.markEnd?.(true); // R4: the last page was on screen, so Done on the sheet may count
    cur = pg.first;
    seen.set(game, { id: unit.id, block: pg.first, key: lastKey });
    game.atBlock?.(pg.first);
  }

  // ---- footnote on tap, figure lightbox ----
  function closeNote() {
    pop?.remove();
    pop = null;
  }
  function toggleNote(ref) {
    const same = pop?.dataset.for === ref.dataset.note && pop.dataset.at === ref.textContent;
    closeNote();
    if (same) return;
    pop = html('div.fnpop', { role: 'note', 'data-for': ref.dataset.note, 'data-at': ref.textContent }, notes[ref.dataset.note]);
    page.append(pop);
    const p = page.getBoundingClientRect();
    const r = ref.getBoundingClientRect();
    const below = r.bottom - p.top + 6;
    pop.style.left = `${Math.max(8, Math.min(r.left - p.left - 8, p.width - pop.offsetWidth - 8))}px`;
    pop.style.top = `${below + pop.offsetHeight > p.height ? Math.max(8, r.top - p.top - pop.offsetHeight - 6) : below}px`;
  }
  function zoom(img) {
    const dlg = h('dialog.lightbox', { 'aria-label': img.getAttribute('aria-label') },
      h('button.lbclose', { type: 'button', 'aria-label': t('read.close'), onclick: () => dlg.close() }, '×'),
      h('img', { src: img.currentSrc || img.src, alt: img.alt }));
    dlg.addEventListener('close', () => {
      dlg.remove();
      img.focus({ preventScroll: true });
    });
    sheet.append(dlg);
    dlg.showModal();
  }

  // ---- input: swipe, arrow keys, Esc ----
  const scrolls = (f) => !!f && (f.scrollWidth > f.clientWidth || f.scrollHeight > f.clientHeight);
  let x0 = null;
  page.addEventListener('pointerdown', (e) => { x0 = isFull && e.pointerType !== 'mouse' && !scrolls(e.target.closest?.('.blk[tabindex]')) ? [e.clientX, e.clientY] : null; });
  page.addEventListener('pointercancel', () => { x0 = null; });
  page.addEventListener('pointerup', (e) => {
    if (!x0) return;
    const dx = e.clientX - x0[0];
    const dy = e.clientY - x0[1];
    x0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dy) < 40) game.act(dx < 0 ? 'next' : 'back');
  });
  page.addEventListener('click', (e) => {
    const ref = e.target.closest('button.fnref');
    const img = e.target.closest(ZOOM);
    if (ref) toggleNote(ref);
    else if (img) zoom(img);
    else closeNote();
  });
  page.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches(ZOOM)) {
      e.preventDefault();
      zoom(e.target);
    }
  });
  const onKey = (e) => {
    if (!sheet.isConnected) return document.removeEventListener('keydown', onKey); // the app rebuilds the sheet: the old listener retires itself
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || sheet.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (pop) closeNote();
      else onClose?.();
    } else if (isFull && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const f = e.target.closest?.('.blk[tabindex]');
      if (f && f.scrollWidth > f.clientWidth) return; // a focused frame keeps Left/Right for its own scroll (R27)
      if (game.act(e.key === 'ArrowRight' ? 'next' : 'back')) e.preventDefault();
    }
  };
  document.addEventListener('keydown', onKey);
  // resize, rotate, safe-area change: re-page and keep the page holding the first block on show (R22)
  const observer = isFull && typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => { if (sheet.isConnected && outerKey() !== lastOuter) layout(); })
    : null;
  observer?.observe(page);
  queueMicrotask(() => { if (sheet.parentElement) observer?.observe(sheet.parentElement); });

  paint();
  sheet.el = sheet; // app.js reads reader.el and reader.layout()
  sheet.layout = layout;
  sheet.dispose = () => {
    observer?.disconnect();
    document.removeEventListener('keydown', onKey);
  };
  return sheet;
}
