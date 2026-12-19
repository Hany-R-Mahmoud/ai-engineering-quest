// run-loop, mode "retry-timeline": trace attempts across fallback tracks and exponential backoff; stop where the loop ends,
// set how it ends, and dial the total wait elapsed.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, retryTimelineSteps } from '../../engine/families/run-loop.js';
import { keepDesk } from './keep-desk.js';
import { mistakeLine } from './mode-plugin.js';
import { readable } from './parameter-tuning.js';

const keep = keepDesk('.mb-capsule', 'mb');
const RESULTS = ['success', 'rejected', 'exhausted'];
const STEPS = [-200, -50, -10, -1, 1, 10, 50, 200];

const outcomeLabel = (out) => (out === 'quality' ? t('bench.rlr.quality') : String(out));
const shownAttempts = (c) => Math.min(c.maxAttempts, c.outcomes.length);

export default {
  init: () => ({ attempts: null, result: null, endsAt: null }),
  legal: ({ case: c, build, held }) => [
    ...Array.from({ length: shownAttempts(c) }, (_, i) => ({ id: `stop:${i + 1}` })),
    ...(build.attempts === null ? [] : [{ id: held ? 'cancel' : 'pick:outcome' }]),
    ...(held ? RESULTS.map((r) => ({ id: `result:${r}` })) : []),
    ...STEPS.map((d) => ({ id: `ends:${d}` })),
  ],
  act(ctx, action) {
    const { case: c, build } = ctx;
    const [kind, arg] = action.split(':');
    if (kind === 'pick' || kind === 'cancel') {
      ctx.held = kind === 'pick' ? 'outcome' : null;
      return 'same';
    }
    if (kind === 'stop') {
      const n = Number(arg);
      if (!Number.isInteger(n) || n < 1 || n > shownAttempts(c)) return false;
      const same = build.attempts === n;
      build.attempts = n;
      if (!same) {
        ctx.held = null;
        build.result = null;
      }
      return same ? 'same' : true;
    }
    if (kind === 'result' && RESULTS.includes(arg)) {
      const same = build.result === arg;
      build.result = arg;
      ctx.held = null;
      return same ? 'same' : true;
    }
    if (kind === 'ends') {
      const next = Math.min(100000, Math.max(0, (build.endsAt ?? 0) + Number(arg)));
      const same = build.endsAt === next;
      build.endsAt = next;
      return same ? 'same' : true;
    }
    return false;
  },
  engineBuild: ({ case: c, build }) => ({
    attempts: build.attempts,
    result: build.result,
    endsAt: build.endsAt,
    timeline: build.attempts == null ? null : retryTimelineSteps(c, build.attempts).timeline,
  }),
  tags: (ctx, id) => (id === 'send' ? ctx.case.rules.map((r) => `${r}:${check(ctx.case, {
    attempts: ctx.build.attempts,
    result: ctx.build.result,
    endsAt: ctx.build.endsAt,
    timeline: ctx.build.attempts == null ? null : retryTimelineSteps(ctx.case, ctx.build.attempts).timeline,
  }).ok ? 'follow' : 'violate'}`) : []),
  ask: () => t('bench.task.run-loop.retry-timeline'),
  maxProbes: 0,
  effects({ case: c, build }, consequence, left, ruling) {
    const { ok, fields, answer } = check(c, {
      attempts: build.attempts,
      result: build.result,
      endsAt: build.endsAt,
      timeline: build.attempts == null ? null : retryTimelineSteps(c, build.attempts).timeline,
    });
    if (ok) return [t('bench.rlr.right')];
    const lines = [];
    if (!fields.attempts) lines.push(t('bench.rlr.fix.attempts', { set: build.attempts ?? t('bench.rlr.unset'), key: answer.attempts }));
    if (!fields.result) lines.push(t('bench.rlr.fix.result', { key: t(`bench.rlr.res.${answer.result}`) }));
    if (!fields.endsAt) lines.push(t('bench.rlr.fix.endsAt', { set: build.endsAt ?? t('bench.rlr.unset'), key: answer.endsAt }));
    return [...lines, ...mistakeLine(t, 'bench.mistake', ruling)];
  },
  desk(game) {
    const { case: c, build, held } = game.state;
    const ready = build.attempts !== null && build.result !== null && build.endsAt !== null;
    const dock = (result) => h('button.mb-drop', { type: 'button', disabled: !held, 'data-ga-action': held ? `result:${result}` : null },
      h('b', null, t(`bench.rlr.res.${result}`)),
      build.result === result ? h('small', null, t('bench.rlr.slip', { n: build.attempts })) : null);
    const stepBtn = (d) => h('button.mb-step', { type: 'button', 'data-mb': `ends-${d}`, 'data-ga-action': `ends:${d}` }, d > 0 ? `+${d}` : String(d));
    const row = (n) => {
      const provider = c.tracks[n % c.tracks.length];
      const out = c.outcomes[n];
      const on = build.attempts === n + 1;
      const gone = build.attempts !== null && n + 1 > build.attempts;
      return h(`li.mb-event${gone ? '.gone' : ''}`, null,
        h('b.mb-num', null, String(n + 1)),
        h('span', null, t('bench.rlr.row', { track: readable(provider), outcome: outcomeLabel(out) })),
        h('button.mb-seam', { type: 'button', 'data-mb': `stop-${n + 1}`, 'data-ga-action': `stop:${n + 1}`, 'aria-pressed': String(on) },
          h('span', { 'aria-hidden': 'true' }, on ? '✓ ' : ''), t('bench.rlr.endsHere')));
    };
    const capText = c.maxWait == null ? t('bench.rlr.noCap') : t('bench.rlr.cap', { n: c.maxWait });
    return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
      h('div.capsule.mb-capsule', null,
        h('p.mb-brief', null, t('bench.rlr.brief', { tracks: c.tracks.map(readable).join(' → '), max: c.maxAttempts, base: c.baseWait, factor: c.factor ?? 2, cap: capText })),
        h('ol.mb-tape', { 'aria-label': t('bench.rlr.tape') }, ...Array.from({ length: shownAttempts(c) }, (_, n) => row(n))),
        h('div.mb-dial', { role: 'group', 'aria-label': t('bench.rlr.resultLabel') },
          h('span.mb-dlabel', null, t('bench.rlr.resultLabel')),
          build.attempts === null ? null : h('button.mb-chip', {
            type: 'button', 'data-ga-action': held ? 'cancel' : 'pick:outcome', 'aria-pressed': String(Boolean(held)),
          }, t('bench.rlr.slip', { n: build.attempts })),
          h('div.mb-dialrow.wrap', null, ...RESULTS.map(dock))),
        h('div.mb-dial', { role: 'group', 'aria-label': t('bench.rlr.endsLabel') },
          h('span.mb-dlabel', null, t('bench.rlr.endsLabel')),
          h('div.mb-dialrow.wrap', null,
            ...STEPS.filter((d) => d < 0).map(stepBtn),
            h('output.mb-read', null, build.endsAt === null ? '–' : String(build.endsAt)),
            ...STEPS.filter((d) => d > 0).map(stepBtn)))),
      h('p.hint', null, t('bench.rlr.hint')),
      h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !ready },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  },
  after: (root, game) => keep(root, game),
};
