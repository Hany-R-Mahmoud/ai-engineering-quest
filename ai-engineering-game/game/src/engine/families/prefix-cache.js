// prefix-cache: K12 (reuse everything before the first changed token), K16 (KV work 1+2+..+N against N).
// K13, K14, K15 and K28 name causes (time stamp, tool order, window, tool placement); all act through K12.
// Pure, no DOM. `solve` is a line-by-line port of oracle/families/prefix_cache.py.
// Build (what the bench sends): strip cases {seam} = token offset of the scissors (a block boundary of the new strip, see `boundaries`);
// kv-work cases {withoutCache, withCache} = the two dials. What-if: `copy` = the altered new strip (blocks[]) or, for kv-work, a position count.
import { authoredDraw, authoredRules } from '../authored.js';
import { mulberry32, pickInt } from '../rng.js';
import { roundHalfUp } from '../num.js';

const sig = (b) => JSON.stringify([b.id, b.version, b.tokens]); // python compares the (id, version, tokens) tuple
const sum = (blocks) => blocks.reduce((s, b) => s + b.tokens, 0);
const isKv = (c) => 'positions' in c;
export const isRollback = (c) => c.mode === 'rollback';

// rollback: the cache keeps the committed prefix plus the drafts before the first rejected receipt; the rest is discarded.
export const accepted = (c) => (c.receipts.includes(false) ? c.receipts.indexOf(false) : c.receipts.length);
function fromCut(c, cut) {
  const cacheLength = c.prefixLength + cut;
  return { cacheLength, discardedTokens: c.receipts.length - cut, retainedBlocks: Math.ceil(cacheLength / (c.blockSize ?? 1)) };
}

export const isSpeculative = (c) => c.mode === 'speculative';
export const isSpanCoverage = (c) => c.mode === 'span-coverage';

// Exact fractions, as the oracle's Fraction(str(x)): a draw sitting on a ratio must compare the way the decimal reads.
function frac(x) {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(x));
  const digits = BigInt(m[2] + (m[3] ?? ''));
  const exp = Number(m[4] ?? 0) - (m[3]?.length ?? 0);
  const n = (m[1] ? -digits : digits) * (exp > 0 ? 10n ** BigInt(exp) : 1n);
  return { n, d: exp < 0 ? 10n ** BigInt(-exp) : 1n };
}
const F = {
  add: (a, b) => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d }),
  sub: (a, b) => ({ n: a.n * b.d - b.n * a.d, d: a.d * b.d }),
  mul: (a, b) => ({ n: a.n * b.n, d: a.d * b.d }),
  div: (a, b) => (b.n < 0n ? { n: -a.n * b.d, d: -a.d * b.n } : { n: a.n * b.d, d: a.d * b.n }),
  cmp: (a, b) => { const x = a.n * b.d; const y = b.n * a.d; return x < y ? -1 : x > y ? 1 : 0; },
};
const ZERO = { n: 0n, d: 1n };
const ONE = { n: 1n, d: 1n };

function sample(weights, draw) {
  const entries = Object.entries(weights).filter(([, w]) => F.cmp(w, ZERO) > 0);
  const target = F.mul(frac(draw), entries.reduce((s, [, w]) => F.add(s, w), ZERO));
  let cum = ZERO;
  let last = null;
  for (const [tok, w] of entries) {
    last = tok;
    cum = F.add(cum, w);
    if (F.cmp(cum, target) > 0) return tok;
  }
  return last;
}
const fracs = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, frac(v)]));

// speculative: a draft token is kept when the acceptance draw is under min(1, q/p); the first miss is replaced by a sample of the
// positive residual max(0, q - p). With every draft kept, the optional bonus row gives one more token.
function solveSpeculative(c) {
  const tokens = [];
  for (const [at, step] of c.steps.entries()) {
    const p = fracs(step.p);
    const q = fracs(step.q);
    const ratio = F.div(q[step.draft], p[step.draft]);
    if (F.cmp(frac(step.acceptDraw), F.cmp(ratio, ONE) < 0 ? ratio : ONE) < 0) {
      tokens.push(step.draft);
      continue;
    }
    const residual = Object.fromEntries(Object.entries(q).map(([k, v]) => { const d = F.sub(v, p[k] ?? ZERO); return [k, F.cmp(d, ZERO) > 0 ? d : ZERO]; }));
    const replacement = sample(residual, step.residualDraw);
    return { acceptedCount: tokens.length, rejectedAt: at, replacement, bonusToken: null, tokens: [...tokens, replacement] };
  }
  const bonusToken = c.bonus ? sample(fracs(c.bonus.q), c.bonus.draw) : null;
  return { acceptedCount: tokens.length, rejectedAt: null, replacement: null, bonusToken, tokens: bonusToken === null ? tokens : [...tokens, bonusToken] };
}

// The tokens the verifier could emit right after `cut` accepted drafts: the step's own row, or the bonus row after the last draft.
export const emitChoices = (c, cut) => Object.keys((c.steps[cut] ? c.steps[cut].q : c.bonus?.q) ?? {});

function solveSpanCoverage(c) {
  const hit = [];
  const miss = [];
  const reached = {};
  for (const q of c.queries) {
    const [g0, g1] = q.gold;
    const k = q.k ?? c.k;
    if (g0 >= g1 || q.returned.some(([a, b]) => a >= b) || k == null || k < 1) {
      throw new Error('spans must be non-empty and k positive');
    }
    reached[q.id] = q.returned.slice(0, k).flatMap(([a, b], i) => (a < g1 && g0 < b ? [i] : []));
    (reached[q.id].length ? hit : miss).push(q.id);
  }
  return { hit, miss, reached, recall: roundHalfUp(hit.length / c.queries.length, 4) };
}

export function solve(c) {
  if (isSpanCoverage(c)) return solveSpanCoverage(c);
  if (isSpeculative(c)) return solveSpeculative(c);
  if (isRollback(c)) return fromCut(c, accepted(c));
  if (isKv(c)) {
    const n = c.positions;
    return { withoutCache: (n * (n + 1)) / 2, withCache: n };
  }
  const prev = c.previous;
  const nxt = c.next;
  const shared = Math.min(prev.length, nxt.length);
  let first = 0;
  let broke = false;
  for (let i = 0; i < shared; i++) {
    if (sig(prev[i]) !== sig(nxt[i])) {
      broke = true;
      break;
    }
    first += prev[i].tokens;
  }
  if (!broke) first = sum(nxt.slice(0, shared)); // one list ended: everything before the shorter end matches
  const total = sum(nxt);
  const reused = first - (first % (c.blockSize ?? 1));
  return { firstChangeAtToken: first, reusedTokens: reused, recomputedTokens: total - reused, newRequestTokens: total };
}

// Token offsets of the block boundaries on the new strip: where the scissors can snap.
export const boundaries = (c) => c.next.reduce((a, b) => [...a, a.at(-1) + b.tokens], [0]);

// The numbers a seam gives (K12 applied to where the player cut).
function fromSeam(c, seam) {
  const total = sum(c.next);
  const reused = seam - (seam % (c.blockSize ?? 1));
  return { firstChangeAtToken: seam, reusedTokens: reused, recomputedTokens: total - reused, newRequestTokens: total };
}

// ok when the seam (or both dials) equal solve(c); `fields` says which numbers are right; `placed` is the player's own numbers (null: no valid seam).
export function check(c, build = {}) {
  const answer = solve(c);
  if (isSpanCoverage(c)) {
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const fields = {
      hit: same(build.hit, answer.hit),
      miss: same(build.miss, answer.miss),
      reached: Object.fromEntries(c.queries.map((q) => [q.id, same(build.reached?.[q.id], answer.reached[q.id])])),
      recall: build.recall === answer.recall,
    };
    const left = c.queries.filter((q) => !fields.reached[q.id] || build.hit?.includes(q.id) !== answer.hit.includes(q.id) || build.miss?.includes(q.id) !== answer.miss.includes(q.id)).map((q) => q.id);
    return { ok: fields.hit && fields.miss && fields.recall && !left.length, answer, fields, left };
  }
  if (isSpeculative(c)) {
    // The bench sends {cut: drafts kept, token: the verifier's extra token, null for none}.
    const ok = Number.isInteger(build.cut) && build.cut >= 0 && build.cut <= c.steps.length && build.token !== undefined;
    const tokens = ok ? [...c.steps.slice(0, build.cut).map((s) => s.draft), ...(build.token ? [build.token] : [])] : null;
    const fields = { acceptedCount: ok && build.cut === answer.acceptedCount, tokens: ok && JSON.stringify(tokens) === JSON.stringify(answer.tokens) };
    return { ok: fields.acceptedCount && fields.tokens, answer, fields, placed: ok ? { acceptedCount: build.cut, tokens } : null };
  }
  if (isRollback(c)) {
    const placed = Number.isInteger(build.cut) && build.cut >= 0 && build.cut <= c.receipts.length ? fromCut(c, build.cut) : null;
    const fields = Object.fromEntries(Object.keys(answer).map((k) => [k, placed?.[k] === answer[k]]));
    return { ok: Object.values(fields).every(Boolean), answer, fields, placed };
  }
  if (isKv(c)) {
    const fields = { withoutCache: build.withoutCache === answer.withoutCache, withCache: build.withCache === answer.withCache };
    return { ok: fields.withoutCache && fields.withCache, answer, fields };
  }
  const { seam } = build;
  const placed = Number.isInteger(seam) && seam >= 0 && seam <= sum(c.next) ? fromSeam(c, seam) : null;
  const fields = Object.fromEntries(Object.keys(answer).map((k) => [k, placed?.[k] === answer[k]]));
  return { ok: Object.values(fields).every(Boolean), answer, fields, placed };
}

const NEAR = 3; // concept: a kv-work what-if count must be at least three away from the real one
const validBlock = (b) => b && typeof b.id === 'string' && b.id && ['string', 'number'].includes(typeof b.version) && Number.isInteger(b.tokens) && b.tokens > 0;

// The case the what-if copy describes (null when the copy is not a strip of blocks, or not a position count).
export function applyBuild(c, build = {}) {
  if (build.copy === undefined) return c;
  if (isKv(c)) return Number.isInteger(build.copy) && build.copy >= 1 && build.copy <= 1e5 ? { ...c, positions: build.copy } : null;
  return Array.isArray(build.copy) && build.copy.length && build.copy.every(validBlock) ? { ...c, next: build.copy } : null;
}

// Why the what-if is refused (no lamp burns), or null: not a copy, the real state, or (kv-work) fewer than three positions away.
// Strip: a copy with the real strip's seam or reused count is refused too (E-07): the real strip itself, or any change after the first one
// (a later block's tokens or version), because the lane never shows the real seam or reused count (concept line 13).
// A copy with another seam always exists (cut at another block boundary), except when blockSize exceeds the whole strip (reused is 0 for every copy).
export function refusal(c, build = {}) {
  if (isSpeculative(c) || isRollback(c) || isSpanCoverage(c)) return null;
  const copy = applyBuild(c, build);
  if (!copy) return 'invalid';
  if (isKv(c)) return copy.positions === c.positions ? 'same' : Math.abs(copy.positions - c.positions) < NEAR ? 'near' : null;
  const [real, got] = [solve(c), solve(copy)];
  return real.firstChangeAtToken === got.firstChangeAtToken || real.reusedTokens === got.reusedTokens ? 'same' : null;
}

// What the world does with the what-if copy: the seam and the counts of the copy (never the real state's). Without a copy, a strip build
// with a seam returns the player's own numbers for that seam. null otherwise; {refused} when the lane refuses the copy.
export function consequence(c, build = {}) {
  if (isRollback(c) || isSpeculative(c) || isSpanCoverage(c)) return null;
  if (build.copy !== undefined) {
    const refused = refusal(c, build);
    if (refused) return { refused };
    const copy = applyBuild(c, build);
    const answer = solve(copy);
    if (isKv(c)) return { positions: copy.positions, ...answer };
    return { ...answer, matchedBlocks: boundaries(copy).filter((b) => b > 0 && b <= answer.firstChangeAtToken).length };
  }
  return isKv(c) ? null : check(c, build).placed ?? null;
}

// The K rule behind a case: K16 for kv-work, K28 for the tool-loading tag, otherwise by what the first changed block shows.
export function ruleOf(c) {
  if (isKv(c) || authoredRules(c)) return c.rules?.[0] ?? 'K16'; // an authored chapter names its own rule
  if (c.tag === 'tool-loading') return 'K28';
  const { previous: p, next: n } = c;
  const lead = p.findIndex((b, i) => !n[i] || sig(b) !== sig(n[i]));
  if (lead < 0) return /time/.test(n[p.length]?.id ?? '') ? 'K13' : 'K12'; // the old strip survives whole: something was appended
  const was = p[lead];
  const now = n[lead];
  if (!now) return 'K15'; // dropped from the end
  if (was.id === now.id) return /time/.test(was.id) ? 'K13' : 'K12'; // edited in place
  if (n.some((b) => b.id === was.id) && p.some((b) => b.id === now.id)) return 'K14'; // same blocks, new order
  return n.some((b) => b.id === was.id) ? 'K12' : 'K15'; // inserted, or the old block dropped
}

// Harness tags: follow = the right seam (or both dials); violate = the K rule's tempting mistake (seam after the first change, "only the
// changed block is recomputed"; kv-work N squared).
export function actionTags(c, build = {}) {
  if (isSpanCoverage(c)) return c.rules.map((id) => `${id}:${check(c, build).ok ? 'follow' : 'violate'}`);
  const rule = ruleOf(c);
  const r = check(c, build);
  if (r.ok) return [`${rule}:follow`];
  const mistake = isSpeculative(c) ? build.cut > r.answer.acceptedCount : isRollback(c) ? build.cut > accepted(c) : isKv(c) ? build.withoutCache === c.positions ** 2 : build.seam > r.answer.firstChangeAtToken;
  return mistake ? [`${rule}:violate`] : [];
}

// `rules` maps K id -> {statement, ranges: [[from, to]...]}.
export function ruling(c, answer, rules) {
  const lead = ruleOf(c); // the case's own rule first (S040: K28, not K12); the others follow in the case's order
  const ids = [lead, ...(c.rules ?? []).filter((r) => r !== lead)];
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

const ASK = 'The previous request is cached. How many tokens of the new request can be reused, and how many must be recomputed?';
const BASE = ['system-rules', 'tools', 'history-1', 'history-2'];
const KINDS = ['edit', 'reorder', 'drop', 'append'];
const WHERE = ['front', 'middle', 'end', 'none'];
const tok = (r) => 10 + pickInt(r, 4991); // 10 to 5,000

// Same seed, same case. Varies what the family's `replay` names: block sizes, which block changes (front, middle, end, none), and edit, reorder,
// drop or append. Odd seed = counter-case: the change is at the front (nothing reused) or there is none (all reused); tool-loading: an early
// insert that costs little, or an append after a long history. Even seed = a plain draw. kv-work (not named by `replay`): only N varies, odd
// seeds draw a large N where N squared tempts.
export function generate(seed, tag, variant, pool, lastDraw) {
  const authored = authoredDraw(pool ?? [], lastDraw, mulberry32(seed)); // an authored chapter plays its own cases
  if (authored) return authored;
  const sfx = variant ?? tag; // id suffix: a retry or review draw is named by its variant
  const r = mulberry32(seed);
  const id = `prefix-cache-s${seed}${sfx ? `-${sfx}` : ''}`;
  const odd = seed % 2 === 1 && variant !== 'retry';
  if (tag === 'kv-work') {
    const n = odd ? 50 + pickInt(r, 101) : 2 + pickInt(r, 149);
    return { id, tag, rules: pool?.[0]?.rules ?? ['K16'], ask: `Generating token by token up to position ${n}: how many position computations happen without any KV cache, and with it?`, synthetic: true, positions: n };
  }
  const user = () => ({ id: 'user-2', version: 1, tokens: tok(r) });
  let previous;
  let next;
  let story;
  let stampAt = -1; // index of the edited block, when a plain edit may turn out to be a time stamp (K13)
  if (tag === 'tool-loading') {
    const front = pickInt(r, 2) === 1;
    const history = odd ? (front ? 10 + pickInt(r, 51) : 3000 + pickInt(r, 2001)) : tok(r);
    previous = [{ id: 'system-rules', version: 1, tokens: tok(r) }, { id: 'tools', version: 1, tokens: tok(r) }, { id: 'history-1', version: 1, tokens: history }];
    if (front) {
      next = previous.map((b) => (b.id === 'tools' ? { ...b, version: 2, tokens: b.tokens + 100 + pickInt(r, 301) } : b));
      story = 'New tool definition added to the tools set at the start of the request';
    } else {
      next = [...previous, { id: 'tool-search-result', version: 1, tokens: 100 + pickInt(r, 401) }];
      story = 'New tool definition appended after the history';
    }
  } else {
    const n = 3 + pickInt(r, 2);
    previous = BASE.slice(0, n).map((bid) => ({ id: bid, version: 1, tokens: tok(r) }));
    const where = odd ? WHERE[pickInt(r, 2) * 3] : WHERE[pickInt(r, 4)]; // odd: front or none
    const kind = KINDS[pickInt(r, 4)];
    const at = { front: 0, middle: 1, end: n - 1 }[where];
    next = previous.map((b) => ({ ...b }));
    if (where !== 'none') {
      if (kind === 'edit') {
        next[at] = { ...next[at], version: 2 };
        stampAt = at;
      } else if (kind === 'reorder') [next[Math.min(at, n - 2)], next[Math.min(at, n - 2) + 1]] = [next[Math.min(at, n - 2) + 1], next[Math.min(at, n - 2)]];
      else if (kind === 'drop') next.splice(at, 1);
      else next.splice(where === 'end' ? n : at, 0, { id: 'note-1', version: 1, tokens: tok(r) });
    }
    story = where === 'none' ? 'Nothing in the old request changes' : `One ${kind} at the ${where} of the request`;
  }
  const c = { id, tag: tag ?? 'prefix', story, ask: ASK, blockSize: 1, synthetic: true, previous, next: [...next, user()] };
  // E-20: drawn after every other value (earlier draws keep their numbers). In 2 of 5 plain edits the edited block is a clock line, so ruleOf gives K13.
  if (stampAt >= 0 && r() < 0.4) {
    const stamp = (list) => list.map((b, i) => (i === stampAt ? { ...b, id: 'current-time' } : b));
    c.previous = stamp(c.previous);
    c.next = stamp(c.next);
    c.story = `${story}: the block holds the current time, so its version changes every request`;
  }
  c.rules = [...new Set(['K12', ruleOf(c)])];
  return c;
}
