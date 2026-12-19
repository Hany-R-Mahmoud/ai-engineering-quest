// Prefix-cache, mode "rollback": a draft of tokens came back from the verifier with one receipt each. Put the cut where the cache stops
// trusting the draft; everything before it stays, everything after it is thrown away. The readout shows what the cut as placed would
// leave in the cache (never the right cut). build = {cut}: how many draft tokens stay (null until placed; 0 is a real answer). Controls: cut:<n>.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check } from '../../engine/families/prefix-cache.js';
import { mistakeLine } from './mode-plugin.js';
import { keepDesk } from './keep-desk.js';

const keep = keepDesk('.mb-capsule', 'mb');
const engineBuild = ({ build }) => (build.cut === null ? {} : { cut: build.cut });

const legal = ({ case: c }) => Array.from({ length: c.receipts.length + 1 }, (_, n) => ({ id: `cut:${n}` }));

function act({ case: c, build }, id) {
  const [kind, n] = id.split(':');
  if (kind !== 'cut' || !(Number(n) >= 0 && Number(n) <= c.receipts.length)) return false;
  const same = build.cut === Number(n);
  build.cut = Number(n);
  return same ? 'same' : true;
}

function effects({ case: c, build }, consequence, left, ruling) {
  const { ok, fields, placed } = check(c, engineBuild({ build }));
  if (!placed) return [t('bench.rb.unset')];
  const lines = [t('bench.rb.result', { length: placed.cacheLength, discarded: placed.discardedTokens, blocks: placed.retainedBlocks })];
  const off = ['cacheLength', 'discardedTokens', 'retainedBlocks'].filter((f) => !fields[f]).map((f) => t(`bench.rb.f.${f}`));
  return [...lines, ...(ok ? [t('bench.rb.right')] : [t('bench.rb.wrong', { list: off.join(', ') }), ...mistakeLine(t, 'bench.rb.mistake', ruling)])];
}

function desk(game) {
  const { case: c, build } = game.state;
  const size = c.blockSize ?? 1;
  const blocks = Array.from({ length: Math.ceil(c.prefixLength / size) }, (_, i) => Math.min(size, c.prefixLength - i * size));
  const seam = (n, label, text) => h('button.mb-seam', { type: 'button', 'data-mb': `cut-${n}`, 'data-ga-action': `cut:${n}`, 'aria-pressed': String(build.cut === n), 'aria-label': label },
    h('span', { 'aria-hidden': 'true' }, build.cut === n ? '✂ ' : ''), text);
  const rows = c.receipts.map((ok, i) =>
    h(`div.mb-draft.${ok ? 'pass' : 'fail'}${build.cut !== null && i >= build.cut ? '.gone' : ''}`, null,
      h('span.mb-info', null, h('b', null, t('bench.rb.draft', { n: i + 1 })), h('span.mb-tag', null, t(ok ? 'bench.rb.accepted' : 'bench.rb.rejected'))),
      seam(i, t('bench.rb.cutBefore', { n: i + 1 }), t('bench.rb.cutHere'))));
  const placed = build.cut === null ? null : check(c, { cut: build.cut }).placed;
  return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.mb-capsule', null,
      h('p.mb-brief', null, t('bench.rb.brief', { length: c.prefixLength, size })),
      h('div.mb-blocks', { 'aria-label': t('bench.rb.committed') },
        ...(blocks.length ? blocks.map((n, i) => h('span.mb-block', { 'aria-label': t('bench.rb.block', { i: i + 1, n, size }) }, `${n}/${size}`)) : [h('span.mb-none', null, t('bench.rb.empty'))])),
      h('div.mb-drafts', { 'aria-label': t('bench.rb.drafts') }, ...rows, seam(c.receipts.length, t('bench.rb.cutAfter'), t('bench.rb.cutAfter'))),
      h('p.mb-read', { role: 'status' }, placed ? t('bench.rb.result', { length: placed.cacheLength, discarded: placed.discardedTokens, blocks: placed.retainedBlocks }) : t('bench.rb.unset'))),
    h('p.hint', null, t('bench.rb.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

export default {
  init: () => ({ cut: null }),
  legal,
  act,
  tags: (ctx, id) => (id === 'send' ? ctx.fam.actionTags(ctx.case, engineBuild(ctx)) : []),
  engineBuild,
  ask: () => t('bench.task.prefix-cache.rollback'),
  maxProbes: 0,
  effects,
  desk,
  after: (root, game) => keep(root, game),
};
