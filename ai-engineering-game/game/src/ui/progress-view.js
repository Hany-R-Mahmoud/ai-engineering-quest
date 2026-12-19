// Export and Import of progress with a transfer code (D11): a page that covers the chapter index sheet.
// The page state lives here, not in the DOM: app.js redraws when a phone keyboard resizes the window, and a pasted code must survive that.
import { h } from './dom.js';
import { t } from '../i18n.js';
import { readBookSave, writeBookSave } from '../save.js';
import { encodeBook, decodeBook, mergeBook } from '../seq/transfer.js';

const blank = () => ({ mode: null, text: '', found: null, bad: false });
let st = blank();
let last = null; // the page built last; once it has left the document the index was closed, and the state starts over
let flash = null; // what the last merge did, shown on the index until it closes

// `host` is the index sheet. Returns {actions, focus}: the two buttons for the index summary row, and focus() (true when the page took the focus).
export function progressUi(game, host) {
  if (!last?.isConnected) { st = blank(); flash = null; }
  const page = h('section.pview', { 'aria-labelledby': 'ptitle', hidden: true });
  last = page;
  host.append(page);

  const open = (mode) => {
    flash = null;
    st = { ...blank(), mode, text: mode === 'export' ? encodeBook(readBookSave()) : '' };
    draw();
    focus();
  };
  const close = () => {
    const mode = st.mode;
    st = blank();
    draw();
    actions.querySelector(`[data-p="${mode}"]`)?.focus({ preventScroll: true });
  };

  // Yes: merge through save.js (it re-reads the save before it writes), then give the machine the same progress another tab's save would.
  const yes = (result) => {
    const data = st.found;
    if (game?.isScratch() || !writeBookSave((cur) => mergeBook(cur, data), { replaceCorrupt: true })) {
      result.replaceChildren(h('p.pbad', { role: 'alert' }, t('save.failed'))); // nothing was stored, so nothing changes on screen
      return;
    }
    flash = t('progress.merged');
    st = blank();
    draw();
    if (game) game.absorb();
    else actions.append(h('b.pmerged', { role: 'status' }, flash));
    host.querySelector('[data-p="import"]')?.focus({ preventScroll: true });
  };

  function draw() {
    page.hidden = !st.mode;
    for (const el of host.children) if (el !== page) el.inert = Boolean(st.mode); // the index under the page is out of reach
    page.replaceChildren();
    if (!st.mode) return;
    const imp = st.mode === 'import';
    const field = h('textarea.pcode#pcode', { rows: 5, readonly: !imp, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', onfocus: imp ? null : () => field.select(), oninput: imp ? () => {
      st.text = field.value;
      if (st.found || st.bad) {
        Object.assign(st, { found: null, bad: false }); // an edited code is not the one that was checked
        show();
      }
    } : null });
    field.value = st.text;
    const status = h('p.pstatus', { role: 'status' });
    const result = h('div.presult');
    const say = (m) => { status.textContent = m; };

    const copy = async () => {
      try {
        await navigator.clipboard.writeText(st.text);
        say(t('progress.copied'));
      } catch {
        field.focus();
        field.select();
        say(t(document.execCommand('copy') ? 'progress.copied' : 'progress.selected'));
      }
    };
    const check = () => {
      const r = decodeBook(field.value);
      Object.assign(st, { text: field.value, found: r.ok ? r.data : null, bad: !r.ok });
      show();
    };
    function show() {
      const chapters = Object.entries(st.found?.chapters ?? {});
      const steps = (chapter) => chapter.done.length;
      const answers = (chapter) => Object.keys(chapter.answers).length;
      const count = (key, n) => t(`progress.${key}`, { n });
      result.replaceChildren(...(st.bad ? [h('p.pbad', { role: 'alert' }, t('progress.bad'))] : st.found ? [
        h('ul.psum', null,
          h('li', null, count('steps', chapters.reduce((n, [, save]) => n + steps(save), 0))),
          h('li', null, count('answers', chapters.reduce((n, [, save]) => n + answers(save), 0))),
          ...chapters.map(([id, save]) => h('li', null, `${t('hall.chapter', { n: id.slice(2) })} · ${count('steps', steps(save))} · ${count('answers', answers(save))}`))),
        h('p.pask', null, t('progress.confirm')),
        h('div.prow', null,
          h('button.pill.fwd.pyes', { type: 'button', onclick: () => yes(result) }, t('progress.yes')),
          h('button.pill', { type: 'button', onclick: () => { st.found = null; show(); field.focus(); } }, t('progress.no'))),
      ] : []));
      result.querySelector('.pyes')?.focus({ preventScroll: true });
    }

    page.append(
      h('header', null, h('h2#ptitle', null, t(`progress.${st.mode}`)), h('button.pill.pback', { type: 'button', onclick: close }, t('index.back'))),
      h('div.pbody', null,
        h('p.phint', null, t(imp ? 'progress.importHint' : 'progress.exportHint')),
        h('label.plabel', { for: 'pcode' }, t(imp ? 'progress.codeIn' : 'progress.codeOut')),
        field,
        h('div.prow', null, imp ? h('button.pill.pcheck', { type: 'button', onclick: check }, t('progress.check')) : h('button.pill.pcopy', { type: 'button', onclick: copy }, t('progress.copy'))),
        imp ? result : status));
    if (imp) show(); // a redraw with a checked code keeps its result
  }
  page.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation(); // the page closes first; a second Escape closes the index
    close();
  });

  const actions = h('span.pacts', null,
    ...['export', 'import'].map((mode) => h('button.pill.pbtn', { type: 'button', 'data-p': mode, onclick: () => open(mode) }, t(`progress.${mode}`))),
    flash ? h('b.pmerged', { role: 'status' }, flash) : null);
  draw();
  const focus = () => {
    if (!st.mode) return false;
    (page.querySelector('.pyes') ?? page.querySelector('textarea:not([readonly]), .pcopy'))?.focus({ preventScroll: true });
    return true;
  };
  return { actions, focus };
}
