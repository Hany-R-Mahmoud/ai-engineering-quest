// Messages, mode "packet": two benches on one rule table.
//  - packets: each packet goes out (ready) or is held back (a defect against the table: a field, an attachment, an order or a destination);
//    a token budget over the whole bundle is its own item. build = {placed}; sends {hold, send}.
//  - state: each update to a shared state either adds to its field or replaces it. build = {placed}; sends {merge}.
import { t } from '../../i18n.js';
import { solve, heldOf, stateItems, check, placedState } from '../../engine/families/messages.js';
import { twoBay } from './two-bay.js';
import { words } from './mode-plugin.js';

const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
const ids = (placed, bay) => Object.keys(placed).filter((id) => placed[id] === bay);

const packetItems = (c) => [
  ...c.packets.map(({ id, fields, attachments, sequence, destination, tokens, ...facts }) => ({
    id,
    label: words(id),
    lines: [
      ...Object.entries(fields ?? {}).map(([k, v]) => t('bench.pk.field', { field: k, value: show(v) })),
      ...Object.entries(facts).map(([k, v]) => t('bench.pk.field', { field: words(k), value: show(v) })),
      ...(attachments ? [t('bench.pk.attached', { list: attachments.join(', ') || t('bench.pk.nothing') })] : []),
      ...(sequence ? [t('bench.pk.sequence', { list: sequence.join(', ') || t('bench.pk.nothing') })] : []),
      ...(destination !== undefined ? [t('bench.pk.destination', { name: words(destination) })] : []),
      ...(tokens !== undefined ? [t('bench.pk.tokens', { n: tokens })] : []),
    ],
  })),
  ...(c.budget === undefined ? [] : [{ id: 'budget', label: t('bench.pk.bundle'), lines: [t('bench.pk.total', { n: c.packets.reduce((n, p) => n + (p.tokens ?? 0), 0), cap: c.budget })] }]),
];

const rules = (c) => [
  ...(c.requiredFields?.length ? [t('bench.pk.needFields', { list: c.requiredFields.join(', ') })] : []),
  ...(c.forbiddenFields?.length ? [t('bench.pk.noFields', { list: c.forbiddenFields.join(', ') })] : []),
  ...(c.requiredAttachments?.length ? [t('bench.pk.needAttached', { list: c.requiredAttachments.join(', ') })] : []),
  ...(c.requiredOrder?.length ? [t('bench.pk.needOrder', { list: c.requiredOrder.join(', ') })] : []),
  ...(c.allowedDestinations ? [t('bench.pk.needDestination', { list: c.allowedDestinations.map(words).join(', ') })] : []),
  ...(c.conditional ?? []).map((cond) => t('bench.pk.when', {
    when: Object.entries(cond.when).map(([k, v]) => `${words(k)} ${v}`).join(', '),
    needs: [...(cond.requiredFields ?? []), ...(cond.requiredAttachments ?? []), ...(cond.requiredOrder ? [t('bench.pk.order', { list: cond.requiredOrder.join(', ') })] : [])].join('; '),
  })),
];

const packets = twoBay({
  prefix: 'pk',
  task: 'messages.packet',
  bays: ['send', 'hold'],
  head: (c) => [t('bench.pk.brief'), ...rules(c)],
  items: packetItems,
  expected: (c) => {
    const held = heldOf(solve(c));
    return Object.fromEntries(packetItems(c).map(({ id }) => [id, held.includes(id) ? 'hold' : 'send']));
  },
  engineBuild: (c, placed) => ({ hold: ids(placed, 'hold'), send: ids(placed, 'send') }),
});

const slot = (c, i) => `${i}:`;
const stateOf = (c, placed) => placedState(c, { merge: placed });
const state = twoBay({
  prefix: 'st',
  task: 'messages.state',
  bays: ['add', 'overwrite'],
  head: (c) => [
    t('bench.st.start', { state: Object.entries(c.initialState ?? {}).map(([k, v]) => `${words(k)} = ${show(v)}`).join('; ') }),
    ...Object.entries(c.reducers ?? {}).map(([key, how]) => t('bench.st.reducer', { field: words(key), how })),
  ],
  items: (c) => stateItems(c).map(({ id, key, value, at }) => ({ id, label: t('bench.st.update', { n: at + 1, field: words(key) }), lines: [t('bench.st.carries', { value: show(value) })] })),
  expected: () => ({}),
  engineBuild: (c, placed) => ({ merge: { ...placed } }),
  lines: (c, placed, text) => {
    const got = stateOf(c, placed);
    const key = solve(c).state;
    return Object.keys(key).map((field) => (got && JSON.stringify(got[field]) === JSON.stringify(key[field])
      ? text('field.right', { field: words(field), value: show(key[field]) })
      : text(got ? 'field.wrong' : 'field.unset', { field: words(field), set: got ? show(got[field]) : '', key: show(key[field]) })));
  },
  ok: (c, placed) => check(c, { merge: placed }).ok,
});

export default { packets, state };
