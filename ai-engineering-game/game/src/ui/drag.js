// Drag and drop for every bench, from one helper. A dragged piece is the same move as tap-pick then tap-drop: it plays the plugin's own
// action ids through game.act, so the machine, the probe slip and keyboard play do not know a drag happened. Pointer events: mouse and touch share one path.
//
// One descriptor per family (the `drags` table in benches/index.js): { targets, sources?, pair? }
//   targets  selector of what a piece can be dropped on.
//   sources  extra selector of where a press can start a drag. A piece that can be picked up (`pick:*`, or the one already in hand) always can.
//   pair     (src, dst) -> [actionId, ...] | null, for controls that have no pick state (a tile, a jar, a handle stop): the ids are played in order.
// A pick source is picked up when the drag starts, so the targets light up as they do after a tap; the drop plays the target's own
// data-ga-action. A drag that ends on nothing puts the piece down (cancel). A press that never moves 8 px is a tap and the click handler plays it.
import { h } from './dom.js';

const MOVE = 8;
const PICK = '[data-ga-action^="pick:"],[aria-pressed="true"][data-ga-action="cancel"]';
export const sourcesOf = (desc) => (desc.sources ? `${PICK},${desc.sources}` : PICK);
export const isPick = (el) => /^(pick:|cancel$)/.test(el.dataset?.gaAction ?? '');

// After each render: tag the sources so drag.css can give them the grab cursor and touch-action: none.
export function markDrag(root, desc) {
  if (desc) root.querySelectorAll(sourcesOf(desc)).forEach((el) => { if (!el.disabled) el.setAttribute('data-drag-src', ''); });
}

export function initDrag({ root, game, drags, onDrag, signal }) {
  const options = { signal };
  let d = null; // { desc, src, x, y, id, ghost, picked }
  let hot = null;
  const lit = (el) => {
    if (el === hot) return;
    hot?.removeAttribute('data-drop-hot');
    hot = el;
    hot?.setAttribute('data-drop-hot', '');
  };
  const under = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest(d.desc.targets) ?? null;

  root.addEventListener('pointerdown', (e) => {
    const desc = drags[game.state.family];
    if (!desc || !e.isPrimary || e.button > 0 || game.state.phase !== 'bench') return;
    const src = e.target.closest?.(sourcesOf(desc));
    if (src && !src.disabled) d = { desc, src, x: e.clientX, y: e.clientY, id: e.pointerId, ghost: null, picked: false };
  }, options);
  document.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    if (!d.ghost) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) <= MOVE) return;
      const label = (d.src.textContent ?? '').trim().slice(0, 14) || '•';
      d.ghost = h('div.ghost', { 'aria-hidden': 'true' }, label);
      document.body.append(d.ghost);
      root.classList.add('dragging');
      if (/^pick:/.test(d.src.dataset.gaAction ?? '')) {
        root.setPointerCapture?.(d.id); // picking redraws the bench: keep the touch stream on a node that stays
        game.act(d.src.dataset.gaAction);
        d.picked = Boolean(game.state.held);
        if (!d.picked) return end(e, true);
      }
    }
    Object.assign(d.ghost.style, { left: `${e.clientX + 12}px`, top: `${e.clientY + 12}px` });
    const dst = under(e);
    lit(dst && !dst.disabled ? dst : null);
  }, options);
  const end = (e, cancelled) => {
    const x = d;
    if (!x || e.pointerId !== x.id) return;
    const dst = x.ghost && !cancelled ? under(e) : null;
    d = null;
    lit(null);
    if (!x.ghost) return; // a tap
    x.ghost.remove();
    root.classList.remove('dragging');
    onDrag?.();
    if (isPick(x.src)) {
      const id = dst?.dataset.gaAction;
      if (id) game.act(id);
      else if (game.state.held) game.act('cancel');
    } else {
      const ids = dst && x.desc.pair?.(x.src, dst);
      ids?.forEach((id) => game.act(id));
    }
  };
  document.addEventListener('pointerup', (e) => end(e, false), options);
  document.addEventListener('pointercancel', (e) => end(e, true), options);
  signal?.addEventListener('abort', () => {
    if (d && root.hasPointerCapture?.(d.id)) root.releasePointerCapture(d.id);
    d?.ghost?.remove();
    d = null;
    lit(null);
    root.classList.remove('dragging');
  }, { once: true });
}
