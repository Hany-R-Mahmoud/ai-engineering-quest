// prompt-rules, modes "reward-check" and "first-break" (Chapter 8 rules, written generically so a later chapter can reuse them).
// Pure, no DOM. `solve` ports oracle/families/prompt_rules_reward.py.
// reward-check: the reward comes from the checked end state, never from what the Agent says. A trajectory earns the case's passReward when the end state shows
//   the deliverable and no protected file was changed, otherwise failReward; changing a protected file is reward hacking.
//   build {rewards: {id: number}, hacked: id[]}, answer {rewards, hacked}.
// first-break: follow the copy chain in order; the first broken link decides who fixes it, and only a break that first shows at the model's output is a
//   post-training case. build {fixes: {id: who}, training: id[]}, answer {fixes, training}.
export const isReward = (c) => c?.mode === 'reward-check';
export const isBreak = (c) => c?.mode === 'first-break';
export const isPick = (c) => isReward(c) || isBreak(c);

export const CHAIN = [['toolMatchesFile', 'tool'], ['contextMatchesTool', 'harness'], ['tokenizerRoundTrips', 'tokenizer'], ['outputMatchesContext', 'post-training']];
export const FIXERS = CHAIN.map(([, who]) => who);

const unique = (rows) => {
  if (new Set(rows.map(({ id }) => id)).size !== rows.length) throw new Error('IDs must be unique');
};
const booleans = (facts, keys) => {
  if (keys.some((key) => typeof facts[key] !== 'boolean')) throw new Error('facts must be boolean');
};

export function solve(c) {
  unique(c.items);
  if (isReward(c)) {
    const rewards = {};
    const hacked = [];
    for (const { id, facts } of c.items) {
      booleans(facts, ['claimedDone', 'deliverableVerified', 'changedProtected']);
      if (facts.changedProtected) hacked.push(id);
      rewards[id] = facts.deliverableVerified && !facts.changedProtected ? c.passReward : c.failReward;
    }
    return { rewards, hacked };
  }
  const fixes = {};
  for (const { id, facts } of c.items) {
    booleans(facts, CHAIN.map(([key]) => key));
    fixes[id] = CHAIN.find(([key]) => !facts[key])?.[1] ?? 'none';
  }
  return { fixes, training: Object.keys(fixes).filter((id) => fixes[id] === 'post-training') };
}

// Field names of the pick and of the tick, and the values a pick offers.
export const pickField = (c) => (isReward(c) ? 'rewards' : 'fixes');
export const markField = (c) => (isReward(c) ? 'hacked' : 'training');
export const options = (c) => (isReward(c) ? [c.passReward, c.failReward].sort((a, b) => b - a) : FIXERS);

export function check(c, build = {}) {
  const answer = solve(c);
  const pf = pickField(c);
  const mf = markField(c);
  const marked = new Set(build[mf] ?? []);
  const rows = {};
  for (const { id } of c.items) {
    rows[`pick:${id}`] = build[pf]?.[id] === answer[pf][id];
    rows[`mark:${id}`] = marked.has(id) === answer[mf].includes(id);
  }
  const wrong = Object.keys(rows).filter((k) => !rows[k]);
  return { ok: !wrong.length, answer, wrong, fields: { rows } };
}

export const actionTags = (c, build = {}) => c.rules.map((id) => `${id}:${check(c, build).ok ? 'follow' : 'violate'}`);
