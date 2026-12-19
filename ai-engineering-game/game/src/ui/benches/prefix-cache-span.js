// prefix-cache, mode "span-coverage": sort each returned span into hitting gold inside top k or missing (touching or past k).
import { t } from '../../i18n.js';
import { solve } from '../../engine/families/prefix-cache.js';
import { roundHalfUp } from '../../engine/num.js';
import { bins } from './bins.js';
import { mistakeLine } from './mode-plugin.js';

export default bins({
  ask: () => t('bench.task.prefix-cache.span-coverage'),
  init: () => ({ place: {} }),
  head: (c, { place }) => {
    const hits = c.queries.filter((q) => q.returned.some((_, i) => place[`${q.id}~${i}`] === 'hit')).length;
    const recall = roundHalfUp(hits / c.queries.length, 4);
    return [t('bench.sc.brief'), t('bench.sc.recall', { hits, total: c.queries.length, recall })];
  },
  sections: (c, { place }) => c.queries.map((q, i) => {
    const k = q.k ?? c.k;
    return {
      key: q.id,
      title: t('bench.sc.queryTitle', { id: i + 1, start: q.gold[0], end: q.gold[1], k }),
      dense: true,
      chips: q.returned.map(([a, b], i) => ({
        id: `${q.id}~${i}`,
        label: t('bench.sc.span', { n: i + 1, a, b }),
        lines: [t(i < k ? 'bench.sc.inTop' : 'bench.sc.pastTop', { k })],
      })),
      bays: ['hit', 'miss'].map((id) => ({ id, label: t(`bench.sc.bay.${id}`), hint: t(`bench.sc.bayHint.${id}`) })),
      where: (id) => (place[id] ? [place[id]] : []),
    };
  }),
  place({ build }, id, bay) {
    const same = build.place[id] === bay;
    build.place[id] = bay;
    return same ? 'same' : true;
  },
  ready: (c, { place }) => c.queries.every((q) => q.returned.every((_, i) => place[`${q.id}~${i}`])),
  engineBuild: (c, { place }) => {
    const reached = {};
    const hit = [];
    const miss = [];
    for (const q of c.queries) {
      const list = q.returned.flatMap((_, i) => (place[`${q.id}~${i}`] === 'hit' ? [i] : []));
      const allPlaced = q.returned.every((_, i) => place[`${q.id}~${i}`]);
      reached[q.id] = list;
      if (list.length) hit.push(q.id);
      else if (allPlaced) miss.push(q.id);
    }
    return { hit, miss, reached, recall: roundHalfUp(hit.length / c.queries.length, 4) };
  },
  effects: ({ case: c }, consequence, left, ruling) => {
    const answer = solve(c);
    const lines = c.queries.flatMap((q, i) => {
      if (!left.includes(q.id)) return [];
      const want = answer.reached[q.id];
      const id = t('bench.sc.queryName', { n: i + 1 });
      return want.length
        ? t('bench.sc.fix.hit', { id, spans: want.map((n) => `#${n + 1}`).join(', ') })
        : t('bench.sc.fix.miss', { id, k: q.k ?? c.k });
    });
    return [...lines, ...(left.length ? mistakeLine(t, 'bench.mistake', ruling) : [])];
  },
});
