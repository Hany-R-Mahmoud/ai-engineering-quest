// run-loop, mode "act-verify": act, then check the world before the next step. Pure, no DOM; `solve` ports oracle/families/run_loop_act_verify.py.
// Each object is in phase start, held or done. "take" moves start to held, "put" moves held to done. A listed fault makes that object's nth take fail.
// open_loop: take and put for each object once, never reading the state. verify_each: after every call read the state, run the first step that can run
// now, and end with one closing check call (at most four calls per object). A signal in STOPS after call k ends the run at once, with no closing check.
// Generic: nothing here names a chapter. Build (what the bench sends): {completed, calls, stoppedBy: null|signal, final: {id: phase}}; an unset field is absent.
export const isActVerify = (c) => c?.mode === 'act-verify';
export const STOPS = ['emergency_stop', 'out_of_bounds', 'unconfirmed_state'];
export const PHASES = ['start', 'held', 'done'];
export const STRATEGIES = ['open_loop', 'verify_each'];

export function solve(c) {
  const ids = c.objects.map((o) => o.id);
  if (new Set(ids).size !== ids.length || !STRATEGIES.includes(c.strategy)) throw new Error('Object IDs must be unique and strategy known');
  const phase = Object.fromEntries(ids.map((id) => [id, 'start']));
  const attempts = Object.fromEntries(ids.map((id) => [id, 0]));
  const faults = new Set(c.faults.map((f) => `${f.object}:${f.attempt}`));
  const stops = new Map(c.signals.filter((s) => STOPS.includes(s.signal)).map((s) => [s.after, s.signal]));
  let calls = 0;
  let stopped = null;

  const act = (kind, obj) => {
    calls += 1;
    if (kind === 'take' && phase[obj] === 'start') {
      attempts[obj] += 1;
      if (!faults.has(`${obj}:${attempts[obj]}`)) phase[obj] = 'held';
    } else if (kind === 'put' && phase[obj] === 'held') phase[obj] = 'done';
    stopped = stops.get(calls) ?? null;
    return stopped === null;
  };

  if (c.strategy === 'open_loop') {
    for (const obj of ids) if (!(act('take', obj) && act('put', obj))) break;
  } else {
    const limit = 4 * ids.length;
    while (stopped === null && calls < limit) {
      const todo = ids.find((o) => phase[o] !== 'done');
      if (todo === undefined) {
        calls += 1; // the closing check call
        break;
      }
      act(phase[todo] === 'start' ? 'take' : 'put', todo);
    }
  }
  return { completed: stopped === null && Object.values(phase).every((p) => p === 'done'), calls, stoppedBy: stopped, final: phase };
}

const FIELDS = ['completed', 'calls', 'stoppedBy'];

// ok when every field and every object's end state equals solve(c). `fields` says which are right (a field left unset is wrong).
// `stoppedBy` is null for "nothing stops the run", so the bench stores null only once the player chose it (an unset field is absent).
export function check(c, build = {}) {
  const answer = solve(c);
  const fields = Object.fromEntries(FIELDS.map((f) => [f, Object.hasOwn(build, f) && build[f] === answer[f]]));
  fields.final = c.objects.every(({ id }) => build.final?.[id] === answer.final[id]);
  return { ok: Object.values(fields).every(Boolean), answer, fields, wrongObjects: c.objects.map(({ id }) => id).filter((id) => build.final?.[id] !== answer.final[id]) };
}
