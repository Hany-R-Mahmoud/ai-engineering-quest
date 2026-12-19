// retry-ledger, mode "timeout-policy": sort each call into why it retries, why it is withheld, or skip if it did not time out.
import { t } from '../../i18n.js';
import { bins } from './bins.js';
import { mistakeLine } from './mode-plugin.js';
import { readable } from './parameter-tuning.js';

const BAYS = ['idempotent', 'not-committed', 'commit-unknown', 'committed', 'skip'];
const RETRY_BAYS = new Set(['idempotent', 'not-committed']);
const WITHHOLD_BAYS = new Set(['commit-unknown', 'committed']);

export default bins({
  ask: () => t('bench.task.retry-ledger.timeout-policy'),
  init: () => ({ place: {} }),
  head: () => [t('bench.tp.brief')],
  sections: (c, { place }) => [{
    key: 'calls',
    dense: true,
    chips: c.calls.map((call) => ({
      id: call.id,
      label: readable(call.id),
      lines: [
        t('bench.tp.outcome', { what: t(`bench.tp.out.${call.outcome}`) }),
        t(call.idempotent ? 'bench.tp.idempotent' : 'bench.tp.nonIdempotent'),
        ...(call.outcome === 'timeout' || 'committed' in call
          ? [t(`bench.tp.commit.${call.committed === true ? 'yes' : call.committed === false ? 'no' : 'unknown'}`)]
          : []),
      ],
    })),
    bays: BAYS.map((id) => ({ id, label: t(`bench.tp.bay.${id}`), hint: t(`bench.tp.bayHint.${id}`) })),
    where: (id) => (place[id] ? [place[id]] : []),
  }],
  place({ build }, id, bay) {
    const same = build.place[id] === bay;
    build.place[id] = bay;
    return same ? 'same' : true;
  },
  ready: (c, { place }) => c.calls.every((call) => place[call.id]),
  engineBuild: (c, { place }) => {
    const retry = [];
    const withheld = [];
    const reasons = {};
    const skipped = [];
    for (const call of c.calls) {
      const bay = place[call.id];
      if (RETRY_BAYS.has(bay)) {
        retry.push(call.id);
        reasons[call.id] = bay;
      } else if (WITHHOLD_BAYS.has(bay)) {
        withheld.push(call.id);
        reasons[call.id] = bay;
      } else if (bay === 'skip') {
        skipped.push(call.id);
      }
    }
    return { retry, withheld, reasons, skipped };
  },
  effects: ({ case: c }, consequence, left, ruling) => {
    const key = ruling.key;
    const lines = c.calls.filter((call) => left.includes(call.id)).map((call) => (
      call.outcome !== 'timeout'
        ? t('bench.tp.fix.skip', { id: readable(call.id), what: t(`bench.tp.out.${call.outcome}`) })
        : t(`bench.tp.fix.${key.reasons[call.id]}`, { id: readable(call.id) })
    ));
    return [...lines, ...(left.length && ruling.items[0]?.misconception ? [t('bench.mistake', { mistake: ruling.items[0].misconception })] : [])];
  },
});
