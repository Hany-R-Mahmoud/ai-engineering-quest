// Cache-cost, rl-numbers mode: a worksheet of small training calculations. Per attempt, action, group or trajectory, tap one answer on every number line
// (each line offers the values a misreading of the rule would give) and tick the rows the question names. Probes are off. Generic: nothing here names a chapter.
// build = {rl: true, <field>: {id: value or true}}; absent until tapped. Controls: set:<field>:<row id>:<value> for a number, tick:<field>:<row id> for a tick.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, choices, decimals, rows, want } from '../../engine/families/cache-cost-rl.js';

export const init = (c) => ({ rl: true, ...Object.fromEntries(rows(c).map((r) => [r.field, {}])) });
export const engineBuild = ({ build }) => {
  const { rl, ...rest } = build;
  return rest;
};

const fmtValue = (field, v) => {
  const s = v.toFixed(decimals(field));
  return field === 'passAtK' ? t('rln.pct', { n: s }) : field === 'firstSuccess' ? t(v === 1 ? 'rln.try' : 'rln.tries', { n: s }) : s;
};
const rowName = (r) => t('rln.rowOf', { what: t(`rln.f.${r.field}`), id: r.id });

export const legal = ({ case: c }) => rows(c).flatMap((r) => (r.kind === 'tick' ? [{ id: `tick:${r.field}:${r.id}` }] : choices(c, r).map((v) => ({ id: `set:${r.field}:${r.id}:${v}` }))));

export function act({ case: c, build }, id) {
  const [kind, field, rowId, value] = id.split(':');
  const r = rows(c).find((x) => x.field === field && x.id === rowId);
  if (!r) return false;
  if (kind === 'tick' && r.kind === 'tick') {
    if (build[field][rowId]) delete build[field][rowId];
    else build[field][rowId] = true;
    return true;
  }
  if (kind !== 'set' || r.kind !== 'number' || !choices(c, r).includes(Number(value))) return false;
  if (build[field][rowId] === Number(value)) return 'same';
  build[field][rowId] = Number(value);
  return true;
}

export function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return [];
  const { ok, wrong, answer } = check(c, engineBuild({ build }));
  if (ok) return [t('rln.right')];
  return wrong.map((r) => {
    const set = build[r.field][r.id];
    if (r.kind === 'tick') return t(want(answer, r) ? 'rln.missingTick' : 'rln.extraTick', { row: rowName(r) });
    if (set === undefined) return t('rln.wrongUnset', { row: rowName(r) });
    return t(set > want(answer, r) ? 'rln.high' : 'rln.low', { row: rowName(r), set: fmtValue(r.field, set) });
  });
}

export function desk(game) {
  const { case: c, build } = game.state;
  const all = rows(c);
  const done = all.every((r) => r.kind === 'tick' || build[r.field][r.id] !== undefined);
  const numberRow = (r) => h('div.rl-field', { role: 'group', 'aria-label': rowName(r) },
    h('span.rl-what', null, t(`rln.f.${r.field}`)),
    h('div.rl-opts', null, ...choices(c, r).map((v) => {
      const on = build[r.field][r.id] === v;
      return h(`button.rl-pill${on ? '.on' : ''}`, { type: 'button', 'data-rl': `${r.field}-${r.id}-${v}`, 'data-ga-action': `set:${r.field}:${r.id}:${v}`, 'aria-pressed': String(on), 'aria-label': `${rowName(r)}: ${fmtValue(r.field, v)}` },
        h('span', { 'aria-hidden': 'true' }, on ? '✓' : ''), fmtValue(r.field, v));
    })));
  const tickRow = (r) => {
    const on = Boolean(build[r.field][r.id]);
    return h('div.rl-field', null,
      h(`button.rl-pill.rl-tick${on ? '.on' : ''}`, { type: 'button', 'data-rl': `${r.field}-${r.id}`, 'data-ga-action': `tick:${r.field}:${r.id}`, 'aria-pressed': String(on), 'aria-label': `${rowName(r)}: ${t(on ? 'rln.ticked' : 'rln.unticked')}` },
        h('span', { 'aria-hidden': 'true' }, on ? '✓' : ''), t(`rln.f.${r.field}`)));
  };
  const item = (it) => h('li.rl-row', null,
    h('p.rl-text', null, h('b', null, it.id), ' ', it.text),
    ...all.filter((r) => r.id === it.id).map((r) => (r.kind === 'tick' ? tickRow(r) : numberRow(r))));
  return h('section.desk.rl-desk', { 'aria-label': t('rln.label') },
    h('div.capsule.rl-capsule', null,
      h('p.rl-rule', null, c.rule),
      h('p.rl-hint', null, t('rln.hint')),
      h('ol.rl-list', null, ...c.items.map(item))),
    h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !done },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}
