// Prefix-cache, mode "speculative": a cheap draft model proposed tokens and the verifier checks them one by one against a random draw.
// Put the cut after the last draft token the verifier keeps, then tap the token the verifier adds there (or none). The readout shows the
// output the cut and token would give, never whether it is right. build = {cut, token}: cut null until placed (0 is real); token undefined
// until tapped, null for none. Controls: cut:<n>, token:<name>, token:none.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, emitChoices } from '../../engine/families/prefix-cache.js';
import { mistakeLine } from './mode-plugin.js';
import { keepDesk } from './keep-desk.js';

const keep = keepDesk('.mb-capsule', 'mb');
const engineBuild = ({ build }) => (build.cut === null ? {} : { cut: build.cut, token: build.token });
const row = (dist) => Object.entries(dist).map(([tok, p]) => `${tok} ${p}`).join(', ');

const legal = ({ case: c, build }) => [
  ...Array.from({ length: c.steps.length + 1 }, (_, n) => ({ id: `cut:${n}` })),
  ...(build.cut === null ? [] : [...emitChoices(c, build.cut), 'none'].map((tok) => ({ id: `token:${tok}` }))),
];

function act({ case: c, build }, id) {
  const [kind, value] = id.split(':');
  if (kind === 'cut' && Number(value) >= 0 && Number(value) <= c.steps.length) {
    const same = build.cut === Number(value);
    build.cut = Number(value);
    if (!same) build.token = undefined; // a token belongs to the step it was tapped for
    return same ? 'same' : true;
  }
  if (kind === 'token' && build.cut !== null && [...emitChoices(c, build.cut), 'none'].includes(value)) {
    const next = value === 'none' ? null : value;
    const same = build.token === next;
    build.token = next;
    return same ? 'same' : true;
  }
  return false;
}

const outputOf = (c, build) => (build.cut === null ? null : [...c.steps.slice(0, build.cut).map((s) => s.draft), ...(build.token ? [build.token] : [])]);

function effects({ case: c, build }, consequence, left, ruling) {
  const { ok, fields, answer } = check(c, engineBuild({ build }));
  if (build.cut === null || build.token === undefined) return [t('bench.sp.unset')];
  const lines = [t('bench.sp.result', { list: outputOf(c, build).join(', ') || t('bench.sp.empty') })];
  if (ok) return [...lines, t('bench.sp.right')];
  return [...lines, t(fields.acceptedCount ? 'bench.sp.wrongToken' : build.cut > answer.acceptedCount ? 'bench.sp.tooMany' : 'bench.sp.tooFew'), ...mistakeLine(t, 'bench.sp.mistake', ruling)];
}

function desk(game) {
  const { case: c, build } = game.state;
  const seam = (n, label, text) => h('button.mb-seam', { type: 'button', 'data-mb': `cut-${n}`, 'data-ga-action': `cut:${n}`, 'aria-pressed': String(build.cut === n), 'aria-label': label },
    h('span', { 'aria-hidden': 'true' }, build.cut === n ? '✂ ' : ''), text);
  const rows = c.steps.map((step, i) =>
    h(`div.mb-draft${build.cut !== null && i >= build.cut ? '.gone' : ''}`, null,
      h('span.mb-info', null,
        h('b', null, t('bench.sp.step', { n: i + 1, token: step.draft })),
        h('small', null, t('bench.sp.draft', { row: row(step.p) })),
        h('small', null, t('bench.sp.verifier', { row: row(step.q) })),
        h('small', null, t('bench.sp.draws', { accept: step.acceptDraw, residual: step.residualDraw }))),
      seam(i, t('bench.sp.cutBefore', { n: i + 1 }), t('bench.sp.cutHere'))));
  const choices = build.cut === null ? [] : [...emitChoices(c, build.cut), 'none'];
  const chip = (tok) => h('button.mb-chip', { type: 'button', 'data-mb': `token-${tok}`, 'data-ga-action': `token:${tok}`, 'aria-pressed': String((tok === 'none' ? null : tok) === build.token) },
    h('b', null, tok === 'none' ? t('bench.sp.none') : tok));
  const out = outputOf(c, build);
  return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.mb-capsule', null,
      h('p.mb-brief', null, t('bench.sp.brief')),
      h('div.mb-drafts', { 'aria-label': t('bench.sp.steps') }, ...rows, seam(c.steps.length, t('bench.sp.cutAfter'), t('bench.sp.cutAfter'))),
      ...(c.bonus ? [h('p.mb-brief', null, t('bench.sp.bonus', { row: row(c.bonus.q), draw: c.bonus.draw }))] : []),
      h('div.mb-tray', { 'aria-label': t('bench.sp.addsCap') }, h('h3.mb-cap', null, t('bench.sp.addsCap')),
        ...(choices.length ? choices.map(chip) : [h('p.mb-none', null, t('bench.sp.cutFirst'))])),
      h('p.mb-read', { role: 'status' }, out && build.token !== undefined ? t('bench.sp.result', { list: out.join(', ') || t('bench.sp.empty') }) : t('bench.sp.unset'))),
    h('p.hint', null, t('bench.sp.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

export default {
  init: () => ({ cut: null, token: undefined }),
  legal,
  act,
  tags: (ctx, id) => (id === 'send' ? ctx.fam.actionTags(ctx.case, engineBuild(ctx)) : []),
  engineBuild,
  ask: () => t('bench.task.prefix-cache.speculative'),
  maxProbes: 0,
  effects,
  desk,
  after: (root, game) => keep(root, game),
};
