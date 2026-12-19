// The one sequence, points and room lamps. Pure: no DOM, no fetch, no storage (PLAN sections 4 and 8).
// `steps` = game/data/ch2/steps.json (83 steps in book order, each with `room`); `done` = array or Set of step ids;
// `save` = the Save object from save.js. Everything here is derived, nothing is stored (R31).
import { answerLength, MIN_ANSWER_LENGTH } from './answer.js';

const ids = (x) => (x instanceof Set ? x : new Set(x ?? []));

// Id of the first required step not done yet, or null when all are done.
export function nextRequired(steps, done) {
  const d = ids(done);
  return steps.find((s) => s.required && !d.has(s.step))?.step ?? null;
}

// First pass is linear: a step opens when every required step before it is done. A lab never blocks and
// opens with the step before it. A finished step stays open.
export function isOpen(steps, done, stepId) {
  const d = ids(done);
  let i = steps.findIndex((s) => s.step === stepId);
  if (i < 0) return false;
  if (d.has(stepId)) return true;
  while (i > 0 && steps[i].type === 'lab') i--; // labs in a row (S051, S052) follow the step before the first one
  return steps.slice(0, i).every((s) => !s.required || d.has(s.step));
}

export const roomOf = (steps, stepId) => steps.find((s) => s.step === stepId)?.room ?? null;

// A room lamp is lit when every required step of the room is done (labs never count).
export function roomLit(steps, done, roomId) {
  const d = ids(done);
  const need = steps.filter((s) => s.room === roomId && s.required);
  return need.length > 0 && need.every((s) => d.has(s.step));
}

// The chapter-complete achievement fires when all required steps (73) are done.
export const chapterComplete = (steps, done) => steps.every((s) => !s.required || ids(done).has(s.step));

// Reading, successful challenges and qualifying saved Exercises each count once. Labs award badges only.
export function points(steps, save) {
  const d = ids(save.done);
  let n = 0;
  for (const s of steps) {
    if (s.type === 'read' || s.type === 'challenge') n += d.has(s.step) ? 1 : 0;
    else if (s.type === 'question' && answerLength(save.answers?.[s.question]) >= MIN_ANSWER_LENGTH) n += 1;
  }
  return n;
}

// Badges: the lab steps the player marked "I ran it", in step order.
export function badges(steps, save) {
  const marked = ids(save.labs);
  return steps.filter((s) => s.type === 'lab' && marked.has(s.step)).map((s) => s.step);
}
