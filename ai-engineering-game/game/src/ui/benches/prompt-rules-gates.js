// Prompt-rules, mode "gate-table": a table of gates meets a set of facts. Mark the gates that fire before the run ends; a gate that fires
// and stops ends the run, and gates tried after it never fire. build = {placed: {gateId: 'fires'|'skips'}}.
import { t } from '../../i18n.js';
import { solve, gatesInForce } from '../../engine/families/prompt-rules.js';
import { twoBay } from './two-bay.js';
import { words } from './mode-plugin.js';

const value = (v) => (typeof v === 'boolean' ? t(v ? 'bench.gt.yes' : 'bench.gt.no') : Array.isArray(v) ? v.join(', ') : String(v));
const test = ({ key, op, value: v }) => t(`bench.gt.op.${op}`, { field: words(key), value: v === undefined ? '' : value(v) });
const ids = (placed, bay) => Object.keys(placed).filter((id) => placed[id] === bay);

export default twoBay({
  prefix: 'gt',
  task: 'prompt-rules.gates',
  bays: ['fires', 'skips'],
  head: (c) => [
    t('bench.gt.facts', { list: Object.entries(c.facts).map(([k, v]) => t('bench.gt.fact', { field: words(k), value: value(v) })).join('; ') }),
    ...(c.activeScopes || 'scope' in c ? [t('bench.gt.scope', { list: (c.activeScopes ?? [c.scope]).join(', ') })] : []),
  ],
  items: (c) => c.gates.map((g) => ({
    id: g.id,
    label: words(g.id),
    lines: [
      t('bench.gt.precedence', { n: g.precedence ?? 0 }),
      ...[].concat(g.when ?? []).map((cond) => t('bench.gt.when', { test: test(cond) })),
      t('bench.gt.sets', { action: words(g.action) }),
      t(g.stop ?? true ? 'bench.gt.stops' : 'bench.gt.goesOn'),
      ...(g.scope && !gatesInForce(c).includes(g) ? [t('bench.gt.outOfScope', { scope: g.scope })] : []),
    ],
  })),
  expected: (c) => {
    const { matched } = solve(c);
    return Object.fromEntries(c.gates.map(({ id }) => [id, matched.includes(id) ? 'fires' : 'skips']));
  },
  engineBuild: (c, placed) => ({ fires: ids(placed, 'fires'), skips: ids(placed, 'skips') }),
});
