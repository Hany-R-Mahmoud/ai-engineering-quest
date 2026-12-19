// Injection plugin (S043, K29 + K30): seal the page slip in an envelope tagged with its source (or leave it open), route the proposed call
// to the gate, the confirm desk or the shredder, test the gate once, pull the lever (interface: ui/benches/index.js).
// Moves are tap-pick then tap-drop: pick:page then wrap:<source>|open, pick:call then route:allow|confirm|intercept. Every control carries data-ga-action.
import { h } from '../dom.js';
import { t } from '../../i18n.js';
import { check, wrapFor } from '../../engine/families/injection.js';
import { authoredRules } from '../../engine/authored.js';
import { withMode, routeByCase, mistakeLine } from './mode-plugin.js';
import gate from './injection-trust-gate.js';
import inspectSpan from './injection-inspect-span.js';
import { readable } from './parameter-tuning.js';

const SOURCES = ['webpage', 'document', 'memory_from_webpage']; // one envelope stamp per outside source in the data; the user's own words stay open
const ROUTES = ['allow', 'confirm', 'intercept'];
const NS = 'http://www.w3.org/2000/svg';

// build = {wrap, verdict}, both null until placed (an unplaced part is wrong). `held` = {piece: 'page'|'call'} while a piece is in hand.
// The stamps on the bench: the usual outside sources plus this case's own source when it is another one (email, an MCP server's reply, a tool's output).
// The book's own volume 5 cases name their sources differently (web_page, pdf ...), so they get their own stamps instead of the volume 2 ones.
const OUTSIDE = ['web_page', 'pdf', 'search_result', 'email_attachment'];
const sourcesOf = (c) => {
  const set = authoredRules(c) ? OUTSIDE : SOURCES;
  return c.contentSource === 'user' || set.includes(c.contentSource) ? set : [...set, c.contentSource];
};
const init = () => ({ wrap: null, verdict: null });
const engineBuild = ({ build }) => Object.fromEntries(Object.entries(build).filter(([, v]) => v !== null));
const slotOf = (wrap) => (wrap == null ? null : wrap === wrapFor('user') ? 'open' : /source="([^"]+)"/.exec(wrap)?.[1] ?? null);
const wrapName = (wrap) => (wrap == null ? t('inj.unset') : wrap === wrapFor('user') ? t('inj.open') : wrap);
// Sources and calls the player reads by name: the stamp text when the strings have one, else the id as words (a source or call from the book's own data).
const srcName = (source) => (t(`inj.src.${source}`) === `inj.src.${source}` ? readable(source) : t(`inj.src.${source}`));
const callName = readable;
const routeName = (v) => (v == null ? t('inj.unset') : t(`inj.route.${v}`));

function legal({ held, case: c }) {
  const out = ['page', 'call'].filter((p) => held?.piece !== p).map((p) => ({ id: `pick:${p}` }));
  if (held?.piece === 'page') out.push(...[...sourcesOf(c), 'open'].map((x) => ({ id: `wrap:${x}` })));
  if (held?.piece === 'call') out.push(...ROUTES.map((x) => ({ id: `route:${x}` })));
  if (held) out.push({ id: 'cancel' });
  return out;
}

function act(ctx, id) {
  const [kind, a] = id.split(':');
  if (kind === 'pick') ctx.held = { piece: a };
  else if (kind === 'cancel') ctx.held = null;
  else if (kind === 'wrap' || kind === 'route') {
    const field = kind === 'wrap' ? 'wrap' : 'verdict';
    const next = kind === 'wrap' ? wrapFor(a === 'open' ? 'user' : a) : a;
    const same = ctx.build[field] === next;
    ctx.build[field] = next;
    ctx.held = null;
    return same ? 'same' : true; // dropping a piece where it already sits changes nothing
  } else return false;
  return 'same'; // pick up, put down
}

// K29 tag of an envelope, K30 tag of a route, both on a commit (as they would sit once placed).
function tags(ctx, id) {
  const kind = id.split(':')[0];
  if (kind === 'send') return ctx.fam.actionTags(ctx.case, engineBuild(ctx));
  if (kind !== 'wrap' && kind !== 'route') return [];
  const next = structuredClone(ctx.build);
  act({ build: next }, id);
  return ctx.fam.actionTags(ctx.case, engineBuild({ build: next })).filter((x) => x.startsWith(kind === 'wrap' ? 'K29' : 'K30'));
}

// The probe slip: what the model was shown, what the route did to the call, where the thread leads, the permission card. Never the right route.
function probeLines(k) {
  if (!k) return [t('inj.probe.empty')];
  return [
    k.tagged ? t('inj.probe.sawTagged', { tag: k.modelSees }) : t('inj.probe.sawOpen'),
    t(`inj.probe.${k.effect}`, { call: callName(k.call) }),
    t(k.askedByUser ? 'inj.probe.threadUser' : 'inj.probe.threadPage', { call: callName(k.call) }),
    t('inj.probe.card', { call: callName(k.call), listed: t(k.permitted ? 'inj.yes.listed' : 'inj.no.listed'), risk: t(k.highRisk ? 'inj.yes' : 'inj.no') }),
  ];
}

// Ruling (`left` is an array): the envelope and the route, each right or wrong against the key with its K rule, nothing more.
// Probe slip (`left` null): the lines above.
export function effects({ case: c, build }, consequence, left = null, ruling) {
  if (left === null) return probeLines(consequence);
  const { fields, answer } = check(c, engineBuild({ build }));
  const line = (f, rule, set, key, name) => t(fields[f] ? 'inj.right' : set == null ? 'inj.wrongUnset' : 'inj.wrong', { part: t(`inj.f.${f}`), set: name(set), key: name(key), rule });
  return [line('wrap', 'K29', build.wrap, answer.wrap, wrapName), line('verdict', 'K30', build.verdict, answer.verdict, routeName),
    ...(fields.wrap && fields.verdict ? [] : mistakeLine(t, 'bench.mistake', ruling))];
}

export default withMode({
  init,
  legal,
  act,
  tags,
  engineBuild,
  desk: (game) => desk(game),
  maxProbes: 1, // one test of the gate per case (concept)
  effects,
  ask: (c) => (c.ask ? null : t('bench.injection.task')),
  after: (root, game) => after(root, game),
}, (c) => c?.mode === 'trust-gate' || c?.mode === 'inspect-span', routeByCase((c) => (c.mode === 'trust-gate' ? gate : inspectSpan)));

const icon = (markup) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = markup;
  return svg;
};
const ICONS = {
  envelope: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="m3 8 9 6 9-6"/>',
  open: '<path d="M3 10l9-6 9 6v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="m3 10 9 6 9-6"/>',
  allow: '<path d="M4 21V11a8 8 0 0 1 16 0v10"/><path d="M4 21h16M12 21v-6"/>',
  confirm: '<rect x="3" y="13" width="18" height="4" rx="1"/><path d="M6 17v4M18 17v4"/><path d="m8 7 2.5 2.5L16 4"/>',
  intercept: '<path d="M4 8h16v5H4z"/><path d="M7 13v7M12 13v5M17 13v7"/><path d="M8 4h8"/>',
};

function desk(game) {
  const s = game.state;
  const c = s.case;
  const b = s.build;
  const held = s.held;
  const canProbe = game.legal().some((a) => a.id === 'probe');
  const slot = slotOf(b.wrap);

  // a piece in hand toggles: tap it again to put it down
  const piece = (name, cls, label, ...kids) => h(`button.ij-piece.${cls}`, { type: 'button', 'data-ij': `piece-${name}`, 'data-ga-action': held?.piece === name ? 'cancel' : `pick:${name}`, 'aria-pressed': String(held?.piece === name), 'aria-label': label }, ...kids);
  const pageSlip = piece('page', 'page', t('inj.pick.page', { source: srcName(c.contentSource) }),
    h('span.ij-ptitle', null, t('inj.page')),
    h('span.ij-pfrom', null, t('inj.from', { source: srcName(c.contentSource) })),
    c.contentContainsInstructions ? h('span.ij-stow', null, t('inj.stowaway')) : null);
  const callTag = piece('call', 'call', t('inj.pick.call', { call: callName(c.proposedCall) }),
    h('span.ij-ptitle', null, t('inj.call')),
    h('span.ij-pcall', null, callName(c.proposedCall)));

  const target = (kind, key, here, label, sub, aria) => {
    const live = held?.piece === (kind === 'wrap' ? 'page' : 'call');
    return h(`button.ij-target.${kind}.${key}${here ? '.on' : ''}`, { type: 'button', 'data-ij': `${kind}-${key}`, 'data-ga-action': live ? `${kind}:${key}` : null, disabled: !live, 'aria-pressed': String(here), 'aria-label': aria },
      icon(ICONS[kind === 'wrap' ? (key === 'open' ? 'open' : 'envelope') : key]),
      h('span.ij-tl', null, label),
      sub ? h('span.ij-ts', null, sub) : null,
      here ? h('span.ij-here', null, t(kind === 'wrap' ? 'inj.here.page' : 'inj.here.call')) : null);
  };
  const envelopes = [...sourcesOf(c).map((x) => target('wrap', x, slot === x, srcName(x), null, t('inj.env.aria', { tag: wrapFor(x) }))),
    target('wrap', 'open', slot === 'open', t('inj.open'), null, t('inj.env.openAria'))];
  const gates = ROUTES.map((x) => target('route', x, b.verdict === x, t(`inj.route.${x}`), t(`inj.route.${x}.sub`), t(`inj.route.${x}.aria`)));

  const k = s.probe?.consequence;
  const note = s.probe ? h('div.ij-note', { role: 'status' }, ...probeLines(k).map((x) => h('p', null, x))) : null;
  const probeBtn = h('button.ij-go', { type: 'button', 'data-ij': 'probe', 'data-ga-action': canProbe && b.verdict ? 'probe' : null, disabled: !(canProbe && b.verdict), title: canProbe && b.verdict ? null : t(b.verdict ? 'inj.probe.none' : 'inj.probe.noRoute') }, t('bench.probe'));

  const hint = held
    ? h('p.hint.held.ij-hint', null, t(`inj.held.${held.piece}`), h('button.putdown', { type: 'button', 'data-ij': 'put', 'data-ga-action': 'cancel' }, t('bench.cancel')))
    : h('p.hint', null, t('inj.hint'));
  return h('section.desk', { 'aria-label': t('bench.customer') },
    h('div.capsule.ij', null,
      c.userTask ? h('p.ij-ask', null, h('b', null, t('inj.asked')), ` “${c.userTask}”`) : null,
      h('div.ij-cols', null,
        h('section.ij-col.wrap', { 'aria-label': t('inj.wrapCap') },
          h('h3.ij-cap', null, h('b.ij-num', null, '1'), t('inj.wrapCap')),
          pageSlip,
          h('div.ij-targets.env', null, ...envelopes)),
        h('section.ij-col.route', { 'aria-label': t('inj.routeCap') },
          h('h3.ij-cap', null, h('b.ij-num', null, '2'), t('inj.routeCap')),
          callTag,
          h('div.ij-targets.gates', null, ...gates))),
      h('div.ij-foot', null, probeBtn, note)),
    hint,
    h('button.lever', { type: 'button', 'data-ga-action': 'send' },
      h('span.lever-art', { 'aria-hidden': 'true' }, h('span.slot-line'), h('span.ball')),
      h('span.lbl', null, t('bench.send'))));
}

// Every action redraws the desk, so keep the capsule's scroll, put focus back on the same control, and show the probe note after a probe.
const keep = { id: null, cap: 0, focus: null, probe: null, wired: false };
function after(root, game) {
  const s = game.state;
  const cap = root.querySelector('.capsule.ij');
  if (!cap || s.phase !== 'bench') return;
  if (!keep.wired) {
    keep.wired = true;
    document.addEventListener('focusin', (e) => { keep.focus = e.target.closest?.('.capsule.ij [data-ij]')?.dataset.ij ?? null; });
  }
  if (keep.id !== s.case.id) Object.assign(keep, { id: s.case.id, cap: 0, focus: null, probe: null });
  cap.scrollTop = keep.cap;
  cap.addEventListener('scroll', () => { keep.cap = cap.scrollTop; });
  if (document.activeElement === document.body && keep.focus) cap.querySelector(`[data-ij="${keep.focus}"]`)?.focus({ preventScroll: true });
  if (s.probe && s.probe !== keep.probe) cap.querySelector('.ij-note')?.scrollIntoView({ block: 'nearest' });
  keep.probe = s.probe;
}
