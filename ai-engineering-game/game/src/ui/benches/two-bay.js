// A bench with items and two bays: tap-pick an item, tap a bay (or drag it there); tap a placed item to pick it up again.
// Used by the injection trust-gate and compression compress-keep modes. build = {placed: {itemId: bayKey}}; an item left in the tray is wrong.
// config: {prefix, bays: [keyA, keyB], items(c) -> [{id, label, lines[]}], head(c) -> string[], expected(c) -> {itemId: bayKey}, engineBuild(c, placed), task,
//   lines?(c, placed, text) -> string[] and ok?(c, placed) -> bool: when the right placement is not one fixed bay per item}
// Text keys: bench.<prefix>.bay.<key>, .bayHint.<key>, .tray, .trayEmpty, .hold, .held, .right, .wrong, .wrongUnset, .mistake; a key the bench lacks reads bench.bay.<key>.
// The mistake line and the per-item lines can be left to the shared keys; bays always need their own.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { mistakeLine } from './mode-plugin.js';
import { keepDesk } from './keep-desk.js';

export function twoBay(config) {
  const { prefix } = config;
  const baysOf = (c) => (typeof config.bays === 'function' ? config.bays(c) : config.bays); // a bay list drawn from the case (config.bayName names them)
  const keep = keepDesk('.mb-capsule', 'mb');
  // a key the bench does not own falls back to the shared line in bench.bay.*
  const mistakeKey = () => (t(`bench.${prefix}.mistake`) === `bench.${prefix}.mistake` ? 'bench.bay.mistake' : `bench.${prefix}.mistake`); // read late: strings load after the benches
  const text = (key, vars) => {
    const own = `bench.${prefix}.${key}`;
    const v = t(own, vars);
    return v === own ? t(`bench.bay.${key}`, vars) : v;
  };

  function legal({ case: c, held }) {
    return [
      ...config.items(c).map(({ id }) => ({ id: held === id ? 'cancel' : `pick:${id}` })),
      ...(held ? baysOf(c).map((bay) => ({ id: `bay:${bay}` })) : []),
    ];
  }

  function act(ctx, id) {
    // ids may hold colons (a state update is `0:messages`), so only the first one splits
    const cut = id.indexOf(':');
    const [kind, a] = cut < 0 ? [id, undefined] : [id.slice(0, cut), id.slice(cut + 1)];
    if (kind === 'pick') ctx.held = a;
    else if (kind === 'cancel') ctx.held = null;
    else if (kind === 'bay') {
      const same = ctx.build.placed[ctx.held] === a;
      ctx.build.placed[ctx.held] = a;
      ctx.held = null;
      return same ? 'same' : true;
    } else return false;
    return 'same';
  }

  const bayName = (bay) => config.bayName?.(bay) ?? text(`bay.${bay}`);

  function desk(game) {
    const { case: c, build, held } = game.state;
    const items = config.items(c);
    const chip = (item) => h('button.mb-chip', {
      type: 'button', 'data-mb': `item-${item.id}`, 'data-ga-action': held === item.id ? 'cancel' : `pick:${item.id}`,
      'aria-pressed': String(held === item.id), 'aria-label': `${item.label}. ${item.lines.join('. ')}`,
    }, h('b', null, item.label), ...item.lines.map((line) => h('small', null, line)));
    const inBay = (bay) => items.filter(({ id }) => build.placed[id] === bay);
    const loose = items.filter(({ id }) => !build.placed[id]);
    const bayView = (bay) => h('div.mb-bay', { 'data-mb': `bay-${bay}` },
      h('button.mb-drop', { type: 'button', disabled: !held, 'data-ga-action': held ? `bay:${bay}` : null, 'data-mb': `drop-${bay}`, 'aria-label': bayName(bay) },
        h('b', null, bayName(bay)), ...(config.bayName ? [] : [h('small', null, text(`bayHint.${bay}`))])),
      ...inBay(bay).map(chip));
    return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
      h('div.capsule.mb-capsule', null,
        ...config.head(c).map((line) => h('p.mb-brief', null, line)),
        h('div.mb-tray', { 'aria-label': text('tray') }, h('h3.mb-cap', null, text('tray')), ...(loose.length ? loose.map(chip) : [h('p.mb-none', null, text('trayEmpty'))])),
        h('div.mb-bays', null, ...baysOf(c).map(bayView))),
      held
        ? h('p.hint.held', null, text('held'), h('button.putdown', { type: 'button', 'data-ga-action': 'cancel' }, t('bench.cancel')))
        : h('p.hint', null, text('hold')),
      h('button.lever', { type: 'button', 'data-ga-action': 'send' },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  }

  function effects({ case: c, build }, consequence, left, ruling) {
    if (config.lines) return [...config.lines(c, build.placed, text), ...(config.ok(c, build.placed) ? [] : mistakeLine(t, mistakeKey(), ruling))];
    const want = config.expected(c);
    const lines = config.items(c).map(({ id, label }) => {
      const set = build.placed[id];
      if (set === want[id]) return text('right', { item: label, bay: bayName(set) });
      return set ? text('wrong', { item: label, set: bayName(set), key: bayName(want[id]) }) : text('wrongUnset', { item: label, key: bayName(want[id]) });
    });
    return [...lines, ...(lines.length && Object.keys(want).some((id) => build.placed[id] !== want[id]) ? mistakeLine(t, mistakeKey(), ruling) : [])];
  }

  return {
    init: () => ({ placed: {} }),
    legal,
    act,
    tags: (ctx, id) => (id === 'send' ? ctx.fam.actionTags(ctx.case, config.engineBuild(ctx.case, ctx.build.placed)) : []),
    engineBuild: ({ case: c, build }) => config.engineBuild(c, build.placed),
    ask: () => t(`bench.task.${config.task}`),
    maxProbes: 0,
    effects,
    desk,
    after: (root, game) => keep(root, game),
  };
}
