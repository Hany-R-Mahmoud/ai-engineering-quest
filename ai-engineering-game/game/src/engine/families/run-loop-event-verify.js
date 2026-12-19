// run-loop, mode "event-verify": a durable run replayed event by event. Pure, no DOM; `solve` ports _event_verify in oracle/families/run_loop.py.
// Case: initialState, hasCheckpointer, hasInterrupt, events [{id, kind: step|checkpoint|crash|interrupt|resume|verify, ...}].
// A step merges its updates (and saves a checkpoint when asked and a checkpointer exists); a crash restores the last checkpoint, or the
// initial state without one; an unresumed interrupt pauses the run; a verify compares the state with what it expects.
// Build (what the bench sends): {stoppedAt: event id | 'none', state: {key: value}, unset: [keys the run never writes], checkpoints, recovered: true|false|null, verified: bool}; an unset field is absent.
export const isEventVerify = (c) => c?.mode === 'event-verify';
export const FIELDS = ['stoppedAt', 'state', 'checkpoints', 'recovered', 'verified', 'outcome'];

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

export function solve(c) {
  const initial = { ...(c.initialState ?? {}) };
  let state = { ...initial };
  const hasCp = c.hasCheckpointer ?? true;
  const hasInt = c.hasInterrupt ?? true;
  let checkpoint = null;
  let checkpoints = 0;
  let recovered = null;
  let verified = true;
  let stoppedAt = null;
  let outcome = 'completed';
  for (const [idx, ev] of c.events.entries()) {
    const id = ev.id ?? String(idx);
    if (ev.kind === 'step') {
      state = { ...state, ...(ev.updates ?? {}) };
      if (ev.checkpoint && hasCp) {
        checkpoint = { ...state };
        checkpoints += 1;
      }
    } else if (ev.kind === 'checkpoint') {
      if (hasCp) {
        checkpoint = { ...state };
        checkpoints += 1;
      }
    } else if (ev.kind === 'crash') {
      recovered = hasCp && checkpoint !== null;
      state = recovered ? { ...checkpoint } : { ...initial };
    } else if (ev.kind === 'interrupt') {
      if (hasInt) {
        if (!ev.resumed) {
          stoppedAt = id;
          outcome = 'interrupted';
          break;
        }
        state = { ...state, ...(ev.updates ?? {}) };
      }
    } else if (ev.kind === 'resume') {
      state = { ...state, ...(ev.updates ?? {}) };
    } else if (ev.kind === 'verify') {
      const expect = Object.entries(ev.expect ?? {});
      let ok = (ev.passed ?? true) && expect.every(([k, v]) => same(state[k], v));
      if (ev.observed !== undefined && ev.observed !== null) ok = ok && expect.every(([k, v]) => same(ev.observed[k], v));
      if (!ok) {
        verified = false;
        if (ev.stopOnFail ?? true) {
          stoppedAt = id;
          outcome = 'verify_failed';
          break;
        }
      } else if (ev.stopOnPass) {
        stoppedAt = id;
        outcome = 'verified';
        break;
      }
    } else throw new Error(`Unknown event-verify kind: ${ev.kind}`);
  }
  return { outcome, stoppedAt, state, checkpoints, recovered, verified };
}

// The state keys the player has to set: everything the run can touch.
export const stateKeys = (c) => [...new Set([...Object.keys(c.initialState ?? {}), ...c.events.flatMap((e) => Object.keys(e.updates ?? {}))])];

// The run ends where the player's stop is: an interrupt pauses it, a verify ends it as failed or passed (by the placed `verified`), no stop completes it.
function placedOutcome(c, build) {
  if (build.stoppedAt === 'none') return 'completed';
  const ev = c.events.find((e) => (e.id) === build.stoppedAt);
  if (!ev) return undefined;
  if (ev.kind === 'interrupt') return 'interrupted';
  return build.verified === undefined ? undefined : build.verified ? 'verified' : 'verify_failed';
}

// ok when every placed field equals solve(c); `fields` says which are right (a field left unset is wrong).
export function check(c, build = {}) {
  const answer = solve(c);
  const placed = {
    stoppedAt: build.stoppedAt === 'none' ? null : build.stoppedAt,
    // a key the run never writes has no value: the player says so with `unset`, so a missing key is an answer, not an omission
    state: build.state && stateKeys(c).every((k) => k in build.state || build.unset?.includes(k)) ? build.state : undefined,
    checkpoints: build.checkpoints,
    recovered: build.recovered,
    verified: build.verified,
    outcome: placedOutcome(c, build),
  };
  const fields = Object.fromEntries(FIELDS.map((f) => [f, placed[f] !== undefined && same(f === 'state' ? sorted(placed[f]) : placed[f], f === 'state' ? sorted(answer[f]) : answer[f])]));
  return { ok: FIELDS.every((f) => fields[f]), answer, fields, placed };
}
