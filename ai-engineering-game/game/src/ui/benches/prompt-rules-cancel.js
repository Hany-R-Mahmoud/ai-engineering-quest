// Prompt-rules, cancel-policy mode (Chapter 5): six cancellation requests. Decide cancel or refuse for each from the five ordered rules, then mark the
// requests whose expected cabin or insurance differs from the facts. Server facts decide; the reason and the expected values are only logged.
// build = {decisions: {id: 'cancel'|'refuse'}, logged: id[]}. Controls: decide:<id>:<cancel|refuse>, log:<id>.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check } from '../../engine/families/prompt-rules.js';

const CHOICES = ['cancel', 'refuse'];
const label = (id) => t(`pcancel.${id}`);
const expectedText = ({ cabin, insured }) => t('pcancel.expected', { cabin: t(`pcancel.cabin.${cabin}`), insured: t(insured ? 'pcancel.insured' : 'pcancel.uninsured') });

export default {
  init: () => ({ decisions: {}, logged: [] }),
  engineBuild: ({ build }) => ({ decisions: { ...build.decisions }, logged: [...build.logged] }),
  legal: ({ case: c }) => c.requests.flatMap(({ id }) => [...CHOICES.map((x) => ({ id: `decide:${id}:${x}` })), { id: `log:${id}` }]),
  act({ case: c, build }, id) {
    const [kind, rid, value] = id.split(':');
    if (!c.requests.some((r) => r.id === rid)) return false;
    if (kind === 'decide' && CHOICES.includes(value)) {
      if (build.decisions[rid] === value) return 'same';
      build.decisions[rid] = value;
      return true;
    }
    if (kind !== 'log') return false;
    build.logged = build.logged.includes(rid) ? build.logged.filter((x) => x !== rid) : [...build.logged, rid];
    return true;
  },
  effects({ case: c, build }, consequence, left = null) {
    if (left === null) return [];
    const { ok, answer, wrong } = check(c, { decisions: build.decisions, logged: build.logged });
    if (ok) return [t('pcancel.right')];
    return [
      ...wrong.map((id) => t('pcancel.wrong', { id, decision: label(answer.decisions[id]) })),
      ...(answer.logged.length === build.logged.length && answer.logged.every((id) => build.logged.includes(id)) ? [] : [t('pcancel.wrongLog', { ids: answer.logged.join(', ') || t('pcancel.none') })]),
    ];
  },
  desk(game) {
    const { case: c, build } = game.state;
    const done = c.requests.every(({ id }) => build.decisions[id]);
    const row = (r) => h('li.pc-row', null,
      h('p.pc-text', null, h('b', null, r.id), ' ', r.text),
      h('p.pc-meta', null, t('pcancel.reason', { reason: t(`pcancel.reason.${r.reason}`) }), ' · ', expectedText(r.expected)),
      h('div.pc-choices', { role: 'group', 'aria-label': t('pcancel.decide', { id: r.id }) },
        ...CHOICES.map((x) => {
          const on = build.decisions[r.id] === x;
          return h(`button.pc-pill${on ? '.on' : ''}`, { type: 'button', 'data-pr': `${r.id}-${x}`, 'data-ga-action': `decide:${r.id}:${x}`, 'aria-pressed': String(on) },
            h('span', { 'aria-hidden': 'true' }, on ? '✓' : ''), label(x));
        }),
        (() => {
          const on = build.logged.includes(r.id);
          return h(`button.pc-pill.pc-log${on ? '.on' : ''}`, { type: 'button', 'data-pr': `log-${r.id}`, 'data-ga-action': `log:${r.id}`, 'aria-pressed': String(on) },
            h('span', { 'aria-hidden': 'true' }, on ? '✓' : ''), t('pcancel.differs'));
        })()));
    return h('section.desk.pc-desk', { 'aria-label': t('pcancel.label') },
      h('div.capsule.pr.pc-capsule', null,
        h('p.pc-rule', null, c.rule),
        h('p.pc-hint', null, t('pcancel.hint')),
        h('ol.pc-list', null, ...c.requests.map(row))),
      h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !done },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  },
};
