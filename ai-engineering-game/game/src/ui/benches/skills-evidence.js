// skills, mode "evidence-draft": sort each required evidence key into Covered (has a present slip) or Missing (needs a present slip).
import { t } from '../../i18n.js';
import { solve } from '../../engine/families/skills.js';
import { twoBay } from './two-bay.js';
import { readable } from './parameter-tuning.js';

export default twoBay({
  prefix: 'evd',
  task: 'skills.evidence-draft',
  bays: ['present', 'missing'],
  head: (c) => [
    t('bench.evd.brief'),
    c.slips.length
      ? t('bench.evd.slips', { list: c.slips.map((s) => `${readable(s.key)} (${t(`bench.evd.state.${s.state}`)})`).join(', ') })
      : t('bench.evd.noSlips'),
  ],
  items: (c) => c.required.map((key) => ({
    id: key,
    label: readable(key),
    lines: [],
  })),
  expected: (c) => {
    const { missing } = solve(c);
    return Object.fromEntries(c.required.map((k) => [k, missing.includes(k) ? 'missing' : 'present']));
  },
  engineBuild: (c, placed) => ({
    missing: c.required.filter((k) => placed[k] === 'missing'),
    covered: c.required.filter((k) => placed[k] === 'present'),
  }),
});
