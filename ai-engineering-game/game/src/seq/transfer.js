// Transfer code (D11, PLAN section 4): AE1-<base64url(canonical JSON, no padding)>-<crc32 hex8>. Pure: no DOM, no storage.
// Only `v`, `done`, `best` and `answers` travel; seals, reads, reviews, labs and the resume point stay on the device (data/expected/transfer-code.json).
import { blankChapterSave, isChapterId } from '../save.js';

const PREFIX = 'AE1-';
const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0'); // unsigned, 8 lowercase hex, zero-padded
};

// Sorted keys at every level, no spaces. Built as a string, so integer-like keys keep their sorted place.
// shortcut: keys sort by UTF-16 unit, the same order as code points for the ASCII ids the game uses; revisit if a key ever holds an astral character.
const canon = (x) => (Array.isArray(x)
  ? `[${x.map(canon).join(',')}]`
  : x && typeof x === 'object'
    ? `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canon(x[k])}`).join(',')}}`
    : JSON.stringify(x));

const toB64u = (bytes) => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b); // bytes, never text: the text went through TextEncoder first
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));

const progress = ({ done, best, answers }) => ({ done, best, answers });
function encodePayload(prefix, payload) {
  const bytes = new TextEncoder().encode(canon(payload));
  return `${prefix}${toB64u(bytes)}-${crc32(bytes)}`;
}

const strings = (a) => Array.isArray(a) && a.every((x) => typeof x === 'string');
const mapOf = (m, ok) => m && typeof m === 'object' && !Array.isArray(m) && Object.values(m).every(ok);
// Validate the transfer shape independently of the chapter content installed on this device.
const chapterShaped = (p) => p && typeof p === 'object' && !Array.isArray(p) && strings(p.done) && mapOf(p.best, Number.isInteger) && mapOf(p.answers, (x) => typeof x === 'string');
const bookShaped = (p) => p?.v === 2 && mapOf(p.chapters, chapterShaped) && Object.keys(p.chapters).every(isChapterId);

const MAX_CODE = 16 * 1024 * 1024;

// Objects come out with no prototype, so a `__proto__` key in a pasted code is plain data.
const bare = (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.assign(Object.create(null), v) : v);

// {ok: true, data} or {ok: false, error: 'prefix' | 'encoding' | 'checksum' | 'shape'}
function decodePayload(text, prefix, validate) {
  if (!text.startsWith(prefix)) return { ok: false, error: 'prefix' };
  if (text.length > MAX_CODE) return { ok: false, error: 'encoding' }; // refuse huge pastes before any parsing
  const rest = text.slice(prefix.length);
  const cut = rest.lastIndexOf('-'); // base64url may hold "-", so the checksum is what follows the last one
  const body = rest.slice(0, cut);
  const crc = rest.slice(cut + 1);
  if (cut < 0 || !/^[0-9a-f]{8}$/.test(crc) || !/^[A-Za-z0-9_-]+$/.test(body)) return { ok: false, error: 'encoding' };
  let bytes;
  let data;
  try {
    bytes = fromB64u(body);
  } catch {
    return { ok: false, error: 'encoding' };
  }
  if (crc32(bytes) !== crc) return { ok: false, error: 'checksum' };
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes), bare);
  } catch {
    return { ok: false, error: 'encoding' };
  }
  return validate(data) ? { ok: true, data } : { ok: false, error: 'shape' };
}

export function encodeBook(book) {
  const chapters = Object.fromEntries(Object.entries(book.chapters).map(([id, save]) => [id, progress(save)]));
  return encodePayload(PREFIX, { v: 2, chapters });
}

export function decodeBook(code) {
  return decodePayload(String(code ?? '').trim(), PREFIX, bookShaped);
}

const len = (s) => [...s].length; // code points, not UTF-16 units

// Union of done (sorted); highest best per family; the longer answer per question by code points, a tie keeps this device's (`local`).
function merge(local, incoming) {
  const best = Object.assign(Object.create(null), local.best);
  for (const [f, n] of Object.entries(incoming.best)) best[f] = Math.max(best[f] ?? n, n);
  const answers = Object.assign(Object.create(null), local.answers);
  for (const [q, text] of Object.entries(incoming.answers)) if (len(text) > len(answers[q] ?? '')) answers[q] = text;
  return { v: 1, done: [...new Set([...local.done, ...incoming.done])].sort(), best, answers };
}

export function mergeBook(local, payload) {
  if (!bookShaped(payload)) throw new TypeError('Invalid book transfer payload');
  const chapters = { ...local.chapters };
  for (const [id, incoming] of Object.entries(payload.chapters)) {
    const current = Object.hasOwn(chapters, id) ? chapters[id] : blankChapterSave();
    const merged = merge(current, incoming);
    for (const [q, answer] of Object.entries(incoming.answers)) {
      if (!Object.hasOwn(merged.answers, q)) merged.answers[q] = answer;
    }
    chapters[id] = { ...current, ...merged };
  }
  return { v: 2, chapters };
}
