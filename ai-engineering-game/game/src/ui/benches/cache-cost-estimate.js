// cache-cost, mode "estimate": gold-peak checkpoint pin, clipped-update bar sorting, accumulated-loss microbatch sorting,
// and number gauges for the continuous estimate measures.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, choices, F, fixed, num, rows, solve } from '../../engine/families/cache-cost-estimate.js';
import { bins } from './bins.js';
import { keepDesk } from './keep-desk.js';
import { mistakeLine, routeByCase, words } from './mode-plugin.js';
import { readable } from './parameter-tuning.js';

const keep = keepDesk('.mb-capsule', 'mb');
const merge = (c, item) => ({ ...(c.inputs ?? {}), ...(item.inputs ?? {}) });
const factPairs = (obj) => Object.entries(obj).map(([k, v]) => `${readable(k)}: ${Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? `${x.flagged}/${x.outputs}×${x.weight}` : x)).join(', ') : v}`).join(' · ');

// ---- gold-peak: pin the stop checkpoint ----
const goldPeak = {
  init: () => ({ stopAt: null }),
  legal: ({ case: c }) => c.items.map(({ id }) => ({ id: `stop:${id}` })),
  act({ case: c, build }, action) {
    const [kind, id] = action.split(':');
    if (kind !== 'stop' || !c.items.some((x) => x.id === id)) return false;
    const same = build.stopAt === id;
    build.stopAt = id;
    return same ? 'same' : true;
  },
  engineBuild: ({ case: c, build }) => {
    const item = c.items.find((x) => x.id === build.stopAt);
    if (!item) return {};
    const places = c.places ?? 4;
    const g = num(item.gold);
    const p = num(item.proxy);
    return { stopAt: item.id, gold: fixed(g, places), proxy: fixed(p, places), gap: fixed(F.sub(p, g), places) };
  },
  tags: (ctx, id) => (id === 'send' ? ctx.case.rules.map((r) => `${r}:${check(ctx.case, goldPeak.engineBuild(ctx)).ok ? 'follow' : 'violate'}`) : []),
  ask: () => t('bench.task.cache-cost.estimate.gold'),
  maxProbes: 0,
  effects: ({ case: c, build }, consequence, left, ruling) => {
    const answer = solve(c);
    if (build.stopAt === answer.stopAt) return [t('bench.est.goldRight', { id: readable(answer.stopAt), gold: answer.gold, gap: answer.gap })];
    return [t('bench.est.goldWrong', { set: readable(build.stopAt), key: readable(answer.stopAt), gold: answer.gold }), ...mistakeLine(t, 'bench.mistake', ruling)];
  },
  desk(game) {
    const { case: c, build } = game.state;
    const pinIdx = c.items.findIndex((x) => x.id === build.stopAt);
    return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
      h('div.capsule.mb-capsule', null,
        h('p.mb-brief', null, t('bench.est.goldBrief')),
        h('div.mb-drafts', { 'aria-label': t('bench.est.checkpoints') }, ...c.items.map((item, i) =>
          h(`div.mb-draft${pinIdx >= 0 && i > pinIdx ? '.gone' : ''}`, null,
            h('span.mb-info', null, h('b', null, readable(item.id)), h('span', null, t('bench.est.scores', { gold: item.gold, proxy: item.proxy }))),
            h('button.mb-seam', { type: 'button', 'data-mb': `stop-${item.id}`, 'data-ga-action': `stop:${item.id}`, 'aria-pressed': String(build.stopAt === item.id) },
              h('span', { 'aria-hidden': 'true' }, build.stopAt === item.id ? '✓ ' : ''), t('bench.est.stopHere')))))),
      h('p.hint', null, t('bench.est.goldHint')),
      h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !build.stopAt },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  },
  after: (root, game) => keep(root, game),
};

// ---- clipped-update: sort each bar into keep raw or clip to C ----
const clippedUpdate = bins({
  ask: () => t('bench.task.cache-cost.estimate.clip'),
  init: () => ({ place: {} }),
  head: (c, { place }) => {
    const items = c.items.map((it) => {
      const m = merge(c, it);
      return `${readable(it.id)}: ${t('bench.est.clipTerms', { clip: m.clip, noise: m.noise ?? 0 })}`;
    });
    const allPlaced = c.items.every((it) => merge(c, it).bars.every((_, j) => place[`${it.id}~${j}`]));
    if (!allPlaced) return [t('bench.est.clipBrief'), ...items];
    const eb = clippedUpdate.engineBuild({ case: c, build: { place } });
    return [t('bench.est.clipBrief'), ...items, t('bench.est.clipSo', { list: c.items.map((it) => `${readable(it.id)} ${eb.values[it.id]}`).join(', ') })];
  },
  sections: (c, { place }) => c.items.map((it) => {
    const m = merge(c, it);
    return {
      key: it.id,
      title: readable(it.id),
      dense: true,
      chips: m.bars.map((val, j) => ({ id: `${it.id}~${j}`, label: t('bench.est.bar', { n: j + 1, val }), lines: [] })),
      bays: ['raw', 'clip'].map((id) => ({ id, label: t(`bench.est.clipBay.${id}`, { c: m.clip }), hint: t(`bench.est.clipHint.${id}`, { c: m.clip }) })),
      where: (id) => (place[id] ? [place[id]] : []),
    };
  }),
  place({ build }, id, bay) {
    const same = build.place[id] === bay;
    build.place[id] = bay;
    return same ? 'same' : true;
  },
  ready: (c, { place }) => c.items.every((it) => merge(c, it).bars.every((_, j) => place[`${it.id}~${j}`])),
  engineBuild: (c, { place }) => {
    const places = c.places ?? 4;
    const clipped = {};
    const sums = {};
    const values = {};
    for (const it of c.items) {
      const m = merge(c, it);
      const clip = num(m.clip);
      const bars = m.bars.map((b, j) => (place[`${it.id}~${j}`] === 'clip' ? clip : place[`${it.id}~${j}`] === 'raw' ? num(b) : null));
      clipped[it.id] = bars.map((b) => (b === null ? null : fixed(b, places)));
      const validBars = bars.filter((b) => b !== null);
      const sum = F.sum(validBars);
      sums[it.id] = validBars.length === bars.length ? fixed(sum, places) : null;
      values[it.id] = validBars.length === bars.length ? fixed(F.add(sum, num(m.noise ?? 0)), places) : null;
    }
    return { clipped, sums, values };
  },
  effects: ({ case: c }, consequence, left, ruling) => {
    const answer = solve(c);
    const lines = left.map((id) => t('bench.est.clipFix', { id: readable(id), bars: answer.clipped[id].join(', '), total: answer.values[id] }));
    return [...lines, ...(left.length ? mistakeLine(t, 'bench.mistake', ruling) : [])];
  },
});

// ---- accumulated-loss: sort each microbatch loss into divide by accumSteps or keep raw ----
const accumLoss = bins({
  ask: () => t('bench.task.cache-cost.estimate.accum'),
  init: () => ({ place: {} }),
  head: (c) => [t('bench.est.accumBrief')],
  sections: (c, { place }) => c.items.map((it) => {
    const m = merge(c, it);
    return {
      key: it.id,
      title: `${readable(it.id)} · ${t('bench.est.accumSteps', { n: m.accumSteps })}`,
      dense: true,
      chips: m.losses.map((val, j) => ({ id: `${it.id}~${j}`, label: t('bench.est.lossTile', { n: j + 1, val }), lines: [] })),
      bays: ['divide', 'raw'].map((id) => ({ id, label: t(`bench.est.accumBay.${id}`, { n: m.accumSteps }), hint: t(`bench.est.accumHint.${id}`, { n: m.accumSteps }) })),
      where: (id) => (place[id] ? [place[id]] : []),
    };
  }),
  place({ build }, id, bay) {
    const same = build.place[id] === bay;
    build.place[id] = bay;
    return same ? 'same' : true;
  },
  ready: (c, { place }) => c.items.every((it) => merge(c, it).losses.every((_, j) => place[`${it.id}~${j}`])),
  engineBuild: (c, { place }) => {
    const places = c.places ?? 4;
    const tiles = {};
    const values = {};
    for (const it of c.items) {
      const m = merge(c, it);
      const d = num(m.accumSteps);
      const ts = m.losses.map((x, j) => (place[`${it.id}~${j}`] === 'divide' ? F.div(num(x), d) : place[`${it.id}~${j}`] === 'raw' ? num(x) : null));
      tiles[it.id] = ts.map((v) => (v === null ? null : fixed(v, places)));
      const validTs = ts.filter((v) => v !== null);
      values[it.id] = validTs.length === ts.length ? fixed(F.sum(validTs), places) : null;
    }
    return { tiles, values };
  },
  effects: ({ case: c }, consequence, left, ruling) => {
    const answer = solve(c);
    const lines = left.map((id) => t('bench.est.accumFix', { id: readable(id), tiles: answer.tiles[id].join(', '), total: answer.values[id] }));
    return [...lines, ...(left.length ? mistakeLine(t, 'bench.mistake', ruling) : [])];
  },
});

// ---- numeric gauges for spec-speedup, bandwidth-ceiling, dpo-loss, weighted-rate, recovered-gap, lr-schedule, patch-work ----
const hasRaised = (c) => c.measure === 'weighted-rate';
const hasDetail = (c) => c.measure === 'patch-work' && c.items.some((it) => 'detailPx' in merge(c, it));

const gauge = {
  init: (c) => ({
    vals: Object.fromEntries(rows(c).map((r) => [`${r.field}:${r.id}`, null])),
    flags: {},
  }),
  legal: ({ case: c }) => [
    ...rows(c).flatMap((r) => choices(c, r).map((v) => ({ id: `set:${r.field}:${r.id}:${v}` }))),
    ...(hasRaised(c) ? c.items.flatMap(({ id }) => [{ id: `flag:${id}:yes` }, { id: `flag:${id}:no` }]) : []),
    ...(hasDetail(c) ? c.items.filter((it) => 'detailPx' in merge(c, it)).flatMap(({ id }) => [{ id: `flag:${id}:yes` }, { id: `flag:${id}:no` }]) : []),
  ],
  act({ case: c, build }, action) {
    const [kind, a, b, val] = action.split(':');
    if (kind === 'flag' && (b === 'yes' || b === 'no') && c.items.some((x) => x.id === a)) {
      const next = b === 'yes';
      const same = build.flags[a] === next;
      build.flags[a] = next;
      return same ? 'same' : true;
    }
    if (kind === 'set') {
      const r = rows(c).find((x) => x.field === a && x.id === b);
      const v = Number(val);
      if (!r || !choices(c, r).includes(v)) return false;
      const key = `${a}:${b}`;
      const same = build.vals[key] === v;
      build.vals[key] = v;
      return same ? 'same' : true;
    }
    return false;
  },
  engineBuild: ({ case: c, build }) => {
    const out = {};
    for (const r of rows(c)) {
      const v = build.vals[`${r.field}:${r.id}`];
      out[r.field] ??= {};
      if (v !== null) out[r.field][r.id] = v;
    }
    if (hasRaised(c)) {
      out.raised = c.items.filter(({ id }) => build.flags[id] === true).map(({ id }) => id);
      out.raisedAnswered = c.items.filter(({ id }) => build.flags[id] !== undefined).map(({ id }) => id);
    }
    if (hasDetail(c)) {
      out.detailKept = Object.fromEntries(c.items.filter((it) => 'detailPx' in merge(c, it) && build.flags[it.id] !== undefined).map(({ id }) => [id, build.flags[id]]));
    }
    return out;
  },
  tags: (ctx, id) => (id === 'send' ? ctx.case.rules.map((r) => `${r}:${check(ctx.case, gauge.engineBuild(ctx)).ok ? 'follow' : 'violate'}`) : []),
  ask: (c) => t(`bench.task.cache-cost.estimate.${c.measure}`),
  maxProbes: 0,
  effects: ({ case: c, build }, consequence, left, ruling) => {
    const { ok, wrong, answer } = check(c, gauge.engineBuild({ case: c, build }));
    if (ok) return [t('bench.est.right')];
    const lines = wrong.map((w) => {
      const label = `${readable(w.id)} (${t(`bench.est.f.${w.field}`)})`;
      if (w.field === 'raised') return t(answer.raised.includes(w.id) ? 'bench.est.raisedYes' : 'bench.est.raisedNo', { id: readable(w.id) });
      if (w.field === 'detailKept') return t(answer.detailKept[w.id] ? 'bench.est.detailYes' : 'bench.est.detailNo', { id: readable(w.id) });
      const set = build.vals[`${w.field}:${w.id}`];
      return set === null ? t('bench.est.unset', { row: label }) : t(set > answer[w.field][w.id] ? 'bench.est.high' : 'bench.est.low', { row: label, set });
    });
    return [...lines, ...mistakeLine(t, 'bench.mistake', ruling)];
  },
  desk(game) {
    const { case: c, build } = game.state;
    const all = rows(c);
    const needFlags = hasRaised(c) || hasDetail(c);
    const flagItems = hasRaised(c) ? c.items : c.items.filter((it) => 'detailPx' in merge(c, it));
    const ready = all.every((r) => build.vals[`${r.field}:${r.id}`] !== null) && (!needFlags || flagItems.every(({ id }) => build.flags[id] !== undefined));
    const chip = (action, label, pressed) => h('button.mb-chip', { type: 'button', 'data-mb': action.replaceAll(':', '-'), 'data-ga-action': action, 'aria-pressed': String(pressed) }, h('b', null, label));
    const itemBlock = (it) => {
      const mine = all.filter((r) => r.id === it.id);
      const showFlag = hasRaised(c) || (hasDetail(c) && 'detailPx' in merge(c, it));
      const fKey = hasRaised(c) ? 'raised' : 'detail';
      return h('section.mb-dial', { 'aria-label': readable(it.id) },
        h('span.mb-dlabel', null, readable(it.id)),
        it.inputs ? h('p.mb-brief', null, factPairs(it.inputs)) : null,
        ...mine.map((r) => h('div.mb-dial', { role: 'group', 'aria-label': t(`bench.est.f.${r.field}`) },
          h('span.mb-tag', null, t(`bench.est.f.${r.field}`)),
          h('div.mb-dialrow.wrap', null, ...choices(c, r).map((v) => chip(`set:${r.field}:${r.id}:${v}`, String(v), build.vals[`${r.field}:${r.id}`] === v))))),
        showFlag ? h('div.mb-dial', { role: 'group', 'aria-label': t(`bench.est.${fKey}Label`) },
          h('span.mb-tag', null, t(`bench.est.${fKey}Label`)),
          h('div.mb-dialrow.wrap', null,
            chip(`flag:${it.id}:yes`, t(`bench.est.${fKey}.yes`), build.flags[it.id] === true),
            chip(`flag:${it.id}:no`, t(`bench.est.${fKey}.no`), build.flags[it.id] === false))) : null);
    };
    return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
      h('div.capsule.mb-capsule', null,
        h('p.mb-brief', null, t(`bench.est.rule.${c.measure}`)),
        c.inputs ? h('p.mb-brief', null, factPairs(c.inputs)) : null,
        ...c.items.map(itemBlock)),
      h('p.hint', null, t('bench.est.hint')),
      h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !ready },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  },
  after: (root, game) => keep(root, game),
};

export default routeByCase((c) => (
  c.measure === 'gold-peak' ? goldPeak : c.measure === 'clipped-update' ? clippedUpdate : c.measure === 'accumulated-loss' ? accumLoss : gauge
));
