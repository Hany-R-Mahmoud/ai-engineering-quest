// Routes one family's bench plugin to a mode's own bench by case (see ui/benches/index.js for the plugin interface).
// A mode supplies init, legal, act, tags, engineBuild, desk, ask, maxProbes (a number) and effects; `after` and `won` are optional.
export function withMode(base, isMode, mode) {
  const by = (c) => (isMode(c) ? mode : base);
  return {
    ...base,
    init: (c) => by(c).init(c),
    legal: (x) => by(x.case).legal(x),
    act: (x, id) => by(x.case).act(x, id),
    tags: (x, id) => by(x.case).tags(x, id),
    engineBuild: (x) => by(x.case).engineBuild(x),
    desk: (game) => by(game.state.case).desk(game),
    ask: (c) => (isMode(c) ? mode.ask(c) : base.ask?.(c)),
    maxProbes: (x) => { const n = by(x.case).maxProbes; return typeof n === 'function' ? n(x) : n; },
    effects: (x, ...rest) => by(x.case).effects?.(x, ...rest),
    won: (x, ...rest) => by(x.case).won?.(x, ...rest),
    after: (root, game) => game.state.case && by(game.state.case).after?.(root, game),
  };
}

// The tempting-mistake line of a wrong ruling: the rule's own words, when the chapter data carries them.
export const mistakeLine = (t, key, ruling) => (ruling?.misconception ? [t(key, { mistake: ruling.misconception })] : []);

// One mode with several benches: `pick(c)` names the plugin that plays this case (each has the interface in benches/index.js).
export const routeByCase = (pick) => ({
  init: (c) => pick(c).init(c),
  legal: (x) => pick(x.case).legal(x),
  act: (x, id) => pick(x.case).act(x, id),
  tags: (x, id) => pick(x.case).tags(x, id),
  engineBuild: (x) => pick(x.case).engineBuild(x),
  desk: (game) => pick(game.state.case).desk(game),
  ask: (c) => pick(c).ask(c),
  maxProbes: (x) => { const n = pick(x.case).maxProbes; return typeof n === 'function' ? n(x) : n; },
  effects: (x, ...rest) => pick(x.case).effects?.(x, ...rest),
  won: (x, ...rest) => pick(x.case).won?.(x, ...rest),
  after: (root, game) => game.state.case && pick(game.state.case).after?.(root, game),
});

// Display words for an id or a field name: "first-visit" and "changesTransition" read as plain words.
export const words = (id) => String(id).replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('-', ' ').replaceAll('_', ' ').toLowerCase();
