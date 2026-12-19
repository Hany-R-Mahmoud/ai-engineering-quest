// retry-ledger, mode recovery: after a crash or a stop, sort what survives. Three shapes, by the case's fields:
//   handles: the event log -> each handle resolves or is lost; budget: the attempts -> each is sent or blocked by the shared budget;
//   resume: the steps -> each is skipped or runs again, plus the lease claim and whether the worker is released when the case has them.
// build = {place: {chipId: bayId}}; chips are the handle, the attempt id, `s~step`, `claim` and `worker`.
import { t } from '../../i18n.js';
import { shapeOf, answerOf, costOf, savedOf, leaseHeld } from '../../engine/families/retry-ledger.js';
import { bins } from './bins.js';
import { readable } from './parameter-tuning.js';

const bays = (ids, key) => ids.map((id) => ({ id, label: t(`bench.rec.${key}.${id}`), hint: t(`bench.rec.${key}Hint.${id}`) }));

function eventLine(e) {
  if (e.op === 'persist') return t('bench.rec.ev.persist', { task: readable(e.task) });
  if (e.op === 'release') return t('bench.rec.ev.release', { handle: readable(e.handle), task: readable(e.task) });
  return t('bench.rec.ev.crash');
}

const attemptLines = (a) => [t(`bench.rec.kind.${a.kind}`), costOf(a) ? t('bench.rec.costs', { n: costOf(a) }) : t('bench.rec.free')];

function head(c, build) {
  const kind = shapeOf(c);
  if (kind === 'handles') return [t('bench.rec.rule.handles'), ...c.events.map((e, i) => `${i + 1}. ${eventLine(e)}`)];
  if (kind === 'budget') {
    const { left } = answerOf(c, { outcomes: build.place });
    return [t('bench.rec.rule.budget', { n: c.budget }), t('bench.rec.left', { n: left })];
  }
  const saved = savedOf(c);
  const lines = [t(c.resume === 'log' ? 'bench.rec.rule.log' : 'bench.rec.rule.checkpoint')];
  if (c.thread) lines.push(t('bench.rec.thread', { thread: readable(c.thread) }));
  if (c.lease) lines.push(t('bench.rec.lease', { worker: readable(c.lease.holder), at: c.lease.expiresAt, now: c.now }));
  lines.push(t('bench.rec.saved', { list: saved.map(readable).join(', ') || t('bench.rec.nothing') }));
  if (c.stepCost) {
    const cost = answerOf(c, { lanes: lanesOf(build), claim: build.place.claim }).redoCost;
    lines.push(t('bench.rec.redo', { n: cost ?? 0 }));
  }
  return lines;
}

const lanesOf = (build) => Object.fromEntries(Object.entries(build.place).filter(([id]) => id.startsWith('s~')).map(([id, bay]) => [id.slice(2), bay]));

function sections(c, { place }) {
  const kind = shapeOf(c);
  const at = (id) => (place[id] ? [place[id]] : []);
  if (kind === 'handles') {
    return [{
      key: 'handles',
      dense: true,
      chips: c.events.filter((e) => e.op === 'release').map((e) => ({ id: e.handle, label: readable(e.handle), lines: [t('bench.rec.for', { task: readable(e.task) })] })),
      bays: bays(['resolves', 'lost'], 'handleBay'),
      where: at,
    }];
  }
  if (kind === 'budget') {
    return [{
      key: 'attempts',
      dense: true,
      chips: c.attempts.map((a) => ({ id: a.id, label: readable(a.id), lines: attemptLines(a) })),
      bays: bays(['sent', 'blocked'], 'attemptBay'),
      where: at,
    }];
  }
  const saved = savedOf(c);
  const out = [];
  if (c.lease) {
    out.push({ key: 'claim', title: t('bench.rec.claimTitle'), chips: [{ id: 'claim', label: t('bench.rec.claim', { worker: readable(c.lease.holder) }), lines: [] }], bays: bays(['granted', 'denied'], 'claimBay'), where: at });
  }
  out.push({
    key: 'steps',
    title: t('bench.rec.stepsTitle'),
    chips: c.steps.map((s) => ({ id: `s~${s}`, label: readable(s), lines: [c.completed.includes(s) ? t('bench.rec.finished') : t('bench.rec.notFinished'), saved.includes(s) ? t('bench.rec.isSaved') : t('bench.rec.notSaved'), ...(c.stepCost ? [t('bench.rec.stepCost', { n: c.stepCost[s] })] : [])] })),
    bays: bays(['skipped', 'rerun'], 'stepBay'),
    where: at,
  });
  if ('awaitingHuman' in c) {
    out.push({ key: 'worker', title: t('bench.rec.workerTitle'), chips: [{ id: 'worker', label: t('bench.rec.worker'), lines: [t('bench.rec.waiting')] }], bays: bays(['released', 'held'], 'workerBay'), where: at });
  }
  return out;
}

function engineBuild(c, { place }) {
  const kind = shapeOf(c);
  if (kind === 'handles') return { handles: place };
  if (kind === 'budget') return { outcomes: place };
  return { lanes: lanesOf({ place }), claim: place.claim, released: place.worker === undefined ? undefined : place.worker === 'released' };
}

// A denied claim leaves nothing to sort, so the steps do not need placing.
const ready = (c, build) => sections(c, build).every((s) => (build.place.claim === 'denied' && s.key === 'steps') || s.chips.every((x) => build.place[x.id]));

function effects({ case: c }, consequence, left, ruling) {
  const kind = shapeOf(c);
  const key = ruling.key;
  const lines = [];
  if (kind === 'handles') {
    for (const h of left) lines.push(t(`bench.rec.fix.${key.handles[h]}`, { handle: readable(h) }));
  } else if (kind === 'budget') {
    let room = c.budget;
    for (const a of c.attempts) {
      const cost = costOf(a);
      const sent = cost <= room;
      if (sent) room -= cost;
      if (left.includes(a.id)) lines.push(t(sent ? 'bench.rec.fix.sent' : 'bench.rec.fix.blocked', { name: readable(a.id), cost, room: sent ? room + cost : room }));
    }
  } else {
    for (const s of c.steps.filter((x) => left.includes(x))) lines.push(t(key.skipped.includes(s) ? 'bench.rec.fix.skip' : 'bench.rec.fix.rerun', { step: readable(s) }));
    if (left.includes('claim')) lines.push(t(`bench.rec.fix.claim.${key.claim}`, { worker: readable(c.lease.holder), at: c.lease.expiresAt, now: c.now }));
    if (left.includes('workerReleased')) lines.push(t(key.workerReleased ? 'bench.rec.fix.released' : 'bench.rec.fix.held'));
    if (leaseHeld(c)) lines.push(t('bench.rec.fix.nothingResumes'));
  }
  return [...lines, ...(left.length && ruling.items[0].misconception ? [t('bench.mistake', { mistake: ruling.items[0].misconception })] : [])];
}

export default bins({
  ask: (c) => t(`bench.task.retry-ledger.${shapeOf(c)}`),
  init: () => ({ place: {} }),
  head,
  sections,
  place({ build }, id, bay) {
    const same = build.place[id] === bay;
    build.place[id] = bay;
    return same ? 'same' : true;
  },
  ready,
  engineBuild,
  effects,
});
