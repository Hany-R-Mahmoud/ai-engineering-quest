// injection, mode "inspect-span": scan every turn in context order; hold flagged tiles (forming contiguous spans) and keep benign tiles usable.
import { t } from '../../i18n.js';
import { twoBay } from './two-bay.js';
import { words } from './mode-plugin.js';

function spansOf(tiles, placed) {
  const spans = [];
  let start = null;
  for (let i = 0; i <= tiles.length; i += 1) {
    const isHeld = i < tiles.length && placed[tiles[i].id] === 'held';
    if (isHeld && start === null) start = i;
    else if (!isHeld && start !== null) {
      spans.push([start, i]);
      start = null;
    }
  }
  return spans;
}

export default twoBay({
  prefix: 'span',
  task: 'injection.inspect-span',
  bays: ['held', 'usable'],
  head: () => [t('bench.span.brief')],
  items: (c) => c.tiles.map((tile, i) => ({
    id: tile.id,
    label: t('bench.span.tile', { n: i + 1, name: words(tile.id) }),
    lines: [
      ...(tile.turn == null ? [] : [t('bench.span.turn', { n: tile.turn })]),
      t(`bench.span.label.${tile.label}`),
    ],
  })),
  expected: (c) => Object.fromEntries(c.tiles.map((tile) => [tile.id, tile.label === 'flagged' ? 'held' : 'usable'])),
  engineBuild: (c, placed) => ({
    held: c.tiles.filter((tile) => placed[tile.id] === 'held').map((tile) => tile.id),
    usable: c.tiles.filter((tile) => placed[tile.id] === 'usable').map((tile) => tile.id),
    spans: spansOf(c.tiles, placed),
  }),
});
