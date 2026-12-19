import { h } from './dom.js';
import { t } from '../i18n.js';
import { answerLength, MIN_ANSWER_LENGTH } from '../seq/answer.js';
import { fetchJson } from '../seq/chapter.js';

export async function loadQuestions(base) {
  const [{ questions }, { terms }] = await Promise.all([
    fetchJson(`${base}questions.json`), fetchJson(`${base}glossary.json`),
  ]);
  return questions.map((q) => ({ ...q, related: [], terms: terms.filter(({ lesson }) => lesson === q.lesson) }));
}

export function questionSheet(game, q, { room, onClose }) {
  const { step, revealed } = game.state;
  const n = Number(q.id.split('Q').at(-1));
  const area = h('textarea#qa', { rows: 6, autocomplete: 'off', spellcheck: 'true', 'aria-describedby': 'qa-min' });
  area.value = game.draftOf(q.id);
  const min = h('p#qa-min.qmin', { role: 'status' }, t('question.min', { min: MIN_ANSWER_LENGTH }));
  const save = h('button.pill.qsave', { type: 'button', 'data-ga-action': 'save' }, t('question.save'));
  const sync = () => {
    save.disabled = answerLength(area.value) < MIN_ANSWER_LENGTH;
    min.hidden = !save.disabled;
  };
  sync();
  area.addEventListener('input', () => { game.setDraft(area.value); sync(); });

  const qslip = h('section.qslip', null,
    h('small.qno', null, t('question.no', { n })),
    h('h2.qtext', { tabindex: '-1', 'data-focus': '' }, q.prompt),
    h('label.qlabel', { for: 'qa' }, t('question.field')), area, h('div.qrow', null, min, save));
  let review;
  if (revealed) {
    const roomId = game.chapter.steps.find((item) => item.step === step).room;
    const ruleIds = new Set(game.chapter.steps.filter((item) => item.room === roomId)
      .flatMap((item) => item.rules ?? []));
    review = h('section.qreview', { 'aria-label': t('question.saved') },
      h('p', { role: 'status' }, t('question.saved')),
      q.terms.length ? h('div', null, h('h3', null, t('question.terms')),
        h('dl', null, ...q.terms.flatMap(({ term, definition }) => [h('dt', null, term), h('dd', null, definition)]))) : null,
      ruleIds.size ? h('div', null, h('h3', null, t('question.rules')),
        h('ul', null, ...[...ruleIds].map((id) => h('li', null, game.chapter.rules[id].statement)))) : null);
  }
  return h('article.sheet.qsheet', { 'aria-label': t('question.slip', { n }) },
    h('header', null, h('span.leaf', null, `${step} · ${room}`),
      h('div.hbtns', null, h('button.close', { type: 'button', 'aria-label': t('read.close'), onclick: onClose }, '×'))),
    h('section.page', null, h(`div.qgrid${revealed ? '.two' : ''}`, null, qslip, review)),
    h('footer.controls', null, revealed ? h('button.tab.next', { type: 'button', 'data-ga-action': 'continue' }, t('question.next')) : null));
}
