// Attention, modes "cross-attention" and "loss-mask".
// cross-attention: sort text tokens and vision patches into reads or masked; text is causal up to query, vision has no mask.
// loss-mask: sort each token into visible+loss, visible+ignored, or masked (hidden from model).
import { t } from '../../i18n.js';
import { solve } from '../../engine/families/attention.js';
import { bins } from './bins.js';
import { mistakeLine } from './mode-plugin.js';

const place = ({ build }, id, bay) => {
  const same = build.place[id] === bay;
  build.place[id] = bay;
  return same ? 'same' : true;
};

const cross = bins({
  ask: () => t('bench.task.attention.cross-attention'),
  init: () => ({ place: {} }),
  head: (c) => [t('bench.xa.brief', { q: c.query + 1, word: c.text[c.query] })],
  sections: (c, { place: p }) => {
    const bays = ['reads', 'masked'].map((id) => ({ id, label: t(`bench.xa.bay.${id}`), hint: t(`bench.xa.bayHint.${id}`) }));
    const at = (id) => (p[id] ? [p[id]] : []);
    return [
      {
        key: 'text',
        title: t('bench.xa.textTitle'),
        dense: true,
        chips: c.text.map((w, i) => ({ id: `t~${i}`, label: t('bench.xa.textTok', { n: i + 1, word: w }), lines: i === c.query ? [t('bench.xa.queryTag')] : [] })),
        bays,
        where: at,
      },
      {
        key: 'vision',
        title: t('bench.xa.visionTitle'),
        dense: true,
        chips: c.vision.map((_, i) => ({ id: `v~${i}`, label: t('bench.xa.patch', { n: i + 1 }), lines: [] })),
        bays,
        where: at,
      },
    ];
  },
  place,
  ready: (c, { place: p }) => c.text.every((_, i) => p[`t~${i}`]) && c.vision.every((_, i) => p[`v~${i}`]),
  engineBuild: (c, { place: p }) => ({
    selfVisible: c.text.flatMap((_, i) => (p[`t~${i}`] === 'reads' ? [i] : [])),
    selfMasked: c.text.flatMap((_, i) => (p[`t~${i}`] === 'masked' ? [i] : [])),
    crossVisible: c.vision.flatMap((_, i) => (p[`v~${i}`] === 'reads' ? [i] : [])),
    crossMasked: c.vision.flatMap((_, i) => (p[`v~${i}`] === 'masked' ? [i] : [])),
  }),
  effects: ({ case: c }, consequence, left, ruling) => {
    const lines = left.map((id) => {
      const [kind, idx] = id.split('~');
      const i = Number(idx);
      if (kind === 'v') return t('bench.xa.fix.visionRead', { n: i + 1 });
      return t(i <= c.query ? 'bench.xa.fix.textRead' : 'bench.xa.fix.textMask', { n: i + 1, word: c.text[i], q: c.query + 1 });
    });
    return [...lines, ...(left.length ? mistakeLine(t, 'bench.mistake', ruling) : [])];
  },
});

const roleAt = (c, i) => c.spans.find((s) => i >= s.start && i < s.end)?.role ?? null;

const lossMask = bins({
  ask: () => t('bench.task.attention.loss-mask'),
  init: () => ({ place: {} }),
  head: (c) => [
    t('bench.lm.brief'),
    ...c.spans.map((s) => t('bench.lm.span', { from: s.start + 1, to: s.end, role: t(`bench.lm.role.${s.role}`) })),
  ],
  sections: (c, { place: p }) => [{
    key: 'tokens',
    dense: true,
    chips: c.tokens.map((w, i) => {
      const role = roleAt(c, i);
      return { id: String(i), label: t('bench.lm.tok', { n: i + 1, word: w }), lines: [role ? t(`bench.lm.role.${role}`) : t('bench.lm.noSpan')] };
    }),
    bays: ['loss', 'ignored', 'masked'].map((id) => ({ id, label: t(`bench.lm.bay.${id}`), hint: t(`bench.lm.bayHint.${id}`) })),
    where: (id) => (p[id] ? [p[id]] : []),
  }],
  place,
  ready: (c, { place: p }) => c.tokens.every((_, i) => p[String(i)]),
  engineBuild: (c, { place: p }) => ({
    visible: c.tokens.flatMap((_, i) => (p[String(i)] === 'loss' || p[String(i)] === 'ignored' ? [i] : [])),
    loss: c.tokens.flatMap((_, i) => (p[String(i)] === 'loss' ? [i] : [])),
    ignored: c.tokens.flatMap((_, i) => (p[String(i)] === 'ignored' || p[String(i)] === 'masked' ? [i] : [])),
  }),
  effects: ({ case: c, build }, consequence, left, ruling) => {
    const answer = solve(c);
    const lines = left.map((idx) => {
      const i = Number(idx);
      const set = build.place[idx];
      if (set === 'masked') return t('bench.lm.fix.visible', { n: i + 1, word: c.tokens[i] });
      return t(answer.loss.includes(i) ? 'bench.lm.fix.loss' : 'bench.lm.fix.ignored', { n: i + 1, word: c.tokens[i] });
    });
    return [...lines, ...(left.length ? mistakeLine(t, 'bench.mistake', ruling) : [])];
  },
});

export default { cross, lossMask };
