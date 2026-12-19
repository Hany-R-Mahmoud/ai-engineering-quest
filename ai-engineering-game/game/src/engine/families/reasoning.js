// reasoning: K21 (template roles), K22 (reasoning passed back per protocol), K23 (prefix-bound thinking blocks, trims).
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/reasoning.py.
// Three kinds of case, told apart by keys as in the oracle (`kindOf`): passback (`protocol`), edit (`change`), trim (`removed`).
// Builds: passback {outcome: the door}; edit {invalidated: ['T3', ...], result: the door}; trim {allowed: the tray}.
// Any build may carry the what-if `copy`: passback an overlay of that protocol's menu fields, edit {change: pin}, trim {removed: ['T1', ...]}.
import { mulberry32, pickInt } from '../rng.js';

function passback(c) {
  const p = c.protocol;
  if (p === 'deepseek-thinking') {
    if (!c.requestHasTools) return 'ignored_by_service'; // K22: without tools the service ignores reasoning
    // with tools it needs the complete history, replies without tool calls included
    return c.reasoningPassedBack === 'full' ? 'ok' : 'error_400';
  }
  if (p === 'glm-preserved-thinking') {
    // shortcut (oracle): only clear_thinking false is described; true is treated as no constraint
    if (c.clearThinking === false && c.reasoningPassedBack !== 'full_in_order') return 'breaks_protocol';
    return 'ok';
  }
  if (p === 'claude-thinking') return c.blocksStoredWithSignature ? 'ok' : 'breaks_protocol';
  if (p === 'qwen3-template') return c.toolResultSentAs === 'tool' ? 'read_as_tool_feedback' : 'may_be_read_as_new_query'; // K21
  throw new Error(`unknown protocol ${p}`);
}

const sizeOf = (text, re) => Number(re.exec(text)[1]);

function binding(c) {
  const n = sizeOf(c.layout, /m1\.\.m(\d+)/);
  const blocks = Array.from({ length: n }, (_, i) => `T${i + 1}`);
  const ch = c.change;
  let bad;
  if (ch === 'system' || ch === 'tools') {
    bad = blocks; // the whole check scope of every block changed
  } else if (ch === 'append') {
    bad = [];
  } else {
    // "m<k>": block Tk follows message mk, so Tk and every later block are invalid
    const k = Number(ch.slice(1));
    if (!Number.isInteger(k)) throw new Error(`unknown change ${ch}`);
    bad = blocks.filter((_, i) => i + 1 >= k);
  }
  if (!bad.length) return { invalidated: [], result: 'ok' };
  return { invalidated: bad, result: c.prefixMismatchBehavior === 'error' ? 'error_400' : 'discard_invalidated_and_continue' };
}

function trim(c) {
  const n = sizeOf(c.ask, /T1\.\.T(\d+)/);
  const gone = new Set(c.removed.map((t) => Number(t.slice(1))));
  const kept = Array.from({ length: n }, (_, i) => i + 1).filter((i) => !gone.has(i));
  if (!kept.length || kept[kept.length - 1] - kept[0] + 1 === kept.length) return { allowed: true, why: 'kept blocks stay one unbroken run' };
  return { allowed: false, why: 'a gap in the middle affects later blocks' };
}

export const kindOf = (c) => ('protocol' in c ? 'passback' : 'change' in c ? 'edit' : 'trim');

export function solve(c) {
  const kind = kindOf(c);
  if (kind === 'passback') return { outcome: passback(c) };
  return kind === 'edit' ? binding(c) : trim(c);
}

// What the passback what-if may change per protocol (concept: a menu holds only moves that protocol's case data has).
const MENU = {
  'deepseek-thinking': { requestHasTools: [true, false], reasoningPassedBack: ['full', 'missing', 'only_for_replies_with_tool_calls'] },
  'glm-preserved-thinking': { clearThinking: [true, false], reasoningPassedBack: ['full_in_order', 'full_reordered'] },
  'claude-thinking': { blocksStoredWithSignature: [true, false] },
  'qwen3-template': { toolResultSentAs: ['tool', 'user'] },
};
export const menuOf = (c) => MENU[c.protocol] ?? null;

// Edit pins the rack offers, and the block names T1..Tn of an edit or trim case.
const blockCount = (c) => (kindOf(c) === 'trim' ? sizeOf(c.ask, /T1\.\.T(\d+)/) : sizeOf(c.layout, /m1\.\.m(\d+)/));
export const pinsOf = (c) => ['system', 'tools', ...Array.from({ length: blockCount(c) }, (_, i) => `m${i + 1}`), 'append'];
const isBlock = (c, t) => typeof t === 'string' && /^T[1-9]\d*$/.test(t) && Number(t.slice(1)) <= blockCount(c);
const removedSet = (c, removed) => [...new Set(removed)].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));

// The case the build describes: the real case, or the what-if copy laid over it (null: the copy is not a move this case has).
export function applyBuild(c, build = {}) {
  const copy = build.copy;
  if (copy === undefined) return c;
  if (copy === null || typeof copy !== 'object' || Array.isArray(copy)) return null;
  const keys = Object.keys(copy);
  const kind = kindOf(c);
  if (kind === 'passback') {
    const menu = menuOf(c);
    if (!menu || !keys.every((k) => Object.hasOwn(menu, k) && menu[k].includes(copy[k]))) return null;
    return { ...c, ...copy };
  }
  if (kind === 'edit') return keys.every((k) => k === 'change') && (keys.length === 0 || pinsOf(c).includes(copy.change)) ? { ...c, ...copy } : null;
  if (!keys.every((k) => k === 'removed')) return null;
  if (!keys.length) return c;
  return Array.isArray(copy.removed) && copy.removed.every((t) => isBlock(c, t)) ? { ...c, removed: removedSet(c, copy.removed) } : null;
}

// Why the what-if is refused (no lamp burns), or null: 'invalid' (not a move this case has), 'same' (the copy solves to the real answer).
// Outcomes are compared, not inputs (E-04): a different pin or menu move that ends in the real door, cracks or tray would show the key.
// No near-copy limit: these benches are not numeric. A copy with another answer always exists: every menu move has a partner (passback),
// `append` / `system` / `m<k>` differ in cracks (edit), a middle cut against a run flips the tray (trim).
export function refusal(c, build = {}) {
  const copy = applyBuild(c, build);
  if (!copy) return 'invalid';
  return JSON.stringify(solve(copy)) === JSON.stringify(solve(c)) ? 'same' : null;
}

const sameSet = (a, b) => Array.isArray(a) && Array.isArray(b) && JSON.stringify([...new Set(a)].sort()) === JSON.stringify([...new Set(b)].sort());

// ok when the placed door (passback), the cracked blocks and door (edit) or the tray (trim) equal solve(c).
// `fields` says which parts are right; a part left unset is wrong (an edit that cracks nothing sends `invalidated: []`).
export function check(c, build = {}) {
  const answer = solve(c);
  const kind = kindOf(c);
  const fields =
    kind === 'passback'
      ? { outcome: build.outcome === answer.outcome }
      : kind === 'edit'
        ? { invalidated: sameSet(build.invalidated, answer.invalidated), result: build.result === answer.result }
        : { allowed: build.allowed === answer.allowed };
  return { ok: Object.values(fields).every(Boolean), answer, fields };
}

// What the world does with the what-if copy: the copy's door, cracks or tray as K21 to K23 give them, never the real case's answer.
// null when the build has no copy (a wrong commit is answered by the ruling); {refused} when the lane refuses it.
export function consequence(c, build = {}) {
  if (build.copy === undefined) return null;
  const refused = refusal(c, build);
  if (refused) return { refused };
  const copy = applyBuild(c, build);
  const answer = solve(copy);
  const kind = kindOf(copy);
  if (kind === 'passback') return { outcome: answer.outcome };
  if (kind === 'edit') return { change: copy.change, invalidated: answer.invalidated, result: answer.result };
  const gone = new Set(copy.removed);
  const kept = Array.from({ length: blockCount(copy) }, (_, i) => `T${i + 1}`).filter((t) => !gone.has(t));
  return { removed: copy.removed, kept, allowed: answer.allowed };
}

// Harness tags for the build as placed. Follow = the right build. Violate = the rule's tempting mistake:
// K22 a capsule waved through the gate when the key is not ok (dropping or adding reasoning is safe); K21 the tool bell for a role sent as user;
// K23 an edit that cracks fewer blocks than the key (an old message edit is local) or a middle cut accepted (a harmless trim).
export function actionTags(c, build = {}) {
  const key = solve(c);
  const kind = kindOf(c);
  const id = c.protocol === 'qwen3-template' ? 'K21' : kind === 'passback' ? 'K22' : 'K23';
  if (check(c, build).ok) return [`${id}:follow`];
  const violate =
    kind === 'passback'
      ? build.outcome === (id === 'K21' ? 'read_as_tool_feedback' : 'ok')
      : kind === 'edit'
        ? Array.isArray(build.invalidated) && key.invalidated.some((b) => !build.invalidated.includes(b))
        : key.allowed === false && build.allowed === true;
  return violate ? [`${id}:violate`] : [];
}

// `rules` maps K id -> {statement, ranges: [[from, to]...]} (greybox: game/data/greybox.json): K21 L509-534, K22 L523-532, K23 L602-606.
export function ruling(c, answer, rules) {
  const listed = c.rules?.length ? c.rules : { passback: ['K21', 'K22'], edit: ['K23'], trim: ['K23'] }[kindOf(c)];
  const lead = kindOf(c) === 'passback' ? (c.protocol === 'qwen3-template' ? 'K21' : 'K22') : null; // E-09: the protocol's own rule first (data lists K21 first for all)
  const ids = listed.includes(lead) ? [lead, ...listed.filter((id) => id !== lead)] : listed;
  const items = ids.map((id) => ({ id, ...rules[id] }));
  return {
    rules: ids,
    text: items.map((r) => r.statement).join(' '),
    lines: items.flatMap((r) => r.ranges),
    example: Boolean(c.synthetic || c.Note),
    items,
  };
}

const pick = (r, list) => list[pickInt(r, list.length)];
const PASSBACK_ASK = 'What happens with the next request?';
const EDIT_ASK = 'Which thinking blocks are invalidated, and what does the service do?';
const LAYOUT = 'system, tools, then messages m1..m5; thinking block Ti follows message mi';
const BLOCKS = 5;
const DEEPSEEK_BACK = MENU['deepseek-thinking'].reasoningPassedBack;

function genPassback(r, odd) {
  // Counter-case (odd): a request with no tools, where the reasoning is ignored and the door is the bin, not the gate (K22).
  if (odd) return { protocol: 'deepseek-thinking', requestHasTools: false, reasoningPassedBack: pick(r, DEEPSEEK_BACK) };
  const protocol = pick(r, Object.keys(MENU));
  if (protocol === 'deepseek-thinking') return { protocol, requestHasTools: r() < 0.5, reasoningPassedBack: pick(r, DEEPSEEK_BACK) };
  if (protocol === 'glm-preserved-thinking') return { protocol, clearThinking: false, reasoningPassedBack: pick(r, MENU[protocol].reasoningPassedBack) };
  if (protocol === 'claude-thinking') return { protocol, blocksStoredWithSignature: r() < 0.5 };
  return { protocol, toolResultSentAs: pick(r, MENU[protocol].toolResultSentAs) };
}

function genBinding(r, odd) {
  const isEdit = r() < 0.5;
  const prefixMismatchBehavior = pick(r, ['error', 'discard']);
  const blocks = Array.from({ length: BLOCKS }, (_, i) => `T${i + 1}`);
  const trimCase = (removed) => ({ ask: `Is this trim of thinking blocks T1..T${BLOCKS} allowed?`, removed });
  if (odd) {
    // Counter-case (odd): an edit at the end loses nothing, or a cut from the start keeps one unbroken run; both are allowed.
    if (isEdit) return { ask: EDIT_ASK, layout: LAYOUT, change: 'append', prefixMismatchBehavior };
    return trimCase(blocks.slice(0, 1 + pickInt(r, BLOCKS)));
  }
  if (isEdit) return { ask: EDIT_ASK, layout: LAYOUT, change: pick(r, ['system', 'tools', 'append', ...blocks.map((_, i) => `m${i + 1}`)]), prefixMismatchBehavior };
  return trimCase(blocks.filter(() => r() < 0.5));
}

// Same seed, same case. Varies what the family's `replay` names: protocol, tools present, what is passed back, the edited position, the trimmed blocks.
// Odd seed = the concept's counter-case (never on a 'retry' draw); even seed = a plain draw. Tags: 'passback' (default) or 'prefix-binding'.
export function generate(seed, tag, variant) {
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const odd = seed % 2 === 1 && variant !== 'retry'; // counter-case: an odd seed, never on a retry draw
  const r = mulberry32(seed);
  const family = ['passback', 'prefix-binding'].includes(tag) ? tag : 'passback'; // an unknown or missing kind draws the default
  const body = family === 'passback' ? genPassback(r, odd) : genBinding(r, odd);
  const { ask, ...rest } = body;
  return {
    id: `reasoning-s${seed}${sfx ? `-${sfx}` : ''}`,
    tag: family,
    rules: family === 'passback' ? (body.protocol === 'qwen3-template' ? ['K21', 'K22'] : ['K22', 'K21']) : ['K23'], // the protocol's own rule leads
    ask: ask ?? PASSBACK_ASK,
    synthetic: true,
    ...rest,
  };
}
