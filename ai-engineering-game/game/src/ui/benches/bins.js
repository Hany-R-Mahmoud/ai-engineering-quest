// A bench of chips and bays in one or more sections: tap-pick a chip, tap a bay (or drag it there); tap a placed chip to pick it up again.
// Used by the volume 5 modes: sort-bins multi-label, status-bar limits, skills library, retry-ledger recovery. Parts are the shared .mb-* kit (mode-bench.css).
// config:
//   text(key, vars)            player text of the mode (the bench's own prefix)
//   ask(c)                     the task line
//   init(c)                    a fresh build
//   head(c, build) -> string[] facts the player reads before the sections
//   sections(c, build) -> [{ key, title?, note?, dense?, chips: [{id, label, lines[]}], bays: [{id, label, hint?}], where(chipId) -> bayId[] }]
//        chips only drop on the bays of their own section; where() lists the bays a chip sits in (none = still in the tray)
//   place(ctx, chipId, bayId) -> true | 'same'   mutates ctx.build
//   ready(c, build) -> boolean  Send is live only when this holds
//   engineBuild(c, build) -> engine build;  effects(ctx, consequence, left, ruling) -> string[]
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { keepDesk } from './keep-desk.js';

export function bins(config) {
  const keep = keepDesk('.mb-capsule', 'mb');

  const sectionOf = (ctx, chipId) => config.sections(ctx.case, ctx.build).find((s) => s.chips.some((x) => x.id === chipId));

  function legal(ctx) {
    const all = config.sections(ctx.case, ctx.build);
    return [
      ...all.flatMap((s) => s.chips.map(({ id }) => ({ id: ctx.held === id ? 'cancel' : `pick:${id}` }))),
      ...(ctx.held ? (sectionOf(ctx, ctx.held)?.bays ?? []).map(({ id }) => ({ id: `bay:${id}` })) : []),
    ];
  }

  function act(ctx, id) {
    if (!legal(ctx).some((a) => a.id === id)) return false;
    const [kind, arg] = id.split(':');
    if (kind === 'pick') ctx.held = arg;
    else if (kind === 'cancel') ctx.held = null;
    else {
      const moved = config.place(ctx, ctx.held, arg);
      ctx.held = null;
      return moved;
    }
    return 'same';
  }

  function desk(game) {
    const { case: c, build, held } = game.state;
    const sections = config.sections(c, build);
    const mine = held ? sectionOf(game.state, held) : null;
    const chip = (x) => h('button.mb-chip', {
      type: 'button', 'data-mb': `item-${x.id}`, 'data-ga-action': held === x.id ? 'cancel' : `pick:${x.id}`,
      'aria-pressed': String(held === x.id),
      'aria-label': t(held === x.id ? 'bench.bin.putDown' : 'bench.bin.pick', { what: [x.label, ...x.lines].join('. ') }),
    }, h('b', null, x.label), ...x.lines.map((line) => h('small', null, line)));
    const bay = (s, b) => {
      const live = mine?.key === s.key;
      return h('div.mb-bay', { 'data-mb': `bay-${b.id}` },
        h('button.mb-drop', {
          type: 'button', disabled: !live, 'data-ga-action': live ? `bay:${b.id}` : null, 'data-mb': `drop-${b.id}`,
          'aria-label': t('bench.bin.dropIn', { bay: b.label }),
        }, h('b', null, b.label), b.hint ? h('small', null, b.hint) : null),
        ...s.chips.filter((x) => s.where(x.id).includes(b.id)).map(chip));
    };
    const view = (s) => {
      const loose = s.chips.filter((x) => !s.where(x.id).length);
      return h(`section.mb-section${s.dense ? '.mb-dense' : ''}`, { 'data-mb-section': s.key },
        s.title ? h('h3.mb-cap', null, s.title) : null,
        s.note ? h('p.mb-brief', null, s.note) : null,
        loose.length ? h('div.mb-tray', { 'aria-label': t('bench.bin.tray') }, ...loose.map(chip)) : null,
        h('div.mb-bays', null, ...s.bays.map((b) => bay(s, b))));
    };
    return h('section.desk.mb-desk', { 'aria-label': t('bench.customer') },
      h('div.capsule.mb-capsule', null, ...config.head(c, build).map((line) => h('p.mb-brief', null, line)), ...sections.map(view)),
      held
        ? h('p.hint.held', null, t('bench.bin.held'), h('button.putdown', { type: 'button', 'data-ga-action': 'cancel' }, t('bench.cancel')))
        : h('p.hint', null, t('bench.bin.hint')),
      h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !config.ready(c, build) },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  }

  return {
    init: config.init,
    legal,
    act,
    tags: (ctx, id) => (id === 'send' ? ctx.case.rules.map((rule) => `${rule}:${ctx.fam.check(ctx.case, config.engineBuild(ctx.case, ctx.build)).ok ? 'follow' : 'violate'}`) : []),
    engineBuild: ({ case: c, build }) => config.engineBuild(c, build),
    ask: config.ask,
    maxProbes: 0,
    effects: config.effects,
    desk,
    after: (root, game) => keep(root, game),
  };
}
