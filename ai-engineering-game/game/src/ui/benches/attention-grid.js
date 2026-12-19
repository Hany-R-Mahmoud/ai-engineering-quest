// Attention, mode "grid": patches under one reading rule. Spatial and scale rules sort each patch into read or masked, a compressed grid
// puts one summary token per block, a mass grid sorts patches into relevant and unrelated. build = {placed: {patchId: bay}}.
import { t } from '../../i18n.js';
import { solve, check } from '../../engine/families/attention.js';
import { twoBay } from './two-bay.js';
import { routeByCase } from './mode-plugin.js';

const label = (c, p) => t('bench.grid.patch', { n: c.patches.indexOf(p) + 1 });
const ids = (placed, bay) => Object.keys(placed).filter((id) => placed[id] === bay);
const fact = (c, p) => ({
  spatial: t('bench.grid.frame', { n: p.frame }),
  'scale-causal': t('bench.grid.scale', { n: p.scale }),
  compressed: t('bench.grid.block', { name: p.group }),
  mass: t('bench.grid.weight', { n: p.weight }),
})[c.rule];
const items = (c) => c.patches.map((p) => ({ id: p.id, label: label(c, p), lines: [fact(c, p)] }));

const common = {
  items,
  task: 'attention.grid',
  head: (c) => [t(`bench.grid.head.${c.rule}`, { frame: c.query?.frame, scale: c.query?.scale })],
};

const reading = twoBay({
  ...common,
  prefix: 'grid',
  bays: ['read', 'masked'],
  expected: (c) => {
    const { visible } = solve(c);
    return Object.fromEntries(c.patches.map(({ id }) => [id, visible.includes(id) ? 'read' : 'masked']));
  },
  engineBuild: (c, placed) => ({ visible: ids(placed, 'read'), masked: ids(placed, 'masked') }),
});

const mass = twoBay({
  ...common,
  prefix: 'gridmass',
  bays: ['relevant', 'unrelated'],
  expected: (c) => Object.fromEntries(c.patches.map((p) => [p.id, p.relevant ? 'relevant' : 'unrelated'])),
  engineBuild: (c, placed) => ({ relevant: ids(placed, 'relevant'), unrelated: ids(placed, 'unrelated') }),
  lines: (c, placed, text) => {
    const { placed: got } = check(c, { relevant: ids(placed, 'relevant'), unrelated: ids(placed, 'unrelated') });
    const key = solve(c);
    const v = { relevant: got.relevantMass, unrelated: got.unrelatedMass, keyRelevant: key.relevantMass, keyUnrelated: key.unrelatedMass };
    return [text(got.relevantMass === key.relevantMass && got.unrelatedMass === key.unrelatedMass ? 'sums.right' : 'sums.wrong', v)];
  },
  ok: (c, placed) => check(c, { relevant: ids(placed, 'relevant'), unrelated: ids(placed, 'unrelated') }).ok,
});

const compressed = twoBay({
  ...common,
  prefix: 'gridsum',
  bays: ['summary', 'folded'],
  expected: () => ({}),
  engineBuild: (c, placed) => ({ summary: ids(placed, 'summary') }),
  lines: (c, placed, text) => [...new Set(c.patches.map((p) => p.group))].map((group) => {
    const n = c.patches.filter((p) => p.group === group && placed[p.id] === 'summary').length;
    return text(n === 1 ? 'group.one' : n ? 'group.many' : 'group.none', { name: group });
  }),
  ok: (c, placed) => check(c, { summary: ids(placed, 'summary') }).ok,
});

export default routeByCase((c) => (c.rule === 'compressed' ? compressed : c.rule === 'mass' ? mass : reading));
