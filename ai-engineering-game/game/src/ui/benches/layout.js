// Layout plugin: two case shapes on one bench (interface: ui/benches/index.js).
// Order: the rail of stages, each with a group edge colour (what it needs comes first); tap a stage, tap the place it should sit; the probe reads the rail as it stands.
// Variants: the case's own lane (read only), a test lane where field slips cross the shared block (probe only), and a five-wheel shelf dial (commit).
// Every control carries data-ga-action (tap-pick, then tap-drop; wheels by their own up and down buttons).
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, consequence } from '../../engine/families/layout.js';
import { readable } from './parameter-tuning.js';

const PLACES = [4, 3, 2, 1, 0]; // odometer wheels, left to right: the largest generated count is 12 x 12 x 12 x 12 = 20736
const isOrder = (c) => Boolean(c.items);
const fieldsOf = (c) => Object.keys(c.optionsPerField);

// build: order {order: [name...]} (starts as the case gives it); variants {before: [field...]} (the test lane, starts as the case) and
// {shelves} (the dial; null until placed: 0 and 1 are real answers).
const init = (c) => (isOrder(c) ? { order: c.items.map((it) => it.name) } : { before: [...c.fieldsBeforeSharedContent], shelves: null });
const engineBuild = ({ case: c, build }) => (isOrder(c) ? { order: build.order } : { before: build.before, ...(build.shelves === null ? {} : { prefixVariants: build.shelves }) });

function legal({ case: c, build, held }) {
  if (isOrder(c)) {
    if (!held) return build.order.map((_, p) => ({ id: `pick:slip:${p}` }));
    return [...build.order.flatMap((_, p) => (p === held.pos ? [] : [{ id: `move:${held.pos}:${p}` }])), { id: 'cancel' }];
  }
  const wheels = PLACES.flatMap((p) => [1, -1].map((d) => ({ id: `wheel:${p}:${d}` })));
  if (!held) return [...fieldsOf(c).map((f) => ({ id: `pick:field:${f}` })), ...wheels];
  return [{ id: `put:${build.before.includes(held.name) ? 'after' : 'before'}` }, { id: 'cancel' }, ...wheels];
}

function act(ctx, id) {
  const [kind, a, b] = id.split(':');
  const { build } = ctx;
  if (kind === 'pick') {
    ctx.held = a === 'slip' ? { kind: 'slip', pos: +b } : { kind: 'field', name: b };
    return 'same';
  }
  if (kind === 'cancel') {
    ctx.held = null;
    return 'same';
  }
  if (kind === 'move') {
    const [x] = build.order.splice(+a, 1);
    build.order.splice(+b, 0, x);
    ctx.held = null;
  } else if (kind === 'put') {
    const keep = new Set(build.before.filter((f) => f !== ctx.held.name));
    if (a === 'before') keep.add(ctx.held.name);
    build.before = fieldsOf(ctx.case).filter((f) => keep.has(f)); // always the case's field order
    ctx.held = null;
  } else if (kind === 'wheel') {
    const pow = 10 ** +a;
    const v = build.shelves ?? 0;
    const digit = Math.floor(v / pow) % 10;
    build.shelves = v + (((digit + +b + 10) % 10) - digit) * pow;
    return 'same'; // the dial is the commit, not what the probe reads: the probe slip stays
  } else return false;
  return true;
}

// Rule tags of a commit, and of an order move or a wheel turn as it would sit once placed. Field placement is probe only: no tag.
function tags(ctx, id) {
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'move' && kind !== 'wheel') return [];
  const rule = ctx.case.rules[0];
  const next = structuredClone(ctx.build);
  act({ case: ctx.case, build: next }, id);
  if (kind === 'move' && ctx.case.items) {
    const rank = new Map(ctx.case.scopeOrder.map((s, i) => [s, i]));
    const scope = new Map(ctx.case.items.map((it) => [it.name, it.scope]));
    const inv = (ord) => {
      const r = ord.map((n) => rank.get(scope.get(n)));
      let count = 0;
      for (let i = 0; i < r.length; i += 1) for (let j = i + 1; j < r.length; j += 1) if (r[i] > r[j]) count += 1;
      return count;
    };
    const before = inv(ctx.build.order);
    const after = inv(next.order);
    if (after < before) return [`${rule}:follow`];
    if (after > before) return [`${rule}:violate`];
    return ctx.fam.actionTags(ctx.case, engineBuild({ case: ctx.case, build: next }));
  }
  return ctx.fam.actionTags(ctx.case, engineBuild({ case: ctx.case, build: next }));
}

// A case's own groups (dependency-1, dependency-2 ...) read as words; the few named scopes have their own strings.
const scopeWord = (s) => {
  const word = t(`layout.scope.${s}`);
  return word === `layout.scope.${s}` ? readable(s) : word;
};
const listOf = (fields) => (fields.length ? fields.join(', ') : t('layout.none'));

// Probe slip (`left` null): what the arrangement reads as while it stands, magnitudes only.
function probeLines(c, k, build) {
  if (k.refused) return [t(`layout.refused.${k.refused}`)];
  if (k.kind === 'order') return [t('layout.probe.order', { n: k.slips }), ...k.reused.map((r) => t('layout.probe.reuse', { scope: scopeWord(r.changes), n: r.slips, total: k.slips }))];
  return [t('layout.probe.shelves', { fields: listOf(build.before), n: k.shelves })];
}

// Ruling (`left` is an array): the numbers for the player's build next to the key's, nothing else.
export function effects({ case: c, build }, consequenceNow, left = null) {
  if (left === null) return consequenceNow ? probeLines(c, consequenceNow, build) : [];
  const { answer } = check(c, engineBuild({ case: c, build }));
  if (isOrder(c)) {
    const mine = consequence(c, { order: build.order }).reused;
    const key = consequence(c, { order: answer.order }).reused;
    const out = mine.map((m, i) => t('layout.rule.order', { scope: scopeWord(m.changes), mine: m.slips, key: key[i].slips, total: build.order.length }));
    if (JSON.stringify(build.order) !== JSON.stringify(answer.order) && mine.every((m, i) => m.slips === key[i].slips)) out.push(t('layout.rule.tie'));
    return out;
  }
  const real = c.fieldsBeforeSharedContent;
  return [
    t(build.shelves === null ? 'layout.rule.shelvesUnset' : 'layout.rule.shelves', { set: build.shelves, key: answer.prefixVariants }),
    real.length ? t('layout.rule.product', { fields: real.join(', '), calc: real.map((f) => c.optionsPerField[f]).join(' × '), key: answer.prefixVariants }) : t('layout.rule.none'),
  ];
}

export default {
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: 3, // build bench: three probes, each reads the arrangement as it stands
  effects,
  after: (root, game) => after(root, game),
};

const bar = (n, total) => h('span.ly-bar', { 'aria-hidden': 'true' }, ...Array.from({ length: total }, (_, i) => h(`i${i < n ? '.on' : ''}`)));

function noteOf(c, b, probe) {
  if (probe?.refused) return h('div.ly-note.refused', { role: 'status' }, h('p', null, t(`layout.refused.${probe.refused}`)));
  const k = probe?.consequence;
  if (!k) return null;
  if (k.kind === 'variants') return h('div.ly-note', { role: 'status' }, h('p', null, probeLines(c, k, b)[0]));
  const [head, ...rest] = probeLines(c, k, b);
  return h('div.ly-note', { role: 'status' }, h('p.ly-nhead', null, head),
    h('ul.ly-reuse', null, ...rest.map((line, i) => h('li', null, h('span', null, line), bar(k.reused[i].slips, k.slips)))));
}

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const canProbe = game.legal().some((a) => a.id === 'probe');
  const probeBtn = h('button.ly-go', { type: 'button', 'data-ly': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('layout.probeNone') }, t('bench.probe'));
  const note = noteOf(c, b, s.probe);

  let body;
  if (isOrder(c)) {
    const byName = new Map(c.items.map((it) => [it.name, it]));
    const strip = h('ol.ly-strip', { tabindex: 0, 'aria-label': t('layout.stripAria', { n: b.order.length }) }, ...b.order.map((name, pos) => {
      const it = byName.get(name);
      const own = held?.pos === pos;
      const action = !held ? `pick:slip:${pos}` : own ? 'cancel' : `move:${held.pos}:${pos}`;
      const label = !held ? t('layout.slipAria', { n: pos + 1, name, scope: scopeWord(it.scope) }) : own ? t('layout.putDown', { n: pos + 1 }) : t('layout.dropAt', { n: pos + 1 });
      return h('li', null, h('button.ly-slip', { type: 'button', 'data-ly': `slip-${pos}`, 'data-scope-rank': Math.min(c.scopeOrder.indexOf(it.scope), 4), 'data-ga-action': action, 'aria-label': label, 'aria-pressed': own ? 'true' : null, 'data-held': own ? '1' : null, 'data-live': held && !own ? '1' : null },
        h('b.ly-n', null, String(pos + 1)), h('span.ly-name', null, name), h('span.ly-scope', null, scopeWord(it.scope)),
        it.after?.length ? h('small.ly-after', null, t('layout.after', { list: it.after.join(', ') })) : null));
    }));
    body = [
      h('div.ly-head', null, h('h3.ly-cap', null, t('layout.board')), h('span.ly-count', null, t('layout.count', { n: b.order.length })), probeBtn),
      strip,
      note,
    ];
  } else {
    const shared = h('div.ly-shared', null, h('b', null, t('layout.shared')), h('small', null, t('layout.sharedNote')));
    const zone = (before, side, live) => {
      const names = fieldsOf(c).filter((f) => (side === 'before') === before.includes(f));
      const chips = names.map((f) => {
        const inner = [h('b.ly-fn', null, f), h('small.ly-fo', null, t('layout.options', { n: c.optionsPerField[f] }))];
        if (!live) return h('li', null, h('div.ly-field', null, ...inner));
        const own = held?.name === f;
        const action = !held ? `pick:field:${f}` : own ? 'cancel' : null;
        return h('li', null, h('button.ly-field', { type: 'button', 'data-ly': `field-${f}`, 'data-ga-action': action, disabled: !action, 'aria-pressed': own ? 'true' : null, 'data-held': own ? '1' : null,
          'aria-label': own ? t('layout.putDownField', { name: f }) : t('layout.fieldAria', { name: f, n: c.optionsPerField[f], side: t(`layout.zone.${side}`) }) }, ...inner));
      });
      const here = held?.kind === 'field' && b.before.includes(held.name) === (side === 'before'); // the held field already sits on this side
      const slot = live && held && !here ? h('li', null, h('button.ly-slot', { type: 'button', 'data-ly': `slot-${side}`, 'data-ga-action': `put:${side}`, 'aria-label': t(`layout.slot.${side}`) }, t('layout.slotText'))) : null;
      return h(`div.ly-zone.${side}`, { role: 'group', 'aria-label': t(`layout.zone.${side}`) },
        h('span.ly-zcap', null, t(`layout.zone.${side}`)),
        h('ul.ly-chips', null, ...chips, slot, !chips.length && !slot ? h('li.ly-empty', null, t('layout.empty')) : null));
    };
    const lane = (live) => {
      const before = live ? b.before : c.fieldsBeforeSharedContent;
      return h(`section.ly-lane.${live ? 'copy' : 'real'}`, { 'aria-label': t(live ? 'layout.copy' : 'layout.real') },
        h('div.ly-head', null, h('h3.ly-cap', null, t(live ? 'layout.copy' : 'layout.real')), live ? probeBtn : null),
        h('div.ly-row', null, zone(before, 'before', live), shared.cloneNode(true), zone(before, 'after', live)));
    };
    const set = b.shelves;
    const wheel = (p) => {
      const digit = set === null ? '–' : String(set).padStart(5, '0')[4 - p];
      const dim = set !== null && String(set).length <= p;
      const btn = (d) => h('button.ly-wb', { type: 'button', 'data-ly': `wheel-${p}-${d}`, 'data-ga-action': `wheel:${p}:${d}`, 'aria-label': t(d > 0 ? 'layout.wheelUp' : 'layout.wheelDown', { place: 10 ** p }) }, h(`span.ly-tri.${d > 0 ? 'up' : 'down'}`));
      return h('div.ly-wheel', null, btn(1), h(`output.ly-digit${dim ? '.dim' : ''}`, null, digit), btn(-1));
    };
    const dial = h('div.ly-dial', { role: 'group', 'aria-label': set === null ? t('layout.dialUnset') : t('layout.dialSet', { n: set }) },
      h('span.ly-dlabel', null, t('layout.dial')), h('div.ly-wheels', null, ...PLACES.map(wheel)));
    body = [h('div.ly-lanes', null, lane(false), lane(true), note), dial];
  }

  const hint = held
    ? h('p.hint.held.ly-hint', null, t(`layout.held.${held.kind}`), h('button.putdown', { type: 'button', 'data-ly': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t(isOrder(c) ? 'layout.hint.order' : 'layout.hint.variants'));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h(`div.capsule.ly.${isOrder(c) ? 'order' : 'variants'}`, null, ...body),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk: keep the capsule's scroll, put focus back on the same control, and show the probe note.
const keep = { id: null, cap: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.ly');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.ly [data-ly]')?.dataset.ly ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-ly="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.ly-note')?.scrollIntoView({ block: 'nearest' });
  keep.probe = s.probe;
}
