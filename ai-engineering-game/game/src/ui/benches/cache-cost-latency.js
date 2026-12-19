// Cache-cost, latency mode: a worksheet of waits. Serial voice stages (add them up), servers in a queue (total and queue time) or hand-off routes
// (user wait of each item). Tap one answer per line; each line offers the numbers a misreading of the rule would give. Probes are off.
// build = {lat: true, serial: backendMs, heardMs, longest | queue: totalMs{id}, queueMs{id} | handoff: waitMs{id}, slowest}; null or absent until tapped.
// Controls: set:<field>:<row id or ->:<value>. Generic: nothing here names a chapter.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, choices, rows } from '../../engine/families/cache-cost-latency.js';

const fmt = (n) => t('lat.ms', { n: n.toLocaleString('en-US') });
const slot = (build, { field, id }) => (id === null ? build[field] : build[field]?.[id]);

export const init = (c) => ({
  lat: true,
  ...(c.kind === 'serial' ? { backendMs: null, heardMs: null, longest: null } : c.kind === 'queue' ? { totalMs: {}, queueMs: {} } : { waitMs: {}, slowest: null }),
});
export const engineBuild = ({ build }) => {
  const { lat, ...rest } = build;
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null));
};

// every offered answer of a row: numbers for a number row, a stage or item id for a pick row
const options = (c, r) => (r.kind === 'number' ? choices(c, r.field, r.id) : (c.stages ?? c.items).map(({ id }) => id));

export const legal = ({ case: c }) => rows(c).flatMap((r) => options(c, r).map((v) => ({ id: `set:${r.field}:${r.id ?? '-'}:${v}` })));

export function act({ case: c, build }, id) {
  const [kind, field, rowId, value] = id.split(':');
  if (kind !== 'set') return false;
  const r = rows(c).find((x) => x.field === field && (x.id ?? '-') === rowId);
  const v = r?.kind === 'number' ? Number(value) : value;
  if (!r || !options(c, r).includes(v)) return false;
  if (slot(build, r) === v) return 'same';
  if (r.id === null) build[field] = v;
  else build[field][r.id] = v;
  return true;
}

const rowName = (c, r) => (r.id === null ? t(`lat.f.${r.field}`) : t('lat.rowOf', { what: t(`lat.f.${r.field}`), id: r.id }));

export function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return [];
  const { ok, wrong, answer } = check(c, engineBuild({ build }));
  if (ok) return [t('lat.right')];
  return wrong.map((r) => {
    const set = slot(build, r);
    const key = r.id === null ? answer[r.field] : answer[r.field][r.id];
    if (set === undefined || set === null) return t('lat.wrongUnset', { row: rowName(c, r) });
    return t(r.kind === 'pick' ? 'lat.wrongPick' : set > key ? 'lat.high' : 'lat.low', { row: rowName(c, r), set: r.kind === 'pick' ? set : fmt(set) });
  });
}

export function desk(game) {
  const { case: c, build } = game.state;
  const all = rows(c);
  const done = all.every((r) => {
    const v = slot(build, r);
    return v !== undefined && v !== null;
  });
  const pillLabel = (r, v) => (r.kind === 'number' ? fmt(v) : r.field === 'longest' ? c.stages.find((s) => s.id === v).label : t('lat.item', { id: v }));
  const group = (r) => h('div.lt-field', { role: 'group', 'aria-label': rowName(c, r) },
    h('span.lt-what', null, rowName(c, r)),
    h('div.lt-opts', null, ...options(c, r).map((v) => {
      const on = slot(build, r) === v;
      return h(`button.lt-pill${on ? '.on' : ''}`, { type: 'button', 'data-lt': `${r.field}-${r.id ?? 'x'}-${v}`, 'data-ga-action': `set:${r.field}:${r.id ?? '-'}:${v}`, 'aria-pressed': String(on) },
        h('span', { 'aria-hidden': 'true' }, on ? '✓' : ''), pillLabel(r, v));
    })));
  const named = (id) => (c.kind === 'serial' ? null : c.items.find((i) => i.id === id));
  const stagesList = c.kind === 'serial'
    ? h('ol.lt-list', { 'aria-label': t('lat.stages') }, ...c.stages.map((s, i) => h('li.lt-row.lt-stage', null,
      h('span.lt-n', { 'aria-hidden': 'true' }, String(i + 1)), h('span.lt-text', null, s.label), h('b.lt-ms', null, fmt(s.ms)))))
    : null;
  const itemRows = c.kind === 'serial' ? [] : c.items.map(({ id }) => h('li.lt-row.lt-item', null,
    h('p.lt-text', null, h('b', null, id), ' ', named(id).text),
    ...all.filter((r) => r.id === id).map(group)));
  return h('section.desk.lt-desk', { 'aria-label': t('lat.label') },
    h('div.capsule.lt-capsule', null,
      h('p.lt-rule', null, c.rule),
      c.story ? h('p.lt-story', null, c.story) : null,
      c.kind === 'handoff' ? h('p.lt-story', null, t('lat.params', { lf: fmt(c.lfMs), lb: fmt(c.lbMs) })) : null,
      h('p.lt-hint', null, t('lat.hint')),
      stagesList,
      c.kind === 'serial' ? h('div.lt-answers', null, ...all.map(group)) : h('ol.lt-list', null, ...itemRows),
      c.kind === 'serial' ? null : h('div.lt-answers', null, ...all.filter((r) => r.id === null).map(group))),
    h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !done },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}
