// status-bar, mode limits: receipts arrive in order; let each one in or deny it. A group at its cap, or a round past the limit, is denied, and a denied receipt does not count.
// build = {placed: {receiptId: 'accepted'|'denied'}}; the tallies are read off the placements.
import { t } from '../../i18n.js';
import { buildAnswer } from '../../engine/families/status-bar.js';
import { bins } from './bins.js';
import { readable } from './parameter-tuning.js';

const BAYS = ['accepted', 'denied'];

export default bins({
  ask: () => t('bench.task.status-bar.limits'),
  init: () => ({ placed: {} }),
  head: (c, build) => {
    const so = buildAnswer(c, { verdicts: build.placed });
    return [
      ...Object.entries(c.limits ?? {}).map(([group, cap]) => t('bench.lim.cap', { group: readable(group), cap })),
      ...(c.maxRounds === undefined ? [] : [t('bench.lim.rounds', { n: c.maxRounds })]),
      ...(c.shareMaxPercent === undefined ? [] : [t('bench.lim.share', { pct: c.shareMaxPercent })]),
      t('bench.lim.so', { list: so.accepted.length ? Object.entries(so.counts).map(([g, n]) => `${readable(g)} ${n}`).join(', ') : t('bench.lim.nothing') }),
    ];
  },
  sections: (c, build) => [{
    key: 'receipts',
    dense: true,
    chips: c.receipts.map(({ id, group, round }, i) => ({ id, label: t('bench.lim.receipt', { n: i + 1, group: readable(group) }), lines: round === undefined ? [] : [t('bench.lim.round', { n: round })] })),
    bays: BAYS.map((id) => ({ id, label: t(`bench.lim.bay.${id}`), hint: t(`bench.lim.bayHint.${id}`) })),
    where: (id) => (build.placed[id] ? [build.placed[id]] : []),
  }],
  place({ build }, id, bay) {
    const same = build.placed[id] === bay;
    build.placed[id] = bay;
    return same ? 'same' : true;
  },
  ready: (c, build) => c.receipts.every(({ id }) => build.placed[id]),
  engineBuild: (c, build) => ({ verdicts: build.placed }),
  effects: ({ case: c }, consequence, left, ruling) => [
    ...ruling.rows.filter(({ id }) => left.includes(id)).map(({ id, group, round, verdict, why }) => t(`bench.lim.fix.${verdict === 'accepted' ? 'accepted' : why}`, {
      n: c.receipts.findIndex((r) => r.id === id) + 1, group: readable(group), round, cap: c.limits?.[group], max: c.maxRounds,
    })),
    ...(left.length && ruling.items[0].misconception ? [t('bench.mistake', { mistake: ruling.items[0].misconception })] : []),
  ],
});
