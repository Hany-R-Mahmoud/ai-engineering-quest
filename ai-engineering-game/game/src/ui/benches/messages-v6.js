// messages, volume 6 modes: objective-links, offset-links, shared-links, wire-replies.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, solve } from '../../engine/families/messages.js';
import { twoBay } from './two-bay.js';
import { keepDesk } from './keep-desk.js';
import { mistakeLine, words } from './mode-plugin.js';
import { readable } from './parameter-tuning.js';

const keep = keepDesk('.mb-capsule', 'mb');
const idsIn = (list, placed, bay) => list.filter((x) => placed[x] === bay);

const objectiveLinks = twoBay({
  prefix: 'ol',
  task: 'messages.objective-links',
  bays: ['sound', 'broken'],
  head: (c) => [
    t('bench.ol.plates', { list: c.plates.map((p) => `${words(p.id)}: ${words(p.objective)}`).join(' · ') }),
    ...(c.same?.length ? c.same.map((g) => t('bench.ol.same', { list: g.map(words).join(' = ') })) : []),
  ],
  items: (c) => {
    const obj = Object.fromEntries(c.plates.map((p) => [p.id, p.objective]));
    return c.links.map((l) => ({
      id: l.id,
      label: words(l.id),
      lines: [
        `${words(l.from)} → ${words(l.to)}`,
        `${words(obj[l.from])} · ${words(obj[l.to])}`,
      ],
    }));
  },
  expected: (c) => {
    const { sound } = solve(c);
    return Object.fromEntries(c.links.map((l) => [l.id, sound.includes(l.id) ? 'sound' : 'broken']));
  },
  engineBuild: (c, placed) => {
    const allIds = c.links.map((l) => l.id);
    const sound = idsIn(allIds, placed, 'sound');
    const broken = idsIn(allIds, placed, 'broken');
    return { sound, broken, aligned: sound.length + broken.length === allIds.length && broken.length === 0 };
  },
});

const wireReplies = twoBay({
  prefix: 'wr',
  task: 'messages.wire-replies',
  bays: ['reply', 'silent'],
  head: () => [t('bench.wr.brief')],
  items: (c) => c.frames.map((f, i) => ({
    id: f.ref,
    label: t('bench.wr.frame', { n: i + 1, name: words(f.ref) }),
    lines: [f.id === undefined || f.id === null ? t('bench.wr.noId') : t('bench.wr.hasId', { id: f.id })],
  })),
  expected: (c) => Object.fromEntries(c.frames.map((f) => [f.ref, f.id === undefined || f.id === null ? 'silent' : 'reply'])),
  engineBuild: (c, placed) => {
    const replies = c.frames.filter((f) => placed[f.ref] === 'reply').map((f) => ({ id: f.id ?? null, to: f.ref }));
    const silent = c.frames.filter((f) => placed[f.ref] === 'silent').map((f) => f.ref);
    return { replies, silent, sendsNothing: replies.length === 0 && silent.length === c.frames.length };
  },
});

const STEPS = [-5, -1, 1, 5];
const hasLink = (links, a, b) => links.some(([x, y]) => x === a && y === b);

const offsetLinks = {
  init: () => ({ rawIds: null, valid: null, links: [] }),
  legal({ case: c, build, held }) {
    return [
      ...STEPS.map((d) => ({ id: `raw:${d}` })),
      { id: held === 'window' ? 'cancel' : 'pick:window' },
      ...(held === 'window' ? [{ id: 'fit:yes' }, { id: 'fit:no' }] : []),
      ...(build.valid ? [
        ...c.tokens.map((_, i) => ({ id: held === i ? 'cancel' : `pick:${i}` })),
        ...(Number.isInteger(held) ? c.tokens.map((_, i) => ({ id: `link:${i}` })) : []),
        ...build.links.map(([a, b]) => ({ id: `cut:${a}:${b}` })),
      ] : []),
    ];
  },
  act(ctx, action) {
    const [kind, a, b] = action.split(':');
    const { build, case: c } = ctx;
    if (kind === 'raw') {
      const next = Math.min(50, Math.max(0, (build.rawIds ?? 0) + Number(a)));
      const same = build.rawIds === next;
      build.rawIds = next;
      return same ? 'same' : true;
    }
    if (kind === 'cancel') {
      ctx.held = null;
      return 'same';
    }
    if (kind === 'pick' && a === 'window') {
      ctx.held = a;
      return 'same';
    }
    if (kind === 'fit' && ctx.held === 'window') {
      const next = a === 'yes';
      const same = build.valid === next;
      build.valid = next;
      ctx.held = null;
      return same ? 'same' : true;
    }
    if (!build.valid) return false;
    if (kind === 'pick' && Number(a) >= 0 && Number(a) < c.tokens.length) {
      ctx.held = Number(a);
      return 'same';
    }
    if (kind === 'link' && Number.isInteger(ctx.held) && Number(a) >= 0 && Number(a) < c.tokens.length) {
      const pair = [ctx.held, Number(a)];
      ctx.held = null;
      build.links = hasLink(build.links, ...pair)
        ? build.links.filter(([x, y]) => !(x === pair[0] && y === pair[1]))
        : [...build.links, pair].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
      return true;
    }
    if (kind === 'cut') {
      build.links = build.links.filter(([x, y]) => !(x === Number(a) && y === Number(b)));
      return true;
    }
    return false;
  },
  engineBuild: ({ case: c, build }) => {
    const links = build.valid ? build.links : [];
    return {
      valid: build.valid,
      rawIds: build.rawIds,
      links,
      inputs: links.map(([a]) => c.tokens[a]),
      targets: links.map(([, b]) => c.tokens[b]),
    };
  },
  tags: (ctx, id) => (id === 'send' ? ctx.case.rules.map((r) => `${r}:${check(ctx.case, offsetLinks.engineBuild(ctx)).ok ? 'follow' : 'violate'}`) : []),
  ask: () => t('bench.task.messages.offset-links'),
  maxProbes: 0,
  effects({ case: c, build }, consequence, left, ruling) {
    const { ok, fields, answer } = check(c, offsetLinks.engineBuild({ case: c, build }));
    if (ok) return [t('bench.of.right')];
    const lines = [];
    if (!fields.rawIds) lines.push(t('bench.of.fix.rawIds', { key: answer.rawIds }));
    if (!fields.valid) lines.push(t(answer.valid ? 'bench.of.fix.fits' : 'bench.of.fix.short'));
    if (answer.valid && (!fields.links || !fields.inputs || !fields.targets)) {
      lines.push(t('bench.of.fix.links', { offset: c.offset ?? 1, start: (c.start ?? 0) + 1, len: c.contextLength }));
    }
    return [...lines, ...mistakeLine(t, 'bench.mistake', ruling)];
  },
  desk(game) {
    const { case: c, build, held } = game.state;
    const ready = build.rawIds !== null && build.valid !== null;
    const holdingWindow = held === 'window';
    const heldInput = Number.isInteger(held);
    const place = (fits, label) => h('button.mb-drop', {
      type: 'button', disabled: !holdingWindow, 'data-ga-action': holdingWindow ? `fit:${fits ? 'yes' : 'no'}` : null,
    }, h('b', null, t(label)), build.valid === fits ? h('small', null, t('bench.of.window')) : null);
    const stepBtn = (d) => h('button.mb-step', { type: 'button', 'data-mb': `raw-${d}`, 'data-ga-action': `raw:${d}` }, d > 0 ? `+${d}` : String(d));
    const cutRow = ([a, b]) => h('li', null,
      h('span', null, t('bench.of.link', { from: `${a + 1} (${c.tokens[a]})`, to: `${b + 1} (${c.tokens[b]})` })),
      h('button.mb-cut', { type: 'button', 'data-mb': `cut-${a}-${b}`, 'data-ga-action': `cut:${a}:${b}` }, t('bench.ml.cut')));
    return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
      h('div.capsule.mb-capsule', null,
        h('p.mb-brief', null, t('bench.of.brief', { len: c.contextLength, start: (c.start ?? 0) + 1, offset: c.offset ?? 1, have: c.tokens.length })),
        h('div.mb-blocks', { 'aria-label': t('bench.of.tape') }, ...c.tokens.map((tok, i) => h('span.mb-block', null, `${i + 1}: ${tok}`))),
        h('div.mb-dials', null,
          h('div.mb-dial', { role: 'group', 'aria-label': t('bench.of.rawLabel') },
            h('span.mb-dlabel', null, t('bench.of.rawLabel')),
            h('div.mb-dialrow', null, stepBtn(-5), stepBtn(-1), h('output.mb-read', null, build.rawIds === null ? '–' : String(build.rawIds)), stepBtn(1), stepBtn(5))),
          h('div.mb-dial', { role: 'group', 'aria-label': t('bench.of.fitLabel') },
            h('span.mb-dlabel', null, t('bench.of.fitLabel')),
            h('button.mb-chip', { type: 'button', 'data-ga-action': holdingWindow ? 'cancel' : 'pick:window',
              'aria-pressed': String(holdingWindow) }, t('bench.of.window')),
            h('div.mb-dialrow.wrap', null,
              place(true, 'bench.of.fitYes'), place(false, 'bench.of.fitNo')))),
        ...(build.valid ? [
          h('div.mb-cols', null,
            h('section.mb-col', { 'aria-label': t('bench.of.inputs') }, h('h3.mb-cap', null, t('bench.of.inputs')),
              ...c.tokens.map((tok, i) => h('button.mb-chip', { type: 'button', 'data-mb': `in-${i}`, 'data-ga-action': held === i ? 'cancel' : `pick:${i}`, 'aria-pressed': String(held === i) }, h('b', null, `${i + 1}: ${tok}`)))),
            h('section.mb-col', { 'aria-label': t('bench.of.targets') }, h('h3.mb-cap', null, t('bench.of.targets')),
              ...c.tokens.map((tok, i) => h('button.mb-chip.mb-mention', { type: 'button', 'data-mb': `out-${i}`, disabled: !heldInput, 'data-ga-action': heldInput ? `link:${i}` : null, 'aria-pressed': String(heldInput && hasLink(build.links, held, i)) }, h('b', null, `${i + 1}: ${tok}`))))),
          h('ul.mb-links', { 'aria-label': t('bench.ml.links') }, ...(build.links.length ? build.links.map(cutRow) : [h('li.mb-none', null, t('bench.ml.noLinks'))])),
        ] : [])),
      held !== null
        ? h('p.hint.held', null, holdingWindow ? t('bench.of.placeWindow') : t('bench.of.held', { n: held + 1, tok: c.tokens[held] }), h('button.putdown', { type: 'button', 'data-ga-action': 'cancel' }, t('bench.cancel')))
        : h('p.hint', null, t(build.valid ? 'bench.of.wireHint' : 'bench.of.hint')),
      h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !ready },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  },
  after: (root, game) => keep(root, game),
};

function tiedGroups(c) {
  const by = new Map();
  for (const s of c.sockets) {
    if (!by.has(s.backing)) by.set(s.backing, []);
    by.get(s.backing).push(s.id);
  }
  return [...by.values()].filter((g) => g.length > 1);
}

const sharedLinks = {
  init: (c) => ({ values: Object.fromEntries(c.sockets.map((s) => [s.id, null])) }),
  legal: ({ case: c }) => c.sockets.flatMap((s) => STEPS.map((d) => ({ id: `val:${s.id}:${d}` }))),
  act({ case: c, build }, action) {
    const [kind, a, b] = action.split(':');
    if (kind === 'val' && c.sockets.some((s) => s.id === a)) {
      const next = Math.min(50, Math.max(-50, (build.values[a] ?? 0) + Number(b)));
      const same = build.values[a] === next;
      build.values[a] = next;
      return same ? 'same' : true;
    }
    return false;
  },
  engineBuild: ({ case: c, build }) => ({
    values: build.values,
    tied: tiedGroups(c),
    inSync: Object.values(build.values).every((value) => value !== null) && new Set(Object.values(build.values)).size === 1,
  }),
  tags: (ctx, id) => (id === 'send' ? ctx.case.rules.map((r) => `${r}:${check(ctx.case, sharedLinks.engineBuild(ctx)).ok ? 'follow' : 'violate'}`) : []),
  ask: () => t('bench.task.messages.shared-links'),
  maxProbes: 0,
  effects({ case: c, build }, consequence, left, ruling) {
    const { ok, fields, answer } = check(c, sharedLinks.engineBuild({ case: c, build }));
    if (ok) return [t('bench.sh.right')];
    const lines = c.sockets.filter((s) => left.includes(s.id)).map((s) => t('bench.sh.fix.val', { id: readable(s.id), backing: s.backing, key: answer.values[s.id] }));
    if (!fields.inSync) lines.push(t(answer.inSync ? 'bench.sh.fix.syncYes' : 'bench.sh.fix.syncNo'));
    return [...lines, ...mistakeLine(t, 'bench.mistake', ruling)];
  },
  desk(game) {
    const { case: c, build } = game.state;
    const ready = c.sockets.every((s) => build.values[s.id] !== null);
    const stepBtn = (id, d) => h('button.mb-step', { type: 'button', 'data-mb': `val-${id}-${d}`, 'data-ga-action': `val:${id}:${d}` }, d > 0 ? `+${d}` : String(d));
    return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
      h('div.capsule.mb-capsule', null,
        h('p.mb-brief', null, t('bench.sh.brief')),
        h('p.mb-brief', null, t('bench.sh.blocks', { list: Object.entries(c.blocks).map(([k, v]) => `${k} = ${v}`).join(' · ') })),
        h('p.mb-brief', null, c.updates.length
          ? t('bench.sh.updates', { list: c.updates.map((u) => `${readable(u.socket)} ${u.delta >= 0 ? `+${u.delta}` : u.delta}`).join(', ') })
          : t('bench.sh.noUpdates')),
        h('div.mb-dials', null, ...c.sockets.map((s) => h('div.mb-dial', { role: 'group', 'aria-label': readable(s.id) },
          h('span.mb-dlabel', null, readable(s.id)),
          h('small.mb-tag', null, t('bench.sh.backing', { id: s.backing })),
          h('div.mb-dialrow', null, stepBtn(s.id, -5), stepBtn(s.id, -1), h('output.mb-read', null, build.values[s.id] === null ? '–' : String(build.values[s.id])), stepBtn(s.id, 1), stepBtn(s.id, 5))))),
        ready ? h('p.mb-brief', null, t(sharedLinks.engineBuild({ case: c, build }).inSync ? 'bench.sh.syncYes' : 'bench.sh.syncNo')) : null),
      h('p.hint', null, t('bench.sh.hint')),
      h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !ready },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  },
  after: (root, game) => keep(root, game),
};

export default { objectiveLinks, offsetLinks, sharedLinks, wireReplies };
