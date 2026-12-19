// Cache-cost, eval-stats mode: a worksheet of evaluation numbers. Per attempt, match, configuration or task, tap one answer on every line;
// each line offers the numbers a misreading of the rule would give. Probes are off. Generic: nothing here names a chapter.
// build = {eval: true, <field>: {id: value} or value}; absent until tapped. Controls: set:<field>:<row id or ->:<value>.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, choices, rows, want } from '../../engine/families/cache-cost-eval.js';

const slot = (build, { field, id }) => (id === null ? build[field] : build[field]?.[id]);

export const init = (c) => ({
  eval: true,
  ...Object.fromEntries(rows(c).map((r) => [r.field, r.id === null ? null : {}])),
});
export const engineBuild = ({ build }) => {
  const { eval: flag, ...rest } = build;
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null));
};

const fmtValue = (r, v) => {
  if (r.field === 'passed' || r.field === 'change') return t(`evs.v.${v}`);
  if (r.field === 'cheapest') return t('evs.item', { id: v });
  return t(r.field.endsWith('Pct') ? 'evs.pct' : r.field.endsWith('Cents') ? 'evs.cents' : 'evs.n', { n: v.toLocaleString('en-US') });
};
const rowName = (r) => (r.id === null ? t(`evs.f.${r.field}`) : t('evs.rowOf', { what: t(`evs.f.${r.field}`), id: r.id }));

export const legal = ({ case: c }) => rows(c).flatMap((r) => choices(c, r).map((v) => ({ id: `set:${r.field}:${r.id ?? '-'}:${v}` })));

export function act({ case: c, build }, id) {
  const [kind, field, rowId, value] = id.split(':');
  if (kind !== 'set') return false;
  const r = rows(c).find((x) => x.field === field && (x.id ?? '-') === rowId);
  if (!r) return false;
  const v = r.kind === 'number' ? Number(value) : value;
  if (!choices(c, r).includes(v)) return false;
  if (slot(build, r) === v) return 'same';
  if (r.id === null) build[field] = v;
  else build[field][r.id] = v;
  return true;
}

export function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return [];
  const { ok, wrong, answer } = check(c, engineBuild({ build }));
  if (ok) return [t('evs.right')];
  return wrong.map((r) => {
    const set = slot(build, r);
    const key = want(answer, r);
    if (set === undefined || set === null) return t('evs.wrongUnset', { row: rowName(r) });
    if (r.kind === 'pick') return t('evs.wrongPick', { row: rowName(r), set: fmtValue(r, set) });
    return t(set > key ? 'evs.high' : 'evs.low', { row: rowName(r), set: fmtValue(r, set) });
  });
}

export function desk(game) {
  const { case: c, build } = game.state;
  const all = rows(c);
  const done = all.every((r) => {
    const v = slot(build, r);
    return v !== undefined && v !== null;
  });
  const group = (r) => h('div.ev-field', { role: 'group', 'aria-label': rowName(r) },
    h('span.ev-what', null, t(`evs.f.${r.field}`)),
    h('div.ev-opts', null, ...choices(c, r).map((v) => {
      const on = slot(build, r) === v;
      return h(`button.ev-pill${on ? '.on' : ''}`, { type: 'button', 'data-ev': `${r.field}-${r.id ?? 'x'}-${v}`, 'data-ga-action': `set:${r.field}:${r.id ?? '-'}:${v}`, 'aria-pressed': String(on), 'aria-label': `${rowName(r)}: ${fmtValue(r, v)}` },
        h('span', { 'aria-hidden': 'true' }, on ? '✓' : ''), fmtValue(r, v));
    })));
  const listed = c.tasks ?? c.items;
  const item = (it) => h('li.ev-row', null,
    h('p.ev-text', null, h('b', null, it.id), ' ', it.text),
    ...all.filter((r) => r.id === it.id).map(group));
  return h('section.desk.ev-desk', { 'aria-label': t('evs.label') },
    h('div.capsule.ev-capsule', null,
      h('p.ev-rule', null, c.rule),
      c.story ? h('p.ev-story', null, c.story) : null,
      h('p.ev-hint', null, t('evs.hint')),
      h('ol.ev-list', null, ...listed.map(item)),
      h('div.ev-answers', null, ...all.filter((r) => r.id === null).map(group))),
    h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !done },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}
