// Pure page packing for the reading sheet (no DOM). Heights are measured by the caller and passed in.
//
// A piece is { h, notes: [footnote id], block, splittable?, ... }: one block, or a sentence-split part of one.
// pack(pieces, { boxH, gap, noteBase, noteH, split }) -> pages [{ parts, notes, first, tall }]
//   boxH      page content height; a page costs: its parts + gap between parts + (notes ? noteBase + their noteH : 0).
//   noteH     { id: height of that note in the notes area incl. the gap before it }; notes repeat on every page that cites them (R25).
//   split     (piece, fits) -> { head, tail } | null. `fits(head)` says whether the head still fits the current page.
//             Only pieces with `splittable` are offered; anything else moves whole to the next page.
//   A piece taller than a page, alone on its page, gets `tall: true` on the page: the caller frames and scrolls it.
export function pack(pieces, { boxH, gap = 0, noteBase = 0, noteH = {}, split = null }) {
  const pages = [];
  let parts = [];
  const cost = (piece) => {
    const ids = new Set([...parts.flatMap((p) => p.notes), ...piece.notes]);
    const body = parts.reduce((a, p) => a + p.h, 0) + piece.h + gap * parts.length;
    return body + (ids.size ? noteBase + [...ids].reduce((a, id) => a + (noteH[id] ?? 0), 0) : 0);
  };
  const flush = () => {
    if (!parts.length) return;
    const first = parts.find((p) => p.block >= 0)?.block ?? -1;
    pages.push({ parts, notes: [...new Set(parts.flatMap((p) => p.notes))], first, tall: parts.some((p) => p.tall) });
    parts = [];
  };
  for (let piece of pieces) {
    while (piece) {
      if (cost(piece) <= boxH) {
        parts.push(piece);
        piece = null;
        continue;
      }
      const r = piece.splittable && split ? split(piece, (head) => cost(head) <= boxH) : null;
      if (r && r.head.h > 0) {
        parts.push(r.head);
        flush();
        piece = r.tail;
      } else if (parts.length) flush();
      else {
        parts.push({ ...piece, tall: true }); // alone and still too tall: the page frames and scrolls it
        piece = null;
      }
    }
  }
  flush();
  return pages;
}

// Sentence ends inside `text`: offsets of the first character of the next sentence.
// A sentence ends at . ? ! (optionally followed by closing quotes or brackets), whitespace, then a capital (optionally after an opening quote).
// `blocked`: [from, to) ranges of text that must not be cut or ended in (code, links, math).
const ABBR = /^(e\.g|i\.e|vs|etc|cf|fig|figs|no|dr|mr|mrs|ms|st|approx)$/i;
export function sentenceCuts(text, blocked = []) {
  const inside = (i) => blocked.some(([a, b]) => i >= a && i < b);
  const cuts = [];
  for (const m of text.matchAll(/([.?!])["')\]”’]*\s+(?=["'(“‘]*[A-Z])/g)) {
    const end = m.index + m[0].length;
    const word = /(\S+)$/.exec(text.slice(0, m.index))?.[1] ?? '';
    if (inside(m.index) || inside(end) || ABBR.test(word) || /^[A-Za-z]$/.test(word)) continue;
    if (m[1] === '.' && /\w\.\w/.test(word)) continue; // e.g. "U.S." or "a.b."
    cuts.push(end);
  }
  return cuts;
}
