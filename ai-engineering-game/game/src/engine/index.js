// Family registry. One line per family; the lead adds lines at merge.
import * as messages from './families/messages.js';
import * as runLoop from './families/run-loop.js';
import * as attention from './families/attention.js';
import * as cacheShare from './families/cache-share.js';
import * as prefixCache from './families/prefix-cache.js';
import * as cacheCost from './families/cache-cost.js';
import * as layout from './families/layout.js';
import * as injection from './families/injection.js';
import * as delegate from './families/delegate.js';
import * as skills from './families/skills.js';
import * as billing from './families/billing.js';
import * as statusBar from './families/status-bar.js';
import * as petShop from './families/pet-shop.js';
import * as reasoning from './families/reasoning.js';
import * as compression from './families/compression.js';
import * as promptRules from './families/prompt-rules.js';
import * as sortBins from './families/sort-bins.js';
import * as rankList from './families/rank-list.js';
import * as retryLedger from './families/retry-ledger.js';
import * as parameterTuning from './families/parameter-tuning.js';
import * as spatialFit from './families/spatial-fit.js';
import * as pipelinePatch from './families/pipeline-patch.js';
import * as scheduleBoard from './families/schedule-board.js';
import * as retrievalPr from './families/retrieval-pr.js';

export const families = {
  'sort-bins': sortBins,
  'rank-list': rankList,
  'retry-ledger': retryLedger,
  'parameter-tuning': parameterTuning,
  'spatial-fit': spatialFit,
  'pipeline-patch': pipelinePatch,
  'schedule-board': scheduleBoard,
  'retrieval-pr': retrievalPr,
  messages,
  'run-loop': runLoop,
  attention,
  'cache-share': cacheShare,
  'prefix-cache': prefixCache,
  'cache-cost': cacheCost,
  layout,
  injection,
  delegate,
  skills,
  billing,
  'status-bar': statusBar,
  'pet-shop': petShop,
  reasoning,
  compression,
  'prompt-rules': promptRules,
};
export const family = (name) => families[name];
