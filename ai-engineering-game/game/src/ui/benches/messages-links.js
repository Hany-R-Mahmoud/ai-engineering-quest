// Messages, default mode over references: tie each reference to the mention it stands for. Pick a reference, then tap a mention to link
// it (tap it again to cut the link). A reference may only look before or after itself when its card says so.
// build = {links: [[referenceId, mentionId], ...]}. Controls: pick:<reference>, link:<mention>, cut:<reference>:<mention>, cancel.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check } from '../../engine/families/messages.js';
import { mistakeLine } from './mode-plugin.js';
import { keepDesk } from './keep-desk.js';

const keep = keepDesk('.mb-capsule', 'mb');
const words = (id) => id.replaceAll('-', ' ');
const shown = (x) => (x.value ?? x.text ?? words(x.id));
const has = (links, from, to) => links.some(([a, b]) => a === from && b === to);
const engineBuild = ({ build }) => ({ links: build.links.map(([from, to]) => ({ from, to })) });

function legal({ case: c, build, held }) {
  return [
    ...c.references.map(({ id }) => ({ id: held === id ? 'cancel' : `pick:${id}` })),
    ...(held ? c.mentions.map(({ id }) => ({ id: `link:${id}` })) : []),
    ...build.links.map(([from, to]) => ({ id: `cut:${from}:${to}` })),
  ];
}

function act(ctx, id) {
  const [kind, a, b] = id.split(':');
  const { build } = ctx;
  if (kind === 'pick') ctx.held = a;
  else if (kind === 'cancel') ctx.held = null;
  else if (kind === 'link') {
    const link = [ctx.held, a];
    ctx.held = null;
    build.links = has(build.links, ...link) ? build.links.filter(([x, y]) => !(x === link[0] && y === link[1])) : [...build.links, link];
    return true;
  } else if (kind === 'cut') build.links = build.links.filter(([x, y]) => !(x === a && y === b));
  else return false;
  return kind === 'cut' ? true : 'same';
}

function effects({ case: c, build }, consequence, left, ruling) {
  const { ok, wrong } = check(c, engineBuild({ build }));
  const pair = ({ from, to }) => ({ from: words(from), to: words(to) });
  if (ok) return [t('bench.ml.right')];
  return [
    ...wrong.missing.map((l) => t('bench.ml.missing', pair(l))),
    ...wrong.extra.map((l) => t('bench.ml.extra', pair(l))),
    ...mistakeLine(t, 'bench.ml.mistake', ruling),
  ];
}

function desk(game) {
  const { case: c, build, held } = game.state;
  const near = (side) => (side === 'before' || side === 'after' ? t(`bench.ml.${side}`) : t('bench.ml.either'));
  const refCard = (r) => h('button.mb-chip', { type: 'button', 'data-mb': `ref-${r.id}`, 'data-ga-action': held === r.id ? 'cancel' : `pick:${r.id}`, 'aria-pressed': String(held === r.id), 'aria-label': t('bench.ml.refAriaShown', { id: words(r.id), value: shown(r), at: r.position, side: near(r.direction) }) },
    h('b', null, words(r.id)), h('small', null, t('bench.ml.at', { n: r.position })), h('small', null, t('bench.ml.shows', { value: shown(r) })), h('small', null, near(r.direction)),
    build.links.some(([from]) => from === r.id) ? h('small.mb-count', null, t('bench.ml.linked', { n: build.links.filter(([from]) => from === r.id).length })) : null);
  const mentionCard = (m) => h('button.mb-chip.mb-mention', { type: 'button', 'data-mb': `mention-${m.id}`, disabled: !held, 'data-ga-action': held ? `link:${m.id}` : null, 'aria-pressed': String(held ? has(build.links, held, m.id) : false), 'aria-label': t('bench.ml.mentionAriaShown', { id: words(m.id), value: shown(m), at: m.position }) },
    h('b', null, words(m.id)), h('small', null, t('bench.ml.at', { n: m.position })), h('small', null, t('bench.ml.shows', { value: shown(m) })));
  const byAt = (list) => [...list].sort((a, b) => a.position - b.position);
  const cut = ([from, to]) => h('li', null, h('span', null, t('bench.ml.link', { from: words(from), to: words(to) })),
    h('button.mb-cut', { type: 'button', 'data-mb': `cut-${from}-${to}`, 'data-ga-action': `cut:${from}:${to}`, 'aria-label': t('bench.ml.cutAria', { from: words(from), to: words(to) }) }, t('bench.ml.cut')));
  return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.mb-capsule', null,
      h('p.mb-brief', null, t('bench.ml.brief')),
      h('div.mb-cols', null,
        h('section.mb-col', { 'aria-label': t('bench.ml.refs') }, h('h3.mb-cap', null, t('bench.ml.refs')), ...byAt(c.references).map(refCard)),
        h('section.mb-col', { 'aria-label': t('bench.ml.mentions') }, h('h3.mb-cap', null, t('bench.ml.mentions')), ...byAt(c.mentions).map(mentionCard))),
      h('ul.mb-links', { 'aria-label': t('bench.ml.links') }, ...(build.links.length ? build.links.map(cut) : [h('li.mb-none', null, t('bench.ml.noLinks'))]))),
    held
      ? h('p.hint.held', null, t('bench.ml.held', { id: words(held) }), h('button.putdown', { type: 'button', 'data-ga-action': 'cancel' }, t('bench.cancel')))
      : h('p.hint', null, t('bench.ml.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

export default {
  init: () => ({ links: [] }),
  legal,
  act,
  tags: (ctx, id) => (id === 'send' ? ctx.case.rules.map((rule) => `${rule}:${check(ctx.case, engineBuild(ctx)).ok ? 'follow' : 'violate'}`) : []),
  engineBuild,
  ask: () => t('bench.task.messages.links'),
  maxProbes: 0,
  effects,
  desk,
  after: (root, game) => keep(root, game),
};
