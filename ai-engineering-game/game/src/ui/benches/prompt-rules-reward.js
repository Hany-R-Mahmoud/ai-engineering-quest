// Prompt-rules, reward-check and first-break modes: six rows, each with one tap-to-choose answer (a reward, or who fixes the failure) and one tick
// (reward hacking, or a post-training case). Generic: the wording comes from the case. Probes are off.
// build = {pick: {id: value}, marks: id[]}. Controls: choose:<id>:<value>, tick:<id>.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, isReward, markField, options, pickField } from '../../engine/families/prompt-rules-reward.js';

const label = (c, v) => (isReward(c) ? t('prw.reward', { n: v > 0 ? `+${v}` : String(v) }) : t(`prw.fix.${v}`));

const engineBuild = ({ case: c, build }) => ({ [pickField(c)]: { ...build.pick }, [markField(c)]: [...build.marks] });

export default {
  init: () => ({ pick: {}, marks: [] }),
  engineBuild,
  legal: ({ case: c }) => c.items.flatMap(({ id }) => [...options(c).map((v) => ({ id: `choose:${id}:${v}` })), { id: `tick:${id}` }]),
  act({ case: c, build }, id) {
    const [kind, rid, value] = id.split(':');
    if (!c.items.some((r) => r.id === rid)) return false;
    if (kind === 'choose' && options(c).includes(isReward(c) ? Number(value) : value)) {
      const v = isReward(c) ? Number(value) : value;
      if (build.pick[rid] === v) return 'same';
      build.pick[rid] = v;
      return true;
    }
    if (kind !== 'tick') return false;
    build.marks = build.marks.includes(rid) ? build.marks.filter((x) => x !== rid) : [...build.marks, rid];
    return true;
  },
  effects({ case: c, build }, consequence, left = null) {
    if (left === null) return [];
    const { ok, wrong } = check(c, engineBuild({ case: c, build }));
    if (ok) return [t('prw.right')];
    return wrong.map((key) => {
      const [kind, id] = key.split(':');
      if (kind === 'mark') return t(build.marks.includes(id) ? 'prw.extraMark' : 'prw.missingMark', { id, what: t(`prw.mark.${isReward(c) ? 'reward' : 'break'}`) });
      return build.pick[id] === undefined ? t('prw.wrongUnset', { id }) : t('prw.wrongPick', { id, set: label(c, build.pick[id]) });
    });
  },
  desk(game) {
    const { case: c, build } = game.state;
    const done = c.items.every(({ id }) => build.pick[id] !== undefined);
    const row = (r) => {
      const marked = build.marks.includes(r.id);
      return h('li.pw-row', null,
        h('p.pw-text', null, h('b', null, r.id), ' ', r.text),
        h('div.pw-choices', { role: 'group', 'aria-label': t('prw.choose', { id: r.id }) },
          ...options(c).map((v) => {
            const on = build.pick[r.id] === v;
            return h(`button.pw-pill${on ? '.on' : ''}`, { type: 'button', 'data-pr': `${r.id}-${v}`, 'data-ga-action': `choose:${r.id}:${v}`, 'aria-pressed': String(on), 'aria-label': `${r.id}: ${label(c, v)}` },
              h('span', { 'aria-hidden': 'true' }, on ? '✓' : ''), label(c, v));
          }),
          h(`button.pw-pill.pw-mark${marked ? '.on' : ''}`, { type: 'button', 'data-pr': `mark-${r.id}`, 'data-ga-action': `tick:${r.id}`, 'aria-pressed': String(marked), 'aria-label': `${r.id}: ${t(`prw.mark.${isReward(c) ? 'reward' : 'break'}`)}` },
            h('span', { 'aria-hidden': 'true' }, marked ? '✓' : ''), t(`prw.mark.${isReward(c) ? 'reward' : 'break'}`))));
    };
    return h('section.desk.pw-desk', { 'aria-label': t('prw.label') },
      h('div.capsule.pr.pw-capsule', null,
        h('p.pw-rule', null, c.rule),
        c.story ? h('p.pw-story', null, c.story) : null,
        h('p.pw-hint', null, t(isReward(c) ? 'prw.hintReward' : 'prw.hintBreak')),
        h('ol.pw-list', null, ...c.items.map(row))),
      h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !done },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  },
};
