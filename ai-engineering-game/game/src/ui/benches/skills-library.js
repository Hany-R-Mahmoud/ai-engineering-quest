// skills, mode library: a bundle to check against its manifest and files, skills to sort by who may start them, or a shelf that fills with the attempts that worked
// and answers queries. build = {place: {chipId: bayId}}; chips are `m~field` and `f~file` (bundle), the skill id (invocation), `a~attempt` and `q~query` (shelf).
import { t } from '../../i18n.js';
import { libraryShape } from '../../engine/families/skills.js';
import { bins } from './bins.js';
import { readable } from './parameter-tuning.js';

const NONE = 'none';

function sections(c, { place }) {
  const kind = libraryShape(c);
  if (kind === 'bundle') {
    const parts = [
      { key: 'manifest', title: t('bench.lib.manifestTitle'), prefix: 'm', list: c.requiredManifest, bays: ['onCard', 'missing'] },
      { key: 'files', title: t('bench.lib.filesTitle'), prefix: 'f', list: c.skill.references, bays: ['shipped', 'missing'] },
    ];
    return parts.filter((p) => p.list.length).map((p) => ({
      key: p.key,
      title: p.title,
      chips: p.list.map((x) => ({ id: `${p.prefix}~${x}`, label: p.prefix === 'm' ? readable(x) : x, lines: [] })),
      bays: p.bays.map((id) => ({ id, label: t(`bench.lib.bay.${id}`) })),
      where: (id) => (place[id] ? [place[id]] : []),
    }));
  }
  if (kind === 'invocation') {
    return [{
      key: 'skills',
      chips: c.skills.map((s) => ({ id: s.id, label: readable(s.id), lines: [t('bench.lib.mistake', { n: s.mistakeCost }), t('bench.lib.saves', { n: s.convenience })] })),
      bays: ['human', 'model'].map((id) => ({ id, label: t(`bench.lib.bay.${id}`), hint: t(`bench.lib.bayHint.${id}`) })),
      where: (id) => (place[id] ? [place[id]] : []),
    }];
  }
  const onShelf = c.attempts.filter((a) => place[`a~${a.id}`] === 'shelf');
  return [{
    key: 'attempts',
    title: t('bench.lib.attemptsTitle'),
    chips: c.attempts.map((a) => ({ id: `a~${a.id}`, label: readable(a.id), lines: [a.description, t(`bench.lib.result.${a.result}`)] })),
    bays: ['shelf', 'off'].map((id) => ({ id, label: t(`bench.lib.bay.${id}`), hint: t(`bench.lib.bayHint.${id}`) })),
    where: (id) => (place[id] ? [place[id]] : []),
  }, {
    key: 'queries',
    title: t('bench.lib.queriesTitle'),
    note: t('bench.lib.queriesNote'),
    chips: c.queries.map((q) => ({ id: `q~${q.id}`, label: `“${q.text}”`, lines: [] })),
    bays: [...onShelf.map((a) => ({ id: a.id, label: readable(a.id), hint: a.description })), { id: NONE, label: t('bench.lib.bay.none') }],
    where: (id) => (place[id] === NONE || onShelf.some((a) => a.id === place[id]) ? [place[id]] : []),
  }];
}

function engineBuild(c, { place }) {
  const kind = libraryShape(c);
  if (kind === 'bundle') {
    return {
      missingManifest: c.requiredManifest.filter((f) => place[`m~${f}`] === 'missing'),
      missingFiles: c.skill.references.filter((f) => place[`f~${f}`] === 'missing'),
    };
  }
  if (kind === 'invocation') return { invocation: Object.fromEntries(c.skills.filter(({ id }) => place[id]).map(({ id }) => [id, place[id]])) };
  return {
    shelf: c.attempts.filter((a) => place[`a~${a.id}`] === 'shelf').map((a) => a.id),
    routes: Object.fromEntries(c.queries.filter((q) => place[`q~${q.id}`]).map((q) => [q.id, place[`q~${q.id}`] === NONE ? null : place[`q~${q.id}`]])),
  };
}

function effects({ case: c }, consequence, left, ruling) {
  const kind = libraryShape(c);
  const key = ruling.key;
  const lines = [];
  if (kind === 'bundle') {
    for (const f of c.requiredManifest.filter((x) => left.includes(x))) lines.push(t(key.missingManifest.includes(f) ? 'bench.lib.fix.cardMissing' : 'bench.lib.fix.cardHas', { name: readable(f) }));
    for (const f of c.skill.references.filter((x) => left.includes(x))) lines.push(t(key.missingFiles.includes(f) ? 'bench.lib.fix.fileMissing' : 'bench.lib.fix.fileHas', { name: f }));
  } else if (kind === 'invocation') {
    for (const s of c.skills.filter(({ id }) => left.includes(id))) lines.push(t(`bench.lib.fix.${key.invocation[s.id]}`, { name: readable(s.id), cost: s.mistakeCost, gain: s.convenience }));
  } else {
    for (const a of c.attempts.filter(({ id }) => left.includes(id))) lines.push(t(`bench.lib.fix.${a.result}`, { name: readable(a.id) }));
    for (const q of c.queries.filter(({ id }) => left.includes(id))) {
      lines.push(key.routes[q.id] ? t('bench.lib.fix.route', { query: q.text, name: readable(key.routes[q.id]) }) : t('bench.lib.fix.noRoute', { query: q.text }));
    }
  }
  return [...lines, ...(left.length && ruling.items[0].misconception ? [t('bench.mistake', { mistake: ruling.items[0].misconception })] : [])];
}

export default bins({
  ask: (c) => t(`bench.task.skills.library.${libraryShape(c)}`),
  init: () => ({ place: {} }),
  head: (c) => (libraryShape(c) === 'bundle'
    ? [t('bench.lib.card', { fields: c.skill.manifest.map(readable).join(', ') || t('bench.lib.noFields') }),
      t('bench.lib.folder', { files: c.files.join(', ') || t('bench.lib.noFiles') })]
    : [t(`bench.lib.rule.${libraryShape(c)}`)]),
  sections,
  place({ build }, id, bay) {
    const same = build.place[id] === bay;
    build.place[id] = bay;
    return same ? 'same' : true;
  },
  ready: (c, build) => sections(c, build).every((s) => s.chips.every((x) => build.place[x.id])),
  engineBuild,
  effects,
});
