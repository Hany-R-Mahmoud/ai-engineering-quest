// Compression, mode "keep": sort every record into the context (keep) or the archive, under the case's own tests: a filter, a one-per-key
// rule and a size limit. A record the rule filters out, repeats or squeezes out goes to the archive. build = {placed: {recordId: 'keep'|'archive'}}.
import { t } from '../../i18n.js';
import { solve } from '../../engine/families/compression.js';
import { twoBay } from './two-bay.js';
import { words } from './mode-plugin.js';

const value = (v) => (typeof v === 'boolean' ? t(v ? 'bench.keep.yes' : 'bench.keep.no') : Array.isArray(v) ? v.join(', ') : String(v));
const test = ({ field, op, value: v }) => t(`bench.keep.op.${op}`, { field: words(field), value: v === undefined ? '' : value(v) });

export default twoBay({
  prefix: 'keep',
  task: 'compression.keep',
  bays: ['keep', 'archive'],
  head: (c) => [
    ...(c.where ?? []).map((cond) => t('bench.keep.where', { test: test(cond) })),
    ...(c.uniqueBy ? [t('bench.keep.unique', { fields: c.uniqueBy.map(words).join(' and ') })] : []),
    ...(c.normalize ? [t('bench.keep.normalize')] : []),
    ...(c.capacity !== undefined ? [t('bench.keep.capacity', { n: c.capacity })] : []),
    ...(c.where || c.uniqueBy || c.capacity !== undefined ? [] : [t('bench.keep.open')]),
  ],
  items: (c) => c.records.map(({ id, ...fields }) => ({
    id,
    label: words(id),
    lines: Object.entries(fields).map(([field, v]) => t('bench.keep.field', { field: words(field), value: value(v) })),
  })),
  expected: (c) => {
    const { keep } = solve(c);
    return Object.fromEntries(c.records.map(({ id }) => [id, keep.includes(id) ? 'keep' : 'archive']));
  },
  engineBuild: (c, placed) => ({
    keep: c.records.filter(({ id }) => placed[id] === 'keep').map(({ id }) => id),
    archive: c.records.filter(({ id }) => placed[id] === 'archive').map(({ id }) => id),
  }),
});
