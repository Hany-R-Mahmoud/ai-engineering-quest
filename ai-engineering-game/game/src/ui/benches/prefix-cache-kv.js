// Prefix-cache plugin, kv-work kind (S019), part b: read how many positions are generated, set two counters (work without a KV cache, work
// with it) on digit dials, pull the lever. The test lane runs one other length (at least three away) and shows both counts for it.
// prefix-cache.js dispatches here when the case has `positions` (interface: ui/benches/index.js). Every control carries data-ga-action.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check } from '../../engine/families/prefix-cache.js';

const PLACES = { withoutCache: 5, withCache: 3, copy: 3 }; // digit wheels per dial: up to 99,999, 999 and 999
const FIELDS = ['withoutCache', 'withCache'];
const num = (n) => n.toLocaleString('en-US');

// build = {withoutCache, withCache, copy}: null until the player sets it (the dials show a dash; 0 is never a start).
const init = () => ({ withoutCache: null, withCache: null, copy: null });
const engineBuild = ({ build }) => Object.fromEntries(Object.entries(build).filter(([, v]) => v !== null));

// each wheel adds or takes away its place value (1, 10, 100, ...)
const legal = () => Object.entries(PLACES).flatMap(([f, n]) => Array.from({ length: n }, (_, p) => 10 ** p).flatMap((d) => [d, -d]).map((d) => ({ id: `dial:${f}:${d}` })));

// true: the test lane's length changed (the machine wipes the probe slip); 'same': a counter moved, the probe describes the lane only.
function act({ build }, id) {
  const [kind, f, d] = id.split(':');
  if (kind !== 'dial' || !Object.hasOwn(PLACES, f)) return false;
  build[f] = Math.min(10 ** PLACES[f] - 1, Math.max(1, (build[f] ?? 0) + Number(d)));
  return f === 'copy' ? true : 'same';
}

// K16 tags of a commit, and of a counter as it would sit. The lane length carries none (the what-if gives no tag).
function tags(ctx, id) {
  const [kind, f] = id.split(':');
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'dial' || f === 'copy') return [];
  const next = structuredClone(ctx.build);
  act({ build: next }, id);
  return ctx.fam.actionTags(ctx.case, engineBuild({ build: next }));
}

// Ruling (`left` is an array): each counter right or wrong against the key (K16). The desk draws its own probe slip.
function effects({ case: c, build }, consequence, left = null) {
  if (left === null) return [];
  const { fields, answer } = check(c, engineBuild({ build }));
  return FIELDS.map((f) => t(fields[f] ? 'pcache.right' : build[f] === null ? 'pcache.wrongDialUnset' : 'pcache.wrong', { field: t(`pcache.kv.f.${f}`), key: num(answer[f]), set: build[f] === null ? '' : num(build[f]), rule: 'K16' }));
}

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const k = s.probe?.consequence ?? null; // both counts for the lane's length, when the probe has run
  const canProbe = b.copy !== null && game.legal().some((a) => a.id === 'probe');

  const dial = (f, label) => {
    const digits = b[f] === null ? null : String(b[f]).padStart(PLACES[f], '0');
    const zeros = digits ? /^0*/.exec(digits)[0].length : 0;
    const wheel = (p) => {
      const place = PLACES[f] - 1 - p;
      const step = (sign) => h('button.kv-step', {
        type: 'button', 'data-kv': `${f}-${sign < 0 ? 'dn' : 'up'}-${place}`, 'data-ga-action': `dial:${f}:${sign * 10 ** place}`,
        'aria-label': t(sign < 0 ? 'pcache.kv.minus' : 'pcache.kv.plus', { dial: label, n: num(10 ** place) }),
      }, sign < 0 ? '−' : '+');
      return h('div.kv-wheel', null, step(1), h(`span.kv-digit${p < zeros ? '.lead' : ''}`, { 'aria-hidden': 'true' }, digits ? digits[p] : '–'), step(-1));
    };
    return h('div.kv-dial', { role: 'group', 'aria-label': label },
      h('span.kv-dlabel', null, label),
      h('div.kv-wheels', { role: 'group', 'aria-label': t('pcache.kv.value', { dial: label, v: b[f] === null ? t('pcache.kv.unset') : num(b[f]) }) }, ...Array.from({ length: PLACES[f] }, (_, p) => wheel(p))));
  };

  const probeBtn = h('button.pc-go', { type: 'button', 'data-kv': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t(b.copy === null ? 'pcache.kv.probeNone' : 'pcache.probe.none') }, t('bench.probe'));
  let note = null;
  if (s.probe?.refused) note = h('div.pc-note.refused', { role: 'status' }, h('p', null, t(`pcache.kv.refused.${s.probe.refused}`)));
  else if (k) note = h('div.pc-note', { role: 'status' }, h('p', null, t('pcache.kv.probe.reads', { n: num(k.positions), without: num(k.withoutCache), with: num(k.withCache) })));

  const counters = h('section.pc-lane.old', { 'aria-label': t('pcache.kv.counters') },
    h('h3.pc-cap', null, t('pcache.kv.counters')),
    h('div.kv-stack', null, dial('withoutCache', t('pcache.kv.f.withoutCache')), dial('withCache', t('pcache.kv.f.withCache'))));
  const lane = h('section.pc-lane.copy', { 'aria-label': t('pcache.lane') },
    h('h3.pc-cap', null, t('pcache.lane')),
    h('div.kv-run', null, dial('copy', t('pcache.kv.copyLen')), probeBtn),
    note);

  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.kv', null,
      h('p.kv-n', null, h('span', null, t('pcache.kv.nCap')), h('b', null, num(c.positions))),
      h('div.pc-lanes', null, counters, lane)),
    h('p.hint', null, t('pcache.kv.hint')),
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk, so keep the scroll of the capsule and put focus back on the same control.
const keep = { id: null, cap: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.kv');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.kv [data-kv]')?.dataset.kv ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-kv="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.pc-note')?.scrollIntoView({ block: 'nearest' }); // show the lane's counts
  keep.probe = s.probe;
}

export default { init, legal, act, tags, engineBuild, desk, effects, after };
