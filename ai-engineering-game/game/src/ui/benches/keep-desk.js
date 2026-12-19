// Every action redraws the desk, so a bench with a long capsule keeps its scroll position and puts focus back on the same control.
// `capSel` is the capsule's selector, `attr` the data attribute that names its controls (without "data-").
export function keepDesk(capSel, attr) {
  const keep = { id: null, cap: 0, focus: null, wired: false };
  return (root, game) => {
    const s = game.state;
    const cap = root.querySelector(capSel);
    if (!cap || s.phase !== 'bench') return;
    if (!keep.wired) {
      keep.wired = true;
      document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.(`${capSel} [data-${attr}]`)?.dataset[attr] ?? null; });
    }
    if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null });
    cap.scrollTop = keep.cap;
    cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
    if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-${attr}="${keep.focus}"]`)?.focus({ preventScroll: true });
  };
}
