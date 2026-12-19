// The Clerk as a page mascot (after koboyo.com/page-mascot): two 3x3 sheets, nine head turns and nine expressions.
// The sheets are set in art.css (the page's CSP blocks style attributes); only background-position moves, through the CSSOM; the squash on a press is a CSS keyframe (art.css), never Element.animate.
// One shared state drives every `.mascot` on screen, so a re-render keeps where the Clerk looks and what she shows.
import { h } from './dom.js';

const DIRECTIONS = ['up-left', 'up', 'up-right', 'left', 'center', 'right', 'down-left', 'down', 'down-right'];
const REACTIONS = ['blink', 'heart', 'sparkle', 'surprised', 'wink', 'bashful', 'sleepy', 'dizzy', 'delighted'];
// Clockwise from the right, matching atan2 with y pointing down.
const CLOCKWISE = ['right', 'down-right', 'down', 'down-left', 'left', 'up-left', 'up', 'up-right'];
const SECTOR = (Math.PI * 2) / CLOCKWISE.length;
const HYSTERESIS = 0.12;
const DEAD_ZONE = 70;
const PAYOFFS = ['heart', 'sparkle', 'delighted'];
const DIZZY_AFTER = 4;
const DIZZY_WINDOW = 1600;

let direction = 'center';
let reaction = null;
let mood = null; // a ruling holds an expression until the next screen
let timers = [];
let squashSide = 'a';
let squashTimer = null;
let boops = { count: 0, at: 0 };
let sector = -1;
let pointer = null;
let listening = false;

// background-size 300% makes each cell a clean 0/50/100% step on both axes.
const pos = (i) => `${(i % 3) * 50}% ${Math.floor(i / 3) * 50}%`;
const all = () => document.querySelectorAll('.mascot');

function paint(el) {
  const face = reaction ?? mood;
  const [dir, rx] = el.children[0].children;
  dir.style.backgroundPosition = pos(DIRECTIONS.indexOf(direction));
  dir.style.opacity = face ? '0' : '1';
  rx.style.backgroundPosition = pos(REACTIONS.indexOf(face ?? 'blink'));
  rx.style.opacity = face ? '1' : '0';
  el.dataset.pose = face ?? direction;
}
const paintAll = () => all().forEach(paint);

function aim() {
  if (!pointer) return;
  const el = [...all()].find((m) => m.checkVisibility?.() ?? true);
  if (!el) return;
  const box = el.getBoundingClientRect();
  const dx = pointer.x - (box.left + box.width / 2);
  const dy = pointer.y - (box.top + box.height / 2);
  let next = direction;
  if (Math.hypot(dx, dy) < DEAD_ZONE) {
    sector = -1;
    next = 'center';
  } else {
    // Hold the current sector until the pointer is well past its edge.
    const angle = Math.atan2(dy, dx);
    const wrapped = Math.atan2(Math.sin(angle - sector * SECTOR), Math.cos(angle - sector * SECTOR));
    if (sector === -1 || Math.abs(wrapped) >= SECTOR / 2 + HYSTERESIS) {
      sector = (Math.round(angle / SECTOR) + CLOCKWISE.length) % CLOCKWISE.length;
      next = CLOCKWISE[sector];
    }
  }
  if (next !== direction) { direction = next; paintAll(); }
}

function listen() {
  if (listening) return;
  listening = true;
  // Touch follows the finger, then returns to center without blocking page gestures.
  let reset;
  function track(e) {
    if (!e.isPrimary) return;
    clearTimeout(reset);
    pointer = { x: e.clientX, y: e.clientY };
    aim();
  }
  function release(e) {
    if (!e.isPrimary || e.pointerType === 'mouse') return;
    clearTimeout(reset);
    reset = setTimeout(() => {
      pointer = null;
      sector = -1;
      direction = 'center';
      paintAll();
    }, 850);
  }
  addEventListener('pointerdown', track, { passive: true, capture: true });
  addEventListener('pointermove', track, { passive: true });
  addEventListener('pointerup', release, { passive: true, capture: true });
  addEventListener('pointercancel', release, { passive: true, capture: true });
  addEventListener('scroll', aim, { passive: true });
}

function show(face, steps) {
  timers.forEach(clearTimeout);
  timers = [];
  reaction = face;
  paintAll();
  for (const [ms, next] of steps) timers.push(setTimeout(() => { reaction = next; paintAll(); }, ms));
}

// A short squash on the root; two keyframe names alternate so a press during one restarts it.
function squash(root) {
  if (!root) return;
  squashSide = squashSide === 'a' ? 'b' : 'a';
  root.dataset.nod = squashSide;
  clearTimeout(squashTimer);
  squashTimer = setTimeout(() => { delete root.dataset.nod; }, 460);
}

// Every game press: a blink and a small squash. A ruling answers with a held face.
export function pressed(root, result) {
  mood = result ? (result.ok ? 'delighted' : 'surprised') : null;
  show('blink', [[140, null]]);
  squash(root);
}

// Clicking the Clerk herself: blink, then a happy face; four quick clicks make her dizzy.
function boop(root) {
  const now = Date.now();
  boops.count = now - boops.at < DIZZY_WINDOW ? boops.count + 1 : 1;
  boops.at = now;
  if (boops.count >= DIZZY_AFTER) {
    boops.count = 0;
    show('dizzy', [[1100, null]]);
  } else {
    show('blink', [[120, PAYOFFS[(boops.count - 1) % PAYOFFS.length]], [560, null]]);
  }
  squash(root);
}

export function clearMood() { mood = null; }

// `cls` keeps the old `.clerk` sizing and harness hooks; `onBoopRoot` is the element that carries data-nod.
export function mascot(root, { cls = 'clerk', actor = true } = {}) {
  listen();
  const el = h(`span.${cls}.mascot`, {
    'aria-hidden': 'true',
    'data-ga-art-actor': actor ? 'clerk' : null,
    onpointerdown: (e) => { e.stopPropagation(); boop(root); },
  }, h('span.mascot-squash', null, h('span.mascot-layer.mascot-dir'), h('span.mascot-layer.mascot-rx')));
  paint(el);
  return el;
}
