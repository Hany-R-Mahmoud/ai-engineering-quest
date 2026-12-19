// Pet-shop plugin (S065): a wall of 100 cages, a totals ledger and an index card box. Query cases: tap-pick the runner and drop it on a source,
// then place the answer (a cat tile, or bead piles and a number on +/- dials). Event cases: apply each event to the ledger one by one (or recount
// the wall) and place the tally beads. Every control carries data-ga-action (interface: ui/benches/index.js).
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, consequence, kind, questionText, ROUTES } from '../../engine/families/pet-shop.js';

const STEPS = [-5, -1, 1, 5];
const MAX_DIAL = 120; // 100 cages and up to three added ones
const cat = (v) => t(`pet.cat.${v}`);
// build = {route, colour, dials: {black, white, count}, applied: [bool per event], recount}; null = nothing placed yet (0 is a real answer).
// `held` = {tool: 'runner'} or {tool: 'cat', color} while a piece is in hand.
const init = (c) => ({ route: null, colour: null, dials: { black: null, white: null, count: null }, applied: (c.events ?? []).map(() => false), recount: false });

function engineBuild({ case: c, build: b }) {
  const k = kind(c);
  const { black, white, count } = b.dials;
  const pair = black === null || white === null ? undefined : { black, white };
  if (k === 'events') return { totals: pair, summaryUpdates: b.recount ? 0 : b.applied.filter(Boolean).length || undefined };
  const answer = k === 'single' ? b.colour ?? undefined : k === 'count' ? pair : count ?? undefined;
  return { route: b.route ?? undefined, answer };
}

const dialsOf = (c) => (kind(c) === 'events' || kind(c) === 'count' ? ['black', 'white'] : kind(c) === 'new_dimension' ? ['count'] : []);

function legal({ case: c, build, held }) {
  const out = dialsOf(c).flatMap((d) => STEPS.map((n) => ({ id: `dial:${d}:${n}` })));
  if (kind(c) === 'events') return [...build.applied.map((_, i) => ({ id: `apply:${i}` })), { id: 'recount' }, ...out];
  const picks = [{ tool: 'runner', id: 'pick:runner' }, ...(kind(c) === 'single' ? ['black', 'white'].map((x) => ({ tool: 'cat', color: x, id: `pick:${x}` })) : [])];
  out.push(...picks.filter((p) => !(held && held.tool === p.tool && held.color === p.color)).map((p) => ({ id: p.id })));
  if (held?.tool === 'runner') out.push(...ROUTES.map((r) => ({ id: `route:${r}` })));
  if (held?.tool === 'cat') out.push({ id: 'put:answer' });
  if (held) out.push({ id: 'cancel' });
  return out;
}

function act(ctx, id) {
  const [verb, a, n] = id.split(':');
  const { build: b, held } = ctx;
  if (verb === 'pick') ctx.held = a === 'runner' ? { tool: 'runner' } : { tool: 'cat', color: a };
  else if (verb === 'cancel') ctx.held = null;
  else if (verb === 'route' && held?.tool === 'runner') {
    const same = b.route === a;
    b.route = a;
    ctx.held = null;
    return same ? 'same' : true;
  } else if (verb === 'put' && held?.tool === 'cat') {
    const same = b.colour === held.color;
    b.colour = held.color;
    ctx.held = null;
    return same ? 'same' : true;
  } else if (verb === 'dial') b.dials[a] = Math.min(MAX_DIAL, Math.max(0, (b.dials[a] ?? 0) + Number(n)));
  else if (verb === 'apply') {
    b.applied[Number(a)] = !b.applied[Number(a)];
    b.recount = false;
  } else if (verb === 'recount') {
    b.recount = !b.recount;
    if (b.recount) b.applied = b.applied.map(() => false);
  } else return false;
  return verb === 'pick' || verb === 'cancel' ? 'same' : true;
}

// K39 and K40 tags of a commit, and of a route, answer, event or recount as it would sit once placed. Picking and dials carry the tag of the arrangement they leave.
function tags(ctx, id) {
  const verb = id.split(':')[0];
  if (verb === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (!['route', 'apply', 'recount'].includes(verb)) return [];
  const next = { case: ctx.case, build: structuredClone(ctx.build), held: ctx.held };
  act(next, id);
  return ctx.fam.actionTags(ctx.case, engineBuild(next));
}

const showAns = (v) => (v == null ? t('pet.unset') : typeof v === 'object' ? t('pet.val.pair', v) : typeof v === 'string' ? cat(v) : String(v));
const showUpd = (v) => (v == null ? t('pet.unset') : v === 0 ? t('pet.val.recount') : t('pet.val.updates', { n: v }));

// Probe slip (`left` null): only the runner's clock for the arrangement as it stands. Ruling (`left` an array): each field right or wrong with its K rule.
export function effects({ case: c, build }, cons, left = null) {
  const k = kind(c);
  if (left === null) {
    if (!cons) return [];
    if (cons.kind === 'events') return [t(build.recount ? 'pet.probe.walk' : 'pet.probe.touch', { n: cons.touches })];
    const src = t(`pet.src.${cons.route}`);
    return [t('pet.probe.reads', { src, n: cons.reads }), ...(cons.answered ? [] : [t('pet.probe.dry', { src })])];
  }
  const { fields, answer } = check(c, engineBuild({ case: c, build }));
  const eb = engineBuild({ case: c, build });
  const shown = { route: (v) => (v ? t(`pet.src.${v}`) : t('pet.unset')), answer: showAns, totals: showAns, summaryUpdates: showUpd };
  return Object.keys(fields).map((f) => t(fields[f] ? 'pet.right' : eb[f] === undefined ? 'pet.wrongUnset' : 'pet.wrong', { field: t(`pet.f.${f}`), rule: k === 'events' ? 'K40' : 'K39', set: shown[f](eb[f]), key: shown[f](answer[f]) }));
}

export default {
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: 1, // route bench: one probe, always below the number of targets
  effects,
  after: (root, game) => after(root, game),
};

const keep = { id: null, cap: 0, focus: null, shelf: null, wired: false };

function wall(c) {
  const rows = [...(c.cages ?? [])].sort((x, y) => x.cage - y.cage);
  const cell = (r, big) => h(`span.ps-cage.${r.cat}${big ? '.big' : ''}`, { role: 'img', 'aria-label': t('pet.cage', { n: r.cage, color: cat(r.cat).toLowerCase() }) }, h('b', null, String(r.cage)), h('i'));
  const shelves = Array.from({ length: Math.ceil(rows.length / 10) }, (_, i) => rows.slice(i * 10, i * 10 + 10));
  const toggle = (n) => (e) => {
    keep.shelf = keep.shelf === n ? null : n;
    const root = e.currentTarget.closest('.ps-shelves');
    root.querySelectorAll('.ps-shelf').forEach((b, i) => b.setAttribute('aria-expanded', String(keep.shelf === i)));
    root.querySelectorAll('.ps-mag').forEach((m, i) => { m.hidden = keep.shelf !== i; });
  };
  const label = (r, i) => t('pet.shelf', { n: i + 1, from: r[0].cage, to: r[r.length - 1].cage });
  return h('section.ps-wall', { 'aria-label': t('pet.wall', { n: rows.length }) },
    h('h3.ps-cap', null, t('pet.wall', { n: rows.length })),
    h('div.ps-grid', { role: 'group', 'aria-label': t('pet.wall', { n: rows.length }) }, ...rows.map((r) => cell(r))),
    h('div.ps-shelves', null, ...shelves.flatMap((r, i) => [
      h('button.ps-shelf', { type: 'button', 'data-ps': `shelf-${i}`, 'aria-expanded': String(keep.shelf === i), 'aria-label': label(r, i), onclick: toggle(i) },
        h('span', null, label(r, i)), h('span.ps-dots', { 'aria-hidden': 'true' }, ...r.map((x) => h(`i.${x.cat}`)))),
      h('div.ps-mag', { role: 'group', 'aria-label': label(r, i), hidden: keep.shelf !== i }, ...r.map((x) => cell(x, true))),
    ])));
}

const dial = (f) => (b) => h('div.ps-dial', { role: 'group', 'aria-label': t(`pet.pile.${f}`) },
  h('span.ps-dlabel', null, t(`pet.pile.${f}`)),
  h('div.ps-dialrow', null,
    ...[-5, -1].map((n) => stepBtn(f, n)),
    h('output.ps-read', { 'aria-label': b.dials[f] === null ? t('pet.unset') : null }, b.dials[f] === null ? '–' : String(b.dials[f])),
    ...[1, 5].map((n) => stepBtn(f, n))));
const stepBtn = (f, n) => h('button.ps-step', { type: 'button', 'data-ps': `dial-${f}-${n}`, 'data-ga-action': `dial:${f}:${n}`, 'aria-label': t(n < 0 ? 'pet.minus' : 'pet.plus', { dial: t(`pet.pile.${f}`), n: Math.abs(n) }) }, `${n < 0 ? '−' : '+'}${Math.abs(n)}`);

const eventText = (e) => t(`pet.event.${e.op}`, { cage: e.cage, cat: e.cat });

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const k = kind(c);
  const cons = s.probe?.consequence ?? null;
  const ready = consequence(c, engineBuild({ case: c, build: b })) !== null;
  const canProbe = ready && game.legal().some((a) => a.id === 'probe');
  const total = (c.cages ?? []).length;

  const question = h('p.ps-question', null, h('b', null, t('pet.question')), ' ', questionText(c));
  const piles = h('div.ps-dials', null, ...dialsOf(c).map((f) => dial(f)(b)));

  let work;
  if (k === 'events') {
    const before = (c.cages ?? []).reduce((a, r) => ({ ...a, [r.cat]: a[r.cat] + 1 }), { black: 0, white: 0 });
    const n = b.recount ? 0 : b.applied.filter(Boolean).length;
    work = [
      h('section.ps-ledger', { 'aria-label': t('pet.ledger') }, h('h3.ps-cap', null, t('pet.ledger')), h('p', null, t('pet.ledger.before', before)), h('p.ps-count', null, t('pet.ledger.updates', { n }))),
      h('section.ps-events', { 'aria-label': t('pet.events') }, h('h3.ps-cap', null, t('pet.events')),
        h('ol', null, ...c.events.map((e, i) => h('li', null,
          h('span.ps-ev', null, eventText(e)),
          h('button.ps-apply', { type: 'button', 'data-ps': `apply-${i}`, 'data-ga-action': `apply:${i}`, 'aria-pressed': String(b.applied[i]), 'aria-label': `${t('pet.apply')}: ${eventText(e)}` }, t(b.applied[i] ? 'pet.applied' : 'pet.apply'))))),
        h('button.ps-recount', { type: 'button', 'data-ps': 'recount', 'data-ga-action': 'recount', 'aria-pressed': String(b.recount) }, t(b.recount ? 'pet.recount.on' : 'pet.recount'))),
      h('section.ps-tally', { 'aria-label': t('pet.tally') }, h('h3.ps-cap', null, t('pet.tally')), piles),
    ];
  } else {
    const isRunner = held?.tool === 'runner';
    const src = (r) => h('button.ps-src', { type: 'button', 'data-ps': `src-${r}`, 'data-ga-action': isRunner ? `route:${r}` : null, disabled: !isRunner, 'aria-label': `${t(`pet.src.${r}`)}. ${t(`pet.srcAbout.${r}`, { n: total })}${b.route === r ? `. ${t('pet.here')}` : ''}` },
      h('b', null, t(`pet.src.${r}`)), h('small', null, t(`pet.srcAbout.${r}`, { n: total })), b.route === r ? h('span.ps-here', null, t('pet.here')) : null);
    const runner = h('button.ps-runner', { type: 'button', 'data-ps': 'runner', 'data-ga-action': isRunner ? 'cancel' : 'pick:runner', 'aria-pressed': String(isRunner), 'aria-label': b.route ? t('pet.runner.at', { src: t(`pet.src.${b.route}`) }) : t('pet.runner.free') }, h('span.ps-token', { 'aria-hidden': 'true' }), t('pet.runner'));
    let answer;
    if (k === 'single') {
      const tile = (x) => h('button.ps-tile', { type: 'button', 'data-ps': `cat-${x}`, 'data-ga-action': held?.tool === 'cat' && held.color === x ? 'cancel' : `pick:${x}`, 'aria-pressed': String(held?.tool === 'cat' && held.color === x) }, h(`i.ps-disc.${x}`), cat(x));
      answer = [h('div.ps-tiles', null, tile('black'), tile('white')),
        h('button.ps-slot', { type: 'button', 'data-ps': 'slot', 'data-ga-action': held?.tool === 'cat' ? 'put:answer' : null, disabled: held?.tool !== 'cat', 'aria-label': `${t('pet.slot.put')}: ${b.colour ? cat(b.colour) : t('pet.unset')}` }, h('small', null, t('pet.slot')), b.colour ? h('b', null, h(`i.ps-disc.${b.colour}`), cat(b.colour)) : h('b', null, '–'))];
    } else answer = [piles];
    work = [
      h('section.ps-sources', { 'aria-label': t('pet.f.route') }, h('div.ps-tray', null, runner, h('p.ps-note', null, b.route ? t('pet.runner.at', { src: t(`pet.src.${b.route}`) }) : t('pet.runner.free'))), h('div.ps-srcs', null, ...ROUTES.map(src))),
      h('section.ps-answer', { 'aria-label': t('pet.slot') }, h('h3.ps-cap', null, t('pet.slot')), ...answer),
    ];
  }

  const note = cons ? h('div.ps-probe', { role: 'status' }, ...effects({ case: c, build: b }, cons).map((x) => h('p', null, x))) : null;
  const probeBtn = h('button.ps-go.probe', { type: 'button', 'data-ps': 'probe', 'data-ga-action': canProbe ? 'probe' : null, disabled: !canProbe, title: canProbe ? null : t('pet.probe.none') }, t('bench.probe'));
  const hint = held
    ? h('p.hint.held.ps-hint', null, held.tool === 'runner' ? t('pet.held.runner') : t('pet.held.cat', { color: cat(held.color) }), h('button.putdown', { type: 'button', 'data-ps': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint.ps-hint', null, t(k === 'events' ? 'pet.hint.events' : 'pet.hint'));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.ps', null, h('div.ps-lead', null, question, wall(c)), h('div.ps-work', null, ...work, h('div.ps-probebar', null, probeBtn, note))),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk: keep the capsule's scroll and the open shelf, and put focus back on the same control.
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.ps');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.ps [data-ps]')?.dataset.ps ?? null; });
  }
  if (keep.id !== s.case.id) { Object.assign(keep, { id: s.case.id, cap: 0, focus: null, shelf: null }); cap.querySelectorAll('.ps-mag').forEach((m) => { m.hidden = true; }); cap.querySelectorAll('.ps-shelf').forEach((x) => x.setAttribute('aria-expanded', 'false')); }
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) {
    const el = cap.querySelector(`[data-ps="${keep.focus}"]`);
    if (el && !el.disabled) el.focus({ preventScroll: true });
  }
}
