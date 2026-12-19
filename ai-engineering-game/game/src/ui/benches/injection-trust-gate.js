// Injection, mode "trust-gate": each payload goes through the gate (let through) or to review. A payload passes only on a checked receipt of
// the type its format's gate asks for, made for that payload's own purpose. build = {placed: {payloadId: 'allow'|'review'}}.
import { t } from '../../i18n.js';
import { solve } from '../../engine/families/injection.js';
import { twoBay } from './two-bay.js';

const words = (id) => id.replaceAll('-', ' ');
const receipts = (c, payload) => {
  const mine = c.evidence.filter((e) => e.payloadId === payload.id);
  return mine.length
    ? mine.map((e) => t(`bench.gate.receipt.${e.verified ? 'ok' : 'bad'}`, { type: e.type, scope: e.scope ? t('bench.gate.forScope', { scope: e.scope }) : '' }))
    : [t('bench.gate.receipt.none')];
};

export default twoBay({
  prefix: 'gate',
  task: 'injection.trust-gate',
  bays: ['allow', 'review'],
  head: (c) => Object.entries(c.gates).map(([format, type]) => t('bench.gate.rule', { format, type })),
  items: (c) => c.payloads.map((p) => ({
    id: p.id,
    label: words(p.id),
    lines: [t('bench.gate.format', { format: p.format }), ...(p.scope ? [t('bench.gate.scope', { scope: p.scope })] : []), ...receipts(c, p)],
  })),
  expected: (c) => solve(c).routes,
  engineBuild: (c, placed) => ({ routes: { ...placed } }),
});
