// Compression, mode "compress-keep" over fragments: sort each fragment into the summary (keep) or the archive. A fragment the summary
// keeps brings the qualifiers it needs, and theirs in turn. build = {placed: {fragmentId: 'keep'|'archive'}}.
import { t } from '../../i18n.js';
import { solve } from '../../engine/families/compression.js';
import { twoBay } from './two-bay.js';

const words = (id) => id.replaceAll('-', ' ');
// the lists the engine reads: placed fragments in source order, an unplaced one on neither
const lists = (c, placed) => ({
  keep: c.fragments.filter(({ id }) => placed[id] === 'keep').map(({ id }) => id),
  archive: c.fragments.filter(({ id }) => placed[id] === 'archive').map(({ id }) => id),
});

export default twoBay({
  prefix: 'frag',
  task: 'compression.compress-keep',
  bays: ['keep', 'archive'],
  head: () => [t('bench.frag.rule')],
  items: (c) => c.fragments.map((f) => ({
    id: f.id,
    label: words(f.id),
    lines: [...(f.retain ? [t('bench.frag.retain')] : []), ...(f.qualifiers.length ? [t('bench.frag.needs', { list: f.qualifiers.map(words).join(', ') })] : [])],
  })),
  expected: (c) => {
    const { keep } = solve(c);
    return Object.fromEntries(c.fragments.map(({ id }) => [id, keep.includes(id) ? 'keep' : 'archive']));
  },
  engineBuild: lists,
});
