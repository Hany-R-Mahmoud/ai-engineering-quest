// Messages, mode "provenance-links": every claim stands on anchors (other claims or evidence). Sort each claim into still holds or stale:
// a claim goes stale when an anchor changed, went stale, or is evidence that no longer holds. build = {placed: {claimId: 'valid'|'stale'}}.
import { t } from '../../i18n.js';
import { solve } from '../../engine/families/messages.js';
import { twoBay } from './two-bay.js';
import { words } from './mode-plugin.js';

const ids = (placed, bay) => Object.keys(placed).filter((id) => placed[id] === bay);

export default twoBay({
  prefix: 'pv',
  task: 'messages.provenance',
  bays: ['valid', 'stale'],
  head: (c) => [
    t('bench.pv.changed', { list: (c.changed ?? []).map(words).join(', ') || t('bench.pv.nothing') }),
    ...Object.entries(c.evidence ?? {}).map(([id, ev]) => t(ev.valid === false ? 'bench.pv.evidenceBad' : 'bench.pv.evidenceOk', { name: words(id), value: ev.value === undefined ? '' : JSON.stringify(ev.value) })),
  ],
  items: (c) => c.claims.map(({ id, anchors, expected }) => ({
    id,
    label: words(id),
    lines: [
      anchors.length ? t('bench.pv.stands', { list: anchors.map(words).join(', ') }) : t('bench.pv.alone'),
      ...Object.entries(expected ?? {}).map(([name, v]) => t('bench.pv.expects', { name: words(name), value: JSON.stringify(v) })),
    ],
  })),
  expected: (c) => {
    const { stale } = solve(c);
    return Object.fromEntries(c.claims.map(({ id }) => [id, stale.includes(id) ? 'stale' : 'valid']));
  },
  engineBuild: (c, placed) => ({ stale: ids(placed, 'stale'), valid: ids(placed, 'valid') }),
});
