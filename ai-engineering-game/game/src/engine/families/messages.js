// messages: K4 (match by id), K5 (every call answered, no stray result), K6 (bad JSON args), K7 (id swap), K2 (system first).
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/messages.py (via `scan`, which also keeps the call for each defect).
import { mulberry32, pickInt } from '../rng.js';
import { authoredRules } from '../authored.js';

const validJson = (s) => {
  try {
    JSON.parse(s);
    return true;
  } catch {
    return false;
  }
};

function scan(msgs) {
  const defects = [];
  let open = new Map(); // id -> call, calls of the latest assistant message not yet answered

  const close = (at) => {
    // K5: a non-tool message arrives while calls are unanswered; the result belonged here
    for (const call of open.values()) defects.push({ index: at, defect: 'missing_result', call });
    open = new Map();
  };

  msgs.forEach((m, i) => {
    const role = m.role;
    if (role === 'tool') {
      const call = open.get(m.tool_call_id);
      open.delete(m.tool_call_id);
      if (call === undefined) {
        defects.push({ index: i, defect: 'unknown_call_id', id: m.tool_call_id });
      } else if (m.result_of !== 'error') {
        if (m.result_of !== call.name) defects.push({ index: i, defect: 'id_swap', call, shows: m.content }); // K7
        else if (!validJson(call.arguments)) defects.push({ index: i, defect: 'bad_arguments_not_reported', call }); // K6
      }
      return;
    }
    close(i);
    if (role === 'system' && i !== 0) defects.push({ index: i, defect: 'system_not_first' });
    if (role === 'assistant') for (const c of m.tool_calls ?? []) open.set(c.id, c);
  });
  close(msgs.length);
  defects.sort((a, b) => a.index - b.index); // stable: keeps detection order inside one index
  return defects;
}

export const isLinks = (c) => 'references' in c;
const linkKey = ({ from, to }) => `${from}\n${to}`;

// references: a reference links every mention of its entity that sits on the side its direction allows (either side when it has none).
function solveLinks(c) {
  return { links: c.references.flatMap((ref) => c.mentions
    .filter((m) => m.entity === ref.entity && (ref.direction === 'before' ? m.position < ref.position : ref.direction === 'after' ? m.position > ref.position : true))
    .map((m) => ({ from: ref.id, to: m.id }))) };
}

export const isPacket = (c) => c.mode === 'packet';
export const isState = (c) => isPacket(c) && 'updates' in c;
export const isProvenance = (c) => c.mode === 'provenance-links';
export const isObjectiveLinks = (c) => c.mode === 'objective-links';
export const isOffsetLinks = (c) => c.mode === 'offset-links';
export const isSharedLinks = (c) => c.mode === 'shared-links';
export const isWireReplies = (c) => c.mode === 'wire-replies';
const isV6Mode = (c) => isObjectiveLinks(c) || isOffsetLinks(c) || isSharedLinks(c) || isWireReplies(c);
const sortKeys = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const jsonSame = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const hasField = (fields, path) => {
  let cur = fields;
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur) || !(part in cur) || cur[part] === null) return false;
    cur = cur[part];
  }
  return true;
};
const orderOk = (sequence, order) => {
  let pos = -1;
  for (const step of order) {
    pos = sequence.indexOf(step, pos + 1);
    if (pos < 0) return false;
  }
  return true;
};
const isNumber = (v) => typeof v === 'number';

// state packets: each update merges into the state per key: "add" joins lists and sums numbers, anything else (the default) overwrites.
export const stateItems = (c) => c.updates.flatMap((u, i) => Object.keys(u).map((key) => ({ id: `${i}:${key}`, key, value: u[key], at: i })));
export function mergeState(c, modeOf) {
  const state = { ...(c.initialState ?? {}) };
  for (const u of c.updates) {
    for (const [key, val] of Object.entries(u)) {
      const cur = state[key];
      if (modeOf(u, key) === 'add' && key in state) {
        if (Array.isArray(cur) && Array.isArray(val)) state[key] = [...cur, ...val];
        else if (isNumber(cur) && isNumber(val)) state[key] = cur + val;
        else state[key] = val;
      } else state[key] = Array.isArray(val) ? [...val] : val;
    }
  }
  return state;
}

// packets: every defect a packet has against the case's field, attachment, order and destination rules; the budget one belongs to no packet.
function solvePackets(c) {
  const defects = [];
  for (const p of c.packets) {
    const fields = p.fields ?? {};
    const attach = new Set(p.attachments ?? []);
    let needFields = [...(c.requiredFields ?? [])];
    let needAttach = [...(c.requiredAttachments ?? [])];
    let order = [...(c.requiredOrder ?? [])];
    for (const cond of c.conditional ?? []) {
      if (Object.entries(cond.when ?? {}).every(([k, v]) => (k in p ? p[k] : fields[k]) === v)) {
        needFields.push(...(cond.requiredFields ?? []));
        needAttach.push(...(cond.requiredAttachments ?? []));
        if (cond.requiredOrder?.length) order = [...cond.requiredOrder];
      }
    }
    for (const f of needFields) if (!hasField(fields, f)) defects.push({ packet: p.id, defect: 'missing_field', target: f });
    for (const f of c.forbiddenFields ?? []) if (hasField(fields, f)) defects.push({ packet: p.id, defect: 'forbidden_field', target: f });
    for (const a of needAttach) if (!attach.has(a)) defects.push({ packet: p.id, defect: 'missing_attachment', target: a });
    if (order.length && !orderOk(p.sequence ?? [], order)) defects.push({ packet: p.id, defect: 'bad_order' });
    if (c.allowedDestinations && !c.allowedDestinations.includes(p.destination ?? null)) defects.push({ packet: p.id, defect: 'bad_destination' });
  }
  if (c.budget !== undefined && c.packets.reduce((n, p) => n + (p.tokens ?? 0), 0) > c.budget) defects.push({ packet: null, defect: 'over_budget' });
  return { ready: defects.length === 0, defects };
}

// provenance-links: a claim is stale when an anchor changed, is a stale claim, is evidence that no longer holds, or is unknown.
function solveProvenance(c) {
  const byId = new Map(c.claims.map((x) => [x.id, x]));
  const evidence = c.evidence ?? {};
  const changed = new Set(c.changed ?? []);
  const memo = new Map();
  const visiting = new Set();
  const stale = (id) => {
    if (memo.has(id)) return memo.get(id);
    if (visiting.has(id)) return true;
    visiting.add(id);
    const claim = byId.get(id);
    const expected = claim.expected ?? {};
    const out = (claim.anchors ?? []).some((a) => {
      if (changed.has(a)) return true;
      if (byId.has(a)) return stale(a);
      if (a in evidence) return evidence[a].valid === false || (a in expected && !jsonSame(evidence[a].value, expected[a]));
      return true;
    });
    visiting.delete(id);
    memo.set(id, out);
    return out;
  };
  return { valid: c.claims.filter((x) => !stale(x.id)).map((x) => x.id), stale: c.claims.filter((x) => stale(x.id)).map((x) => x.id) };
}

function solveObjectiveLinks(c) {
  const parent = new Map();
  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    let cur = x;
    while (parent.get(cur) !== cur) {
      parent.set(cur, parent.get(parent.get(cur)));
      cur = parent.get(cur);
    }
    return cur;
  };
  for (const group of c.same ?? []) {
    for (const other of group.slice(1)) parent.set(find(other), find(group[0]));
  }
  const held = Object.fromEntries(c.plates.map((p) => [p.id, p.objective]));
  const sound = c.links.filter((l) => find(held[l.from]) === find(held[l.to])).map((l) => l.id);
  const broken = c.links.filter((l) => !sound.includes(l.id)).map((l) => l.id);
  return { sound, broken, aligned: broken.length === 0 };
}

function solveOffsetLinks(c) {
  const { tokens, contextLength: t, start = 0, offset = 1 } = c;
  if (t < 1 || offset < 1) throw new Error('contextLength and offset must be positive');
  const valid = start >= 0 && start + t + offset <= tokens.length;
  const links = valid ? Array.from({ length: t }, (_, k) => [start + k, start + k + offset]) : [];
  return {
    valid,
    rawIds: t + offset,
    links,
    inputs: links.map(([a]) => tokens[a]),
    targets: links.map(([, b]) => tokens[b]),
  };
}

function solveSharedLinks(c) {
  const blocks = { ...c.blocks };
  const backing = Object.fromEntries(c.sockets.map((s) => [s.id, s.backing]));
  for (const u of c.updates) blocks[backing[u.socket]] += u.delta;
  const values = Object.fromEntries(c.sockets.map((s) => [s.id, blocks[s.backing]]));
  const by = new Map();
  for (const s of c.sockets) {
    if (!by.has(s.backing)) by.set(s.backing, []);
    by.get(s.backing).push(s.id);
  }
  const tied = [...by.values()].filter((g) => g.length > 1);
  return { values, tied, inSync: new Set(Object.values(values)).size === 1 };
}

function solveWireReplies(c) {
  const replies = [];
  const silent = [];
  for (const f of c.frames) {
    if (f.id === undefined || f.id === null) silent.push(f.ref);
    else replies.push({ id: f.id, to: f.ref });
  }
  return { replies, silent, sendsNothing: replies.length === 0 };
}

export function solve(c) {
  if (isState(c)) return { state: mergeState(c, (u, key) => c.reducers?.[key] ?? 'overwrite') };
  if (isPacket(c)) return solvePackets(c);
  if (isProvenance(c)) return solveProvenance(c);
  if (isObjectiveLinks(c)) return solveObjectiveLinks(c);
  if (isOffsetLinks(c)) return solveOffsetLinks(c);
  if (isSharedLinks(c)) return solveSharedLinks(c);
  if (isWireReplies(c)) return solveWireReplies(c);
  if (isLinks(c)) return solveLinks(c);
  const defects = scan(c.messages).map(({ index, defect }) => ({ index, defect }));
  return { ready: defects.length === 0, defects };
}

// The player's build: {order: original slip indexes in the order sent, wires: {originalIndex: callId}, pins: [positions in `order`; messages.length = the end gap]}.
export function applyBuild(c, build = {}) {
  const order = build.order ?? c.messages.map((_, i) => i);
  const wires = build.wires ?? {};
  return order.map((i) => {
    const m = c.messages[i];
    return m.role === 'tool' && wires[i] != null ? { ...m, tool_call_id: wires[i] } : m;
  });
}

// ok when the pins name exactly the defects the capsule still has when it is sent (a clean capsule with no pins is ready).
// What the bench sends: packets {hold: [packet id, or 'budget' for the whole bundle]}, state {merge: {'<update>:<key>': 'add'|'overwrite'}}, provenance {stale: [claim id]}.
export const heldOf = (answer) => answer.defects.map((d) => d.packet ?? 'budget');
export function placedState(c, build) {
  const merge = build.merge ?? {};
  const items = stateItems(c);
  return items.every(({ id }) => merge[id]) ? mergeState(c, (u, key) => merge[`${c.updates.indexOf(u)}:${key}`]) : null;
}
export function check(c, build = {}) {
  if (isV6Mode(c)) {
    const answer = solve(c);
    const fields = Object.fromEntries(Object.keys(answer).map((k) => [k, jsonSame(sortKeys(build[k]), sortKeys(answer[k]))]));
    let left = [];
    if (isObjectiveLinks(c)) left = c.links.filter((l) => (answer.sound.includes(l.id) ? !build.sound?.includes(l.id) || build.broken?.includes(l.id) : !build.broken?.includes(l.id) || build.sound?.includes(l.id))).map((l) => l.id);
    else if (isWireReplies(c)) left = c.frames.filter((f) => (f.id == null ? !build.silent?.includes(f.ref) || build.replies?.some((r) => r.to === f.ref) : !build.replies?.some((r) => r.to === f.ref && r.id === f.id) || build.silent?.includes(f.ref))).map((f) => f.ref);
    else if (isSharedLinks(c)) left = c.sockets.filter((s) => build.values?.[s.id] !== answer.values[s.id]).map((s) => s.id);
    else left = Object.keys(fields).filter((k) => !fields[k]);
    return { ok: Object.values(fields).every(Boolean) && !left.length, answer, fields, left };
  }
  if (isState(c)) {
    const answer = solve(c);
    const placed = placedState(c, build);
    return { ok: placed !== null && jsonSame(sortKeys(placed), sortKeys(answer.state)), answer, placed };
  }
  if (isPacket(c) || isProvenance(c)) {
    const answer = solve(c);
    const want = new Set(isPacket(c) ? heldOf(answer) : answer.stale);
    const got = new Set(build[isPacket(c) ? 'hold' : 'stale'] ?? []);
    // when the bench also sends the other list (`send` / `valid`), an item in neither list is wrong
    const rest = build[isPacket(c) ? 'send' : 'valid'];
    const everyone = isPacket(c) ? [...c.packets.map((p) => p.id), ...(c.budget === undefined ? [] : ['budget'])] : c.claims.map((x) => x.id);
    const loose = rest ? everyone.filter((id) => !got.has(id) && !rest.includes(id)) : [];
    return { ok: !loose.length && want.size === got.size && [...want].every((k) => got.has(k)), answer, wrong: { missing: [...want].filter((k) => !got.has(k)), extra: [...got].filter((k) => !want.has(k)), loose } };
  }
  if (isLinks(c)) {
    const answer = solveLinks(c);
    const want = new Set(answer.links.map(linkKey));
    const got = new Set((build.links ?? []).map(linkKey));
    return { ok: want.size === got.size && [...want].every((k) => got.has(k)), answer, wrong: { missing: answer.links.filter((l) => !got.has(linkKey(l))), extra: (build.links ?? []).filter((l) => !want.has(linkKey(l))) } };
  }
  const left = scan(applyBuild(c, build));
  const pinned = new Set(build.pins ?? []);
  const at = new Set(left.map((d) => d.index));
  const ok = pinned.size === at.size && [...pinned].every((i) => at.has(i));
  return { ok, answer: solve(c), left: left.map(({ index, defect }) => ({ index, defect })) };
}

// What the world does with the capsule as sent: observable effects only, never the verdict.
export function consequence(c, build = {}) {
  if (isLinks(c) || isPacket(c) || isProvenance(c) || isV6Mode(c)) return null;
  return scan(applyBuild(c, build)).map((d) => ({
    index: d.index,
    defect: d.defect,
    call: d.call?.name ?? null,
    id: d.id ?? d.call?.id ?? null,
    shows: d.shows ?? null,
  }));
}

const RULE_OF = {
  system_not_first: ['K2'],
  unknown_call_id: ['K5'],
  missing_result: ['K5'],
  id_swap: ['K7', 'K4'],
  bad_arguments_not_reported: ['K6'],
};

// `rules` maps K id -> {statement, ranges: [[from, to]...]} (greybox: game/data/greybox.json).
export function ruling(c, answer, rules) {
  let ids = authoredRules(c) ? c.rules : [...new Set(answer.defects.flatMap((d) => RULE_OF[d.defect]))];
  if (!ids.length) {
    const badArgs = c.messages.some((m) => (m.tool_calls ?? []).some((t) => !validJson(t.arguments)));
    ids = badArgs ? ['K6'] : ['K4', 'K5'];
  }
  const items = ids.map((id) => ({ id, ...rules[id] }));
  return {
    rules: ids,
    text: items.map((r) => r.statement).join(' '),
    lines: items.flatMap((r) => r.ranges),
    example: Boolean(c.synthetic || c.Note),
    items,
    misconception: items[0].misconception,
  };
}

const TOOLS = [
  { name: 'get_current_time', args: '{"timezone": "America/Vancouver"}', phrase: 'current time', result: '{"datetime": "2025-09-13T05:18:47"}' },
  { name: 'get_weather', args: '{"city": "Vancouver", "unit": "celsius"}', phrase: 'weather', result: '{"temperature": 13.2}' },
  { name: 'get_stock_price', args: '{"symbol": "ACME"}', phrase: 'ACME share price', result: '{"price": 41.7}' },
  { name: 'get_exchange_rate', args: '{"from": "USD", "to": "EUR"}', phrase: 'dollar to euro rate', result: '{"rate": 0.92}' },
];
const PLANTS = ['none', 'system_not_first', 'missing_result', 'unknown_call_id', 'id_swap', 'bad_arguments_not_reported'];
const ASK = 'Is this message list ready to send for the next model call? Name each defect and its index.';

// Same seed, same case. Varies what the family's `replay` names: the planted defect (or none), tool names, call ids, result order.
// Odd seeds are the concept's counter-case (the fix that won the first pass is the wrong move): a capsule that looks faulty and is ready
// (results out of order, arguments not valid JSON but the error already reported). Even seeds are a plain draw.
export function generate(seed, tag, variant, pool = []) {
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const r = mulberry32(seed);
  const authored = pool.filter(authoredRules);
  if (authored.length) return authored[pickInt(r, authored.length)];
  const counter = seed % 2 === 1 && variant !== 'retry';
  const toolsPool = [...TOOLS];
  const [a] = toolsPool.splice(pickInt(r, toolsPool.length), 1);
  const [b] = toolsPool.splice(pickInt(r, toolsPool.length), 1);
  const letters = () => Array.from({ length: 3 }, () => String.fromCharCode(97 + pickInt(r, 26))).join('');
  const ids = [`call_${letters()}${100 + pickInt(r, 900)}`, `call_${letters()}${100 + pickInt(r, 900)}`];
  const drawn = PLANTS[pickInt(r, PLANTS.length)];
  const plant = counter ? 'none' : drawn;
  const calls = [a, b].map((t, i) => ({ id: ids[i], name: t.name, arguments: t.args }));
  const tools = [a, b].map((t, i) => ({ role: 'tool', tool_call_id: ids[i], result_of: t.name, content: t.result }));
  if (counter || r() < 0.5) tools.reverse(); // K4: out-of-order results are fine
  const messages = [
    { role: 'system', content: 'You are a helpful assistant.' },
    { role: 'user', content: `What's the ${a.phrase} and the ${b.phrase}?` },
    { role: 'assistant', tool_calls: calls },
    ...tools,
  ];
  if (plant === 'system_not_first') [messages[0], messages[1]] = [messages[1], messages[0]];
  if (plant === 'missing_result') messages.pop();
  if (plant === 'unknown_call_id') messages[messages.length - 1] = { ...messages[messages.length - 1], tool_call_id: `call_xyz${100 + pickInt(r, 900)}` };
  if (plant === 'id_swap') {
    const [x, y] = [messages[3], messages[4]];
    messages[3] = { ...x, tool_call_id: y.tool_call_id };
    messages[4] = { ...y, tool_call_id: x.tool_call_id };
  }
  const broken = plant === 'bad_arguments_not_reported' || (plant === 'none' && (counter || r() < 0.5));
  if (broken) {
    calls[0].arguments = calls[0].arguments.replace(/"/g, ''); // not valid JSON
    if (plant === 'none') {
      const k = messages.findIndex((m) => m.role === 'tool' && m.tool_call_id === calls[0].id);
      messages[k] = { ...messages[k], result_of: 'error', content: '{"error": "Tool arguments must be valid JSON"}' };
    }
  }
  return {
    id: `messages-s${seed}${sfx ? `-${sfx}` : ''}`,
    tag: tag ?? 'messages',
    rules: ['K4', 'K5', 'K6', 'K7'],
    ask: ASK,
    synthetic: true,
    messages,
  };
}
