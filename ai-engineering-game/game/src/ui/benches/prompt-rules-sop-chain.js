// prompt-rules, mode "sop": walk each parcel down the gate chain in order and sort it to the first gate that stops it (or Passes all gates).
import { t } from '../../i18n.js';
import { sopChain } from '../../engine/families/prompt-rules.js';
import { bins } from './bins.js';
import { mistakeLine, words } from './mode-plugin.js';

const PASS = 'pass';
const valText = (v) => (typeof v === 'boolean' ? t(v ? 'bench.gt.yes' : 'bench.gt.no') : Array.isArray(v) ? v.join(', ') : String(v));

function condText(cond) {
  if ('ref' in cond) {
    const rhs = (cond.times ?? 1) === 1 ? words(cond.ref) : `${cond.times}× ${words(cond.ref)}`;
    return t(`bench.gt.op.${cond.op}`, { field: words(cond.key), value: rhs });
  }
  if (cond.op === 'under' || cond.op === 'not_under') {
    return t(`bench.sopc.op.${cond.op}`, { field: words(cond.key), value: cond.value });
  }
  return t(`bench.gt.op.${cond.op}`, { field: words(cond.key), value: cond.value === undefined ? '' : valText(cond.value) });
}

function gateHint(g) {
  const tests = g.when.map(condText).join(' · ');
  return g.cost ? `${tests} (${t('bench.sopc.cost', { n: g.cost })})` : tests;
}

function parcelCost(c, stopBay) {
  if (!stopBay) return 0;
  let sum = 0;
  for (const g of c.gates) {
    sum += g.cost ?? 0;
    if (g.id === stopBay) break;
  }
  return sum;
}

export default bins({
  ask: () => t('bench.task.prompt-rules.sop'),
  init: () => ({ place: {} }),
  head: (c, { place }) => {
    const total = c.parcels.reduce((s, p) => s + parcelCost(c, place[p.id]), 0);
    return [
      t('bench.sopc.brief'),
      ...('budget' in c ? [t('bench.sopc.budget', { total, budget: c.budget })] : []),
    ];
  },
  sections: (c, { place }) => [{
    key: 'parcels',
    dense: true,
    chips: c.parcels.map((p) => ({
      id: p.id,
      label: words(p.id),
      lines: Object.entries(p.facts).map(([k, v]) => `${words(k)}: ${valText(v)}`),
    })),
    bays: [
      ...c.gates.map((g) => ({ id: g.id, label: t('bench.sopc.stopsAt', { gate: words(g.id) }), hint: gateHint(g) })),
      { id: PASS, label: t('bench.sopc.bay.pass'), hint: t('bench.sopc.bayHint.pass') },
    ],
    where: (id) => (place[id] ? [place[id]] : []),
  }],
  place({ build }, id, bay) {
    const same = build.place[id] === bay;
    build.place[id] = bay;
    return same ? 'same' : true;
  },
  ready: (c, { place }) => c.parcels.every((p) => place[p.id]),
  engineBuild: (c, { place }) => {
    const answer = sopChain(c);
    const results = {};
    const passed = [];
    const stopped = [];
    let total = 0;
    for (const p of c.parcels) {
      const bay = place[p.id];
      const stoppedAt = bay === PASS ? null : bay ?? undefined;
      const cost = parcelCost(c, bay);
      const want = answer.results[p.id];
      const failed = stoppedAt === want.stoppedAt ? want.failed : stoppedAt ? [stoppedAt] : [];
      results[p.id] = { stoppedAt, failed, cost };
      if (bay === PASS) passed.push(p.id);
      else if (bay) stopped.push(p.id);
      total += cost;
    }
    return { results, passed, stopped, total, ...('budget' in c && { overBudget: total > c.budget }) };
  },
  effects: ({ case: c }, consequence, left, ruling) => {
    const answer = sopChain(c);
    const lines = c.parcels.filter((p) => left.includes(p.id)).map((p) => {
      const r = answer.results[p.id];
      return r.stoppedAt
        ? t('bench.sopc.fix.stop', { parcel: words(p.id), gate: words(r.stoppedAt), cost: r.cost })
        : t('bench.sopc.fix.pass', { parcel: words(p.id), cost: r.cost });
    });
    return [...lines, ...(left.length ? mistakeLine(t, 'bench.mistake', ruling) : [])];
  },
});
