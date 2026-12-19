// Prompt-rules plugin, part a (S032 rule-scope, K24): the rule wall holds five rule cards in two tag frames; tap-pick the cards that apply to the
// action token and tap-drop them in the tray. The what-if lane holds a copy of the token (frame, kind, side-effects lamp), then probe (interface: ui/benches/index.js).
// Part b (S034 sop, K25) lives in prompt-rules-sop.js: a case with a `file` (see `isSop`) is handed to it.
// Every control carries data-ga-action: pick:<card>, drop:tray, drop:wall, cancel, none:apply, copy:scope:<tag>, copy:kind:<kind>, copy:side.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { cards, check, isGateTable, isKnowledgeReview, isSopChain, REVIEW_FACTS, REVIEW_STEPS } from '../../engine/families/prompt-rules.js';
import sop, { icon } from './prompt-rules-sop.js';
import cancel from './prompt-rules-cancel.js';
import pick from './prompt-rules-reward.js';
import { isPick } from '../../engine/families/prompt-rules-reward.js';
import { withMode, routeByCase } from './mode-plugin.js';
import gates from './prompt-rules-gates.js';
import sopChain from './prompt-rules-sop-chain.js';

const KINDS = ['read', 'modify', 'retry'];
const REVIEW_LABELS = {
  propose: 'Propose a change on a branch',
  review: 'Review against raw evidence',
  check: 'Run automated checks',
  merge: 'Merge the branch',
  rebuild: 'Rebuild derived files',
  publish: 'Publish',
  human_review: 'Hand off to a human',
  revise: 'Send back for revision',
  fix_checks: 'Fix failed checks',
};
const REVIEW_OUTCOMES = ['human_review', 'revise', 'fix_checks', 'publish'];
const FACT_LABELS = ['Independent reviewer', 'Raw evidence supports the change', 'Review limit reached', 'Automated checks pass'];

const isSop = (c) => 'file' in c; // part b's kind
const isCancel = (c) => c.mode === 'cancel-policy'; // prompt-rules-cancel.js
const scopeName = (scope) => t(`prules.scope.${scope}`);

// rule-scope build = {applies: ruleId[], touched, copy: {scope, kind, externalSideEffects}}: the tray starts empty and unanswered (`touched` false: the engine gets
// `applies: undefined`, so an untouched tray never wins a "no rule" draw; a move or the none:apply tap sets it), the copy starts as the real token
// (an untouched copy is refused by the engine as `same`, so a probe on it burns no lamp). `held` = {card} while a rule card is in hand.
// sop build = {endsAt, actions, copy} (see prompt-rules-sop.js).
const init = (c) => (isPick(c) ? pick.init(c) : isCancel(c) ? cancel.init(c) : isKnowledgeReview(c) ? { steps: [], outcome: null } : isSop(c)
  ? sop.init(c)
  : { applies: [], touched: false, copy: { scope: c.action.scope, kind: c.action.kind, externalSideEffects: Boolean(c.action.externalSideEffects) } });
const engineBuild = (ctx) => (isPick(ctx.case) ? pick.engineBuild(ctx) : engineBuildOther(ctx));
const engineBuildOther = ({ build }) => ('decisions' in build ? cancel.engineBuild({ build }) : 'steps' in build ? build : 'applies' in build ? { applies: build.touched ? [...build.applies] : undefined, copy: { ...build.copy } } : sop.engineBuild({ build }));

function legal(ctx) {
  const { case: c, held } = ctx;
  if (isPick(c)) return pick.legal(ctx);
  if (isCancel(c)) return cancel.legal(ctx);
  if (isKnowledgeReview(c)) return [
    ...REVIEW_STEPS.map((id) => ({ id: `review-step:${id}` })),
    ...REVIEW_OUTCOMES.map((id) => ({ id: `review-outcome:${id}` })),
  ];
  if (isSop(c)) return sop.legal(ctx);
  const out = cards(c).filter((k) => k.id !== held?.card).map((k) => ({ id: `pick:${k.id}` }));
  if (held) out.push({ id: 'drop:tray' }, { id: 'drop:wall' }, { id: 'cancel' });
  else if (!ctx.build.touched) out.push({ id: 'none:apply' });
  out.push(...Object.keys(c.prompt).map((x) => ({ id: `copy:scope:${x}` })), ...KINDS.map((x) => ({ id: `copy:kind:${x}` })), { id: 'copy:side' });
  return out;
}

function act(ctx, id) {
  if (isPick(ctx.case)) return pick.act(ctx, id);
  if (isCancel(ctx.case)) return cancel.act(ctx, id);
  if (isKnowledgeReview(ctx.case)) {
    const [kind, value] = id.split(':');
    const { build } = ctx;
    if (kind === 'review-step' && REVIEW_STEPS.includes(value)) {
      build.steps = REVIEW_STEPS.filter((step) => build.steps.includes(step) !== (step === value));
    } else if (kind === 'review-outcome' && REVIEW_OUTCOMES.includes(value)) {
      if (build.outcome === value) return 'same';
      build.outcome = value;
    } else return false;
    return true;
  }
  if (isSop(ctx.case)) return sop.act(ctx, id);
  const [kind, a, b] = id.split(':');
  const { build } = ctx;
  if (kind === 'pick') ctx.held = { card: a };
  else if (kind === 'cancel') ctx.held = null;
  else if (kind === 'drop') {
    const card = ctx.held?.card;
    ctx.held = null;
    const has = build.applies.includes(card);
    if (a === 'tray' && !has) build.applies.push(card);
    else if (a === 'wall' && has) build.applies = build.applies.filter((x) => x !== card);
    else return 'same'; // dropped where it already sits
    build.touched = true;
  } else if (kind === 'none') {
    if (build.touched) return 'same';
    build.touched = true; // the explicit answer "no rule applies": an empty tray, now answered
  } else if (kind === 'copy') {
    const was = { ...build.copy };
    if (a === 'scope') build.copy.scope = b;
    else if (a === 'kind') build.copy.kind = b;
    else build.copy.externalSideEffects = !build.copy.externalSideEffects;
    return Object.keys(was).every((f) => was[f] === build.copy[f]) ? 'same' : true;
  } else return false;
  return kind === 'pick' || kind === 'cancel' ? 'same' : true; // 'same': legal, the arrangement is unchanged (the probe slip stays)
}

// K24 tags of a commit, and of a drop as the tray would sit after it. Lane edits carry none (the what-if gives no tag).
function tags(ctx, id) {
  if (isSop(ctx.case)) return sop.tags(ctx, id);
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'drop') return [];
  const next = structuredClone(ctx.build);
  act({ case: ctx.case, build: next, held: ctx.held }, id);
  return ctx.fam.actionTags(ctx.case, engineBuild({ build: next }));
}

// Probe slip: how many cards apply to the copy, never which and never the real token's answer.
const probeLines = (k) => (k.refused ? [t(`prules.refused.${k.refused}`)] : [t('prules.probe.count', { n: k.count })]);

// Ruling (`left` is an array): the tray's extra and missing cards, each named with K24; probe slip (`left` null): the lines above.
export function effects({ case: c, build }, consequence, left = null) {
  if (isPick(c)) return pick.effects({ case: c, build }, consequence, left);
  if (isCancel(c)) return cancel.effects({ case: c, build }, consequence, left);
  if (isKnowledgeReview(c)) {
    if (left === null) return [];
    const { answer } = check(c, build);
    return [
      `Procedure: ${answer.steps.map((step) => REVIEW_LABELS[step]).join(' · ')}.`,
      `Outcome: ${REVIEW_LABELS[answer.outcome]}.`,
    ];
  }
  if (isSop(c)) return sop.effects({ case: c, build }, consequence, left);
  if (left === null) return consequence ? probeLines(consequence) : [];
  const { ok, answer, extra, missing } = check(c, engineBuild({ build }));
  if (ok) return [t(answer.applies.length ? 'prules.right' : 'prules.rightNone', { ids: answer.applies.join(', ') })];
  const frameOf = (id) => cards(c).find((k) => k.id === id).scope;
  return [
    ...extra.map((id) => t(frameOf(id) === c.action.scope ? 'prules.extra' : 'prules.extraScope', { id, tag: scopeName(frameOf(id)), action: scopeName(c.action.scope) })),
    ...missing.map((id) => t('prules.missing', { id })),
  ];
}

export default withMode({
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: ({ case: c }) => isKnowledgeReview(c) || isCancel(c) || isPick(c) ? 0 : 1, // one what-if per case (concept): a copy of the action token, never the real one
  effects,
  after: (root, game) => after(root, game),
}, (c) => isGateTable(c) || isSopChain(c), routeByCase((c) => (isGateTable(c) ? gates : sopChain)));

const ICONS = {
  file_operation: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  network_request: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  read: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  modify: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>',
  retry: '<path d="M20 11a8 8 0 0 0-14-4L4 9"/><path d="M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2"/><path d="M20 20v-5h-5"/>',
  side: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
};

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  if (isPick(c)) return pick.desk(game);
  if (isCancel(c)) return cancel.desk(game);
  if (isKnowledgeReview(c)) {
    const button = (kind, id, selected) => h('button.pr-review-option', {
      type: 'button', 'data-ga-action': `review-${kind}:${id}`, 'data-pr': `review-${kind}:${id}`,
      'aria-pressed': String(selected),
    }, h('span', { 'aria-hidden': 'true' }, selected ? '✓' : ''), REVIEW_LABELS[id]);
    return h('section.desk.pr-review-desk', { 'aria-label': 'Knowledge review' },
      h('div.capsule.pr.pr-review-capsule', null,
        h('p', null, c.change),
        h('p', { class: 'pr-review-path' }, 'Choose the procedure steps, then choose where it ends.'),
        h('ul', null, ...REVIEW_FACTS.map((key, index) => h('li', null, `${FACT_LABELS[index]}: ${c.review[key] ? 'Yes' : 'No'}`))),
        h('div.pr-review-groups', null,
        h('fieldset', null, h('legend', null, 'Procedure steps'),
          ...REVIEW_STEPS.map((id) => button('step', id, b.steps.includes(id)))),
        h('fieldset', null, h('legend', null, 'Stopping outcome'),
          ...REVIEW_OUTCOMES.map((id) => button('outcome', id, b.outcome === id))))),
      h('button.lever', { type: 'button', 'data-ga-action': 'send', disabled: !b.outcome },
        h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
        h('span.lbl', null, t('bench.send'))));
  }
  if (isSop(c)) return sop.desk(game);

  const canProbe = game.legal().some((a) => a.id === 'probe');
  const all = cards(c);
  const scopes = Object.keys(c.prompt);
  const inTray = (id) => b.applies.includes(id);
  const heldIn = held && inTray(held.card);

  // a rule card: tap to pick it up, tap again to put it down
  const card = (k, where) => {
    const mine = held?.card === k.id;
    return h(`button.pr-card.f${scopes.indexOf(k.scope)}${mine ? '.held' : ''}`, { type: 'button', 'data-pr': `card-${k.id}`, 'data-ga-action': mine ? 'cancel' : `pick:${k.id}`, 'aria-pressed': String(mine), 'aria-label': t(where === 'tray' ? 'prules.cardTray' : 'prules.card', { id: k.id, text: k.text, tag: scopeName(k.scope) }) },
      h('b.pr-id', null, k.id), h('span.pr-text', null, k.text));
  };
  const frames = scopes.map((scope, i) => h(`div.pr-frame.f${i}`, { role: 'group', 'aria-label': scopeName(scope) },
    h('span.pr-ftag', null, scopeName(scope)),
    ...all.filter((k) => k.scope === scope).map((k) => (inTray(k.id) ? h('div.pr-ghost', { 'aria-hidden': 'true' }, k.id) : card(k, 'wall')))));
  const back = heldIn ? h('button.pr-back', { type: 'button', 'data-pr': 'back', 'data-ga-action': 'drop:wall' }, t('prules.back')) : null;

  const a = c.action;
  const action = h('section.pr-action', { 'aria-label': t('prules.action') },
    h('h3.pr-cap', null, t('prules.action')),
    h('div.pr-token', null,
      h('span.pr-ftag', null, scopeName(a.scope)),
      h('span.pr-kind', null, icon(ICONS[a.kind]), h('b', null, t(`prules.kind.${a.kind}`))),
      h(`span.pr-side${a.externalSideEffects ? '.on' : ''}`, null, icon(ICONS.side), t('prules.side', { v: t(a.externalSideEffects ? 'prules.yes' : 'prules.no') }))));

  const live = held && !heldIn;
  const trayCards = all.filter((k) => inTray(k.id));
  const tray = h('section.pr-tray', { 'aria-label': t('prules.tray') },
    h('h3.pr-cap', null, t('prules.tray')),
    h(`div.pr-slot${live ? '.live' : ''}`, null,
      ...trayCards.map((k) => card(k, 'tray')),
      live || !trayCards.length
        ? h('button.pr-drop', { type: 'button', 'data-pr': 'drop', 'data-ga-action': live ? 'drop:tray' : null, disabled: !live, 'aria-label': t('prules.dropAria') }, t(live ? 'prules.dropHere' : b.touched ? 'prules.noneAria' : 'prules.trayEmpty'))
        : null,
      // an untouched tray is no answer: "no rule applies" is its own tap
      !live && !trayCards.length && !held && !b.touched ? h('button.pr-drop.pr-none', { type: 'button', 'data-pr': 'none', 'data-ga-action': 'none:apply', 'aria-label': t('prules.noneAria') }, t('prules.none')) : null));

  // the what-if lane: the copy of the token, set by three controls (frame, kind, side-effects lamp), then probe
  const cp = b.copy;
  const ctl = (name, readout, ...btns) => h('div.pr-ctl', { role: 'group', 'aria-label': t(`prules.f.${name}`) },
    h('span.pr-clabel', null, t(`prules.f.${name}`)), h('output.pr-read', null, readout), h('div.pr-btns', null, ...btns));
  const opt = (key, glyph, label, on, id) => h(`button.pr-opt${on ? '.on' : ''}`, { type: 'button', 'data-pr': key, 'data-ga-action': id, 'aria-pressed': String(on), 'aria-label': label, title: label }, icon(ICONS[glyph]));
  const probeBtn = h('button.pr-go', { type: 'button', 'data-pr': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('prules.probe.none') }, t('bench.probe'));
  const note = s.probe ? h(`div.pr-note${s.probe.refused ? '.refused' : ''}`, { role: 'status' }, ...probeLines(s.probe.refused ? { refused: s.probe.refused } : s.probe.consequence).map((x) => h('p', null, x))) : null;
  const lane = h('section.pr-lane', { 'aria-label': t('prules.lane') },
    h('h3.pr-cap', null, t('prules.lane')),
    ctl('scope', scopeName(cp.scope), ...scopes.map((x) => opt(`scope-${x}`, x, scopeName(x), cp.scope === x, `copy:scope:${x}`))),
    ctl('kind', t(`prules.kind.${cp.kind}`), ...KINDS.map((x) => opt(`kind-${x}`, x, t(`prules.kind.${x}`), cp.kind === x, `copy:kind:${x}`))),
    ctl('side', t(cp.externalSideEffects ? 'prules.yes' : 'prules.no'), opt('side', 'side', t('prules.sideAria'), cp.externalSideEffects, 'copy:side')),
    h('div.pr-foot', null, probeBtn), note);

  const hint = held
    ? h('p.hint.held.pr-hint', null, t(heldIn ? 'prules.held.tray' : 'prules.held', { id: held.card }), h('button.putdown', { type: 'button', 'data-pr': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t('prules.hint'));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.pr', null,
      h('section.pr-wall', { 'aria-label': t('prules.wall') }, h('h3.pr-cap', null, t('prules.wall')), h('div.pr-frames', null, ...frames), back),
      h('div.pr-mid', null, action, tray),
      lane),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk, so keep the capsule's scroll, put focus back on the same control, and show the probe note after a probe.
const keep = { id: null, cap: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.pr');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.pr [data-pr]')?.dataset.pr ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-pr="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.pr-note')?.scrollIntoView({ block: 'nearest' });
  keep.probe = s.probe;
}
