// sort-bins, mode multi-label: a card may carry several tags or none. Pick a card, tap a tag to put it on or take it off; "No tag" says it carries none.
// build = {tags: {cardId: [tagId]}}; a card with no entry is not placed yet, an empty list is "no tag".
import { t } from '../../i18n.js';
import { bins } from './bins.js';
import { nameOf, readable } from './parameter-tuning.js';

const NONE = 'none';
const listText = (v) => [v].flat().map(readable).join(', ');

export default bins({
  ask: () => t('bench.task.sort-bins.multi-label'),
  init: () => ({ tags: {} }),
  head: () => [t('bench.mlab.rule')],
  sections: (c, build) => [{
    key: 'cards',
    chips: c.cards.map(({ id, text, facts }) => ({
      id, label: text ?? readable(id), lines: Object.entries(facts).map(([fact, v]) => `${readable(fact)}: ${listText(v)}`),
    })),
    bays: [...c.tags.map((tag) => ({ id: tag.id, label: nameOf(tag), hint: `${readable(tag.fact)}: ${listText(tag.values)}` })),
      { id: NONE, label: t('bench.mlab.none'), hint: t('bench.mlab.noneHint') }],
    where: (id) => (build.tags[id] ? (build.tags[id].length ? build.tags[id] : [NONE]) : []),
  }],
  place({ build, held }, card, bay) {
    const had = build.tags[card];
    const next = bay === NONE ? [] : had?.includes(bay) ? had.filter((x) => x !== bay) : [...(had ?? []), bay];
    build.tags[card] = next;
    return JSON.stringify(had) === JSON.stringify(next) ? 'same' : true;
  },
  ready: (c, build) => c.cards.every(({ id }) => build.tags[id]),
  engineBuild: (c, build) => ({ tags: build.tags }),
  effects: ({ case: c }, consequence, left, ruling) => [
    ...ruling.corrections.map(({ card, tags }) => t('bench.mlab.fix', {
      card, tags: tags.length ? tags.map((id) => nameOf(c.tags.find((x) => x.id === id))).join(', ') : t('bench.mlab.noTag'),
    })),
    ...(ruling.corrections[0]?.misconception ? [t('bench.mistake', { mistake: ruling.corrections[0].misconception })] : []),
  ],
});
