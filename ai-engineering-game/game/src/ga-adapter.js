// window.__GA__ (Game API v1) for the current step: one read step or one challenge. No loss state; exactly one idle action.
const BEAT = { title: 'opening', read: 'opening', question: 'closing', bench: 'bench', ruling: 'ruling', lab: 'closing', soon: 'closing' };

export function installGA(game, params, { id: chapterId, area: areaId }) {
  const snapshot = () => game.snapshot();
  const idOf = (a) => (typeof a === 'string' ? a : a?.id);
  const wonNow = () => game.state.finished || (game.state.done.includes(game.state.step) && !game.state.review);
  const syncFlow = () => {
    const el = document.documentElement;
    el.dataset.gaFlow = 'off';
    el.dataset.gaState = wonNow() ? 'ended' : game.state.phase === 'title' ? 'ready' : game.paused ? 'paused' : 'playing';
  };
  const api = {
    version: 1,
    withoutNotifications: (run) => game.withoutNotifications(run),
    // ?step=<id> starts on that step (any step, open or not) and the run ends when it is done
    reset(seed) {
      const want = Number.isInteger(seed) ? seed : Number(params.get('seed')) || 1;
      // no ?step= and no builder ?hook=1: harness episodes use a blank in-memory save; seed=1 starts cleanly at the title screen
      game.reset(want, params.get('step'), { scratch: true, episode: params.get('hook') !== '1' });
      syncFlow();
    },
    state: () => ({ ...snapshot(), areaId, chapterId }),
    // won when the current step is done in this run: a `?step=` run stops there; a full run walks on to the next step.
    // A finished step reopened for review is still being played, so `done` alone does not count.
    status: () => (wonNow() ? 'won' : 'playing'),
    legalActions: () => game.legal().map((a) => ({ id: a.id, label: a.label ?? a.id, type: a.id.split(':')[0], ...(a.idle ? { idle: true } : {}) })),
    step: (a) => game.act(idOf(a)),
    progress: () => game.progressValue(),
    snapshot,
    restore: (snap) => { game.restore(snap); syncFlow(); },
    actionTags: (a) => game.tags(idOf(a)),
    phase: () => BEAT[game.state.phase],
  };
  window.__GA__ = api;
  game.subscribe(syncFlow);
  syncFlow();
  // A `?fast=1` load starts where reset(seed) puts it (including seed=1) so initial load matches __GA__.reset(seed).
  if (params.get('step') || params.get('fast') === '1') api.reset();
  // Builder-only test hook (?hook=1): jump to any step, finish the chapter, read the state. Moves use an in-memory save.
  if (params.get('hook') === '1') {
    window.__abg = { jump: (step) => game.jump(step), finishAll: () => game.finishAll(), state: snapshot };
  }
  // ga verify needs every legal action, idle included, to have a clickable [data-ga-action]. The game has no Wait button: a 1 px control, invisible and outside the tab order, stands for it.
  const idle = document.createElement('button');
  idle.type = 'button';
  idle.tabIndex = -1;
  idle.setAttribute('aria-hidden', 'true');
  idle.dataset.gaAction = 'idle';
  idle.className = 'sr';
  idle.addEventListener('click', () => game.act('idle'));
  document.body.append(idle);
}
