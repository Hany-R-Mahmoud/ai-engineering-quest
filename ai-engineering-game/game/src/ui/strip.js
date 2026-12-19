// Shared bench strip (R41): an ordered stack of slips in a capsule. Every bench draws its items through this.
// items: [{tone: 'sys'|'usr'|'ast'|'tol', pinned, head: Node[], body: Node[], attrs}]; `seam` (index) draws a dashed seam above that slip.
import { h } from './dom.js';

export function strip({ items, seam = -1, tail = [] }) {
  const slips = items.map((it, i) =>
    h(`div.slip.${it.tone}${it.pinned ? '.pinned' : ''}${i === seam ? '.seam' : ''}`, { 'data-pos': i, ...(it.attrs ?? {}) },
      h('div.slip-head', null, ...(it.head ?? [])),
      h('div.slip-body', it.bodyAttrs ?? null, ...(it.body ?? []))));
  return h('div.capsule', null, h('div.slips', null, ...slips, ...tail));
}
