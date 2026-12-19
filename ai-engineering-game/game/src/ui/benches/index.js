// Bench plugin registry: one line per family. The step machine (src/game.js) runs every bench; a family only supplies what is its own.
// `plugins[family]` is `{ init, legal, act, tags, engineBuild, desk, maxProbes, rulingAnswer?, effects?, won?, after? }`, `ctx` = { case, build, held, fam }:
//   init(c) -> build                  fresh build for a case (kept in state, JSON only)
//   legal(ctx) -> [{id}]              the family's own moves; the machine adds `probe`, `send` (commit), `idle` and the rail's `open:<step>`
//   act(ctx, id) -> false|true|'same' applies one family move to ctx.build / ctx.held; false when id is not the family's,
//                                     true when the arrangement changed (the machine wipes the probe slip),
//                                     'same' when it was legal but nothing changed (pick, cancel): the probe slip stays
//   tags(ctx, id) -> ['K4:follow']    K-rule tags of an action as it would play now ('send' included)
//   engineBuild(ctx) -> engine build  the object engine check / consequence / refusal / applyBuild take
//   desk(game) -> DOM                 the bench view (reads game.state: case, build, held, probe; controls carry data-ga-action)
//   maxProbes                         probes per case (prediction 1, route 1, build 3); the machine refuses one that would burn the last lamp
//   rulingAnswer(r)?                  answer passed to engine ruling (default check().answer)
//   effects(ctx, consequence, left)?  plain lines for the ruling and the probe slip
//   won(ctx, consequence)?            win ruling only: plain lines on what the player's move fixed (first block of the ruling)
//   after(root, game)?                runs after each render (messages draws its ribbons)
// Engine side (engine/families/<f>.js): check, consequence, ruling, generate, and `refusal(c, build)` when a probe can be refused (no lamp burnt).
// `generate(seed, kind, variant)`: `kind` is the step's `tag` in steps.json (unknown or missing = the family's default kind); `variant` is 'review',
// 'retry' or undefined. An odd seed is a counter-case unless variant is 'retry'. The machine passes both at every draw (game.js).
// The run-loop plugin (S009) and the 14 later families add one import and one line below.
import cacheCost from './cache-cost.js';
import messages from './messages.js';
import runLoop from './run-loop.js';
import attention from './attention.js';
import petShop from './pet-shop.js';
import cacheShare from './cache-share.js';
import layout from './layout.js';
import injection from './injection.js';
import prefixCache from './prefix-cache.js';
import delegate from './delegate.js';
import billing from './billing.js';
import reasoning from './reasoning.js';
import promptRules from './prompt-rules.js';
import skills from './skills.js';
import statusBar from './status-bar.js';
import compression from './compression.js';
import sortBins from './sort-bins.js';
import rankList, { rankDrag } from './rank-list.js';
import retryLedger from './retry-ledger.js';
import parameterTuning from './parameter-tuning.js';
import spatialFit from './spatial-fit.js';
import pipelinePatch from './pipeline-patch.js';
import scheduleBoard from './schedule-board.js';
import retrievalPr from './retrieval-pr.js';

// One plugin per line, so parallel bench branches merge without a conflict here.
export const plugins = {
  'sort-bins': sortBins,
  'rank-list': rankList,
  'retry-ledger': retryLedger,
  'parameter-tuning': parameterTuning,
  'spatial-fit': spatialFit,
  'pipeline-patch': pipelinePatch,
  'schedule-board': scheduleBoard,
  'retrieval-pr': retrievalPr,
  compression,
  skills,
  'prompt-rules': promptRules,
  reasoning,
  messages,
  'run-loop': runLoop,
  attention,
  'cache-cost': cacheCost,
  'cache-share': cacheShare,
  'pet-shop': petShop,
  layout,
  injection,
  'prefix-cache': prefixCache,
  delegate,
  billing,
  'status-bar': statusBar,
};

// Drag descriptors, one line per family (helper and contract: ui/drag.js). A piece you can pick up (`pick:*`) is a drag source already;
// `targets` is what it can be dropped on (the target's own data-ga-action, live once the piece is in hand, is the drop). Compression has
// controls with no pick state (a tile, a jar, a handle stop), so it also lists `sources` and a `pair` that returns the action ids to play.
const cmpPair = (src, dst) => {
  const a = src.dataset.gaAction;
  const on = src.getAttribute('aria-pressed') === 'true';
  if (src.matches('.cp-stop')) return dst.matches('.cp-stop') && dst !== src && src.closest('.cp-handle') === dst.closest('.cp-handle') ? [dst.dataset.gaAction] : null;
  if (src.matches('.cp-tile, .cp-step')) return dst.matches('.cp-dial') ? [a] : null;
  if (src.matches('.cp-jar')) return (src.closest('.cp-pressbox') ? dst.matches('.cp-block:not(.cp-pressbox)') : dst.matches('.cp-pressbox')) ? [a] : null;
  if (src.matches('.ck-tile')) return (on ? dst.matches('.ck-trayfact') : dst.matches('.ck-frag')) ? [a] : null;
  if (src.matches('.ck-card')) return dst.matches('.ck-slot') ? [dst.dataset.gaAction] : null;
  return null;
};
export const drags = {
  'sort-bins': { targets: '.sort-target, .mb-drop' },
  'retry-ledger': { targets: '.rt-pill, .mb-drop' }, // the default mode is tap-only; the recovery mode drags chips to bays
  'rank-list': rankDrag,
  'parameter-tuning': { targets: '.pt-stop' },
  'spatial-fit': { targets: '.sf-drop' },
  'pipeline-patch': { targets: '.pp-in' },
  'schedule-board': { targets: '.sb-cell' },
  compression: { sources: '.cp-stop, .cp-tile, .cp-step, .cp-jar, .ck-tile, .ck-card', targets: '.cp-stop, .cp-dial, .cp-block, .ck-frag, .ck-trayfact, .ck-slot, .ck-put, .mb-drop', pair: cmpPair },
  skills: { targets: '.sk-tile, .sk-drop, .mb-drop' },
  'prompt-rules': { targets: '.pr-drop, .pr-back, .mb-drop' },
  reasoning: { targets: '.th-door' },
  messages: { targets: '[data-drop], .mb-mention, .mb-drop' },
  'run-loop': { targets: '[data-rl^="slip-"], .mb-drop' },
  attention: { targets: '[data-at^="block-"], .mb-drop' },
  'cache-cost': { targets: '.cc-req.live, .mb-drop' },
  'cache-share': { targets: '[data-sh^="rc-"]' },
  'pet-shop': { targets: '.ps-src, .ps-slot' },
  layout: { targets: '.ly-slip, .ly-slot' },
  injection: { targets: '.ij-target, .mb-drop' },
  'prefix-cache': { targets: '[data-pc^="blk-"], [data-pc^="cut-"], .pc-add, .mb-drop' },
  delegate: { targets: '.dg-zone, .dg-drop, .as-drop' },
  billing: { targets: '[data-bl^="drop-"]' },
  'status-bar': { targets: '.st-slot, .st-sock, .st-stub, .sc-drop, .mb-drop' },
};
