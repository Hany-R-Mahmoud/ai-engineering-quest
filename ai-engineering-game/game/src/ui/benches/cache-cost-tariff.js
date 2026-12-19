// cache-cost, mode "tariff": place whole jobs on priced lanes and keep the cheapest legal schedule.
import { t } from '../../i18n.js';
import { evalSchedule, solve } from '../../engine/families/cache-cost-tariff.js';
import { bins } from './bins.js';
import { mistakeLine } from './mode-plugin.js';
import { readable } from './parameter-tuning.js';

const NONE = 'none';

function laneHint(l) {
  const parts = [];
  if (l.setup) parts.push(t('bench.tf.setup', { n: l.setup }));
  if (l.reservation) parts.push(t('bench.tf.res', { rate: l.reservation, win: l.window ?? 1 }));
  if (l.unit) parts.push(t('bench.tf.unit', { n: l.unit }));
  if (l.capacity != null) parts.push(t('bench.tf.cap', { n: l.capacity }));
  if (l.turnaround) parts.push(t('bench.tf.wait', { n: l.turnaround }));
  return parts.join(' · ') || t('bench.tf.free');
}

export default bins({
  ask: () => t('bench.task.cache-cost.tariff'),
  init: () => ({ place: {} }),
  head: (c, { place }) => {
    const anyNone = Object.values(place).includes(NONE);
    if (anyNone) return [t('bench.tf.rule'), t('bench.tf.noneSelected')];
    const ev = evalSchedule(c, place);
    const list = Object.entries(ev.charges).map(([id, cost]) => `${readable(id)} ${cost}`).join(', ');
    return [
      t('bench.tf.rule'),
      t('bench.tf.soFar', { total: ev.total, list: list || t('bench.tf.nothing') }),
    ];
  },
  sections: (c, { place }) => [{
    key: 'jobs',
    dense: true,
    chips: c.jobs.map((j) => ({
      id: j.id,
      label: readable(j.id),
      lines: [
        t('bench.tf.units', { n: j.units }),
        ...(j.deadline == null ? [] : [t('bench.tf.deadline', { n: j.deadline })]),
      ],
    })),
    bays: [
      ...c.lanes.map((l) => ({ id: l.id, label: readable(l.id), hint: laneHint(l) })),
      { id: NONE, label: t('bench.tf.bay.none'), hint: t('bench.tf.bayHint.none') },
    ],
    where: (id) => (place[id] ? [place[id]] : []),
  }],
  place({ build }, id, bay) {
    const same = build.place[id] === bay;
    build.place[id] = bay;
    return same ? 'same' : true;
  },
  ready: (c, { place }) => c.jobs.every((j) => place[j.id]),
  engineBuild: (c, { place }) => {
    if (Object.values(place).includes(NONE)) return { feasible: false, assignment: {}, charges: {}, total: null };
    const ev = evalSchedule(c, place);
    return { feasible: true, assignment: { ...place }, charges: ev.charges, total: ev.total };
  },
  effects: ({ case: c, build }, consequence, left, ruling) => {
    const answer = solve(c);
    const lines = [];
    if (!answer.feasible) lines.push(t('bench.tf.fix.infeasible'));
    else {
      const ev = evalSchedule(c, build.place);
      for (const o of ev.over) lines.push(t('bench.tf.fix.over', { lane: readable(o.lane), load: o.load, cap: o.capacity }));
      for (const d of ev.dead) lines.push(t('bench.tf.fix.dead', { job: readable(d.job), lane: readable(d.lane) }));
      for (const j of c.jobs.filter((x) => left.includes(x.id))) {
        lines.push(t('bench.tf.fix.assign', { job: readable(j.id), lane: readable(answer.assignment[j.id]) }));
      }
      if (!left.length || build.place[c.jobs[0]?.id] === NONE) lines.push(t('bench.tf.fix.total', { total: answer.total }));
    }
    return [...lines, ...(left.length ? mistakeLine(t, 'bench.mistake', ruling) : [])];
  },
});
