// The chapter-complete scene (Spec 8a): shown when all required steps are done, in place of the old "more chapters" card.
// Owner art, the points and lab badges earned, the closing line, and the two ways on: the index and Credits.
import { h } from './dom.js';
import { t } from '../i18n.js';
import { badges } from '../seq/sequence.js';
import { pointsOf, maxPoints } from './index-view.js';
import { framedArt } from './room-open.js';

export function chapterEnd(game, { chapterId, lastChapter = false, onIndex, onCredits, onHall }) {
  const { steps } = game.chapter;
  const save = game.readSave();
  const got = badges(steps, save).map((id) => steps.find((x) => x.step === id));
  const el = h('main.screen.end', { 'data-ga-world': '', 'data-ga-art-stage': '' },
    onHall ? h('header.bar.chapter-navigation', null, h('button.pill.hallbtn', { type: 'button', onclick: onHall }, t('hall.back'))) : null,
    h('article.endcard', { 'aria-labelledby': 'endtitle' },
      framedArt('endart', 'art/end.webp'),
      h('div.endtext', null,
        h('h1#endtitle', null, t('chapter.title', { n: Number(chapterId?.slice(1)) })),
        h('p.endlead', null, t('chapter.lead', { n: steps.filter((x) => x.required).length })),
        h('p.endpts', null, t('points.of', { n: pointsOf(game, save), total: maxPoints(steps) })),
        h('div.endbadges', null,
          h('small', null, t('chapter.badges')),
          got.length
            ? h('ul', null, ...got.map((x) => h('li', null, h('i.seal'), t('lab.label', { id: x.lab }))))
            : h('p', null, t('chapter.noBadges'))),
        lastChapter ? null : h('p.endmore', null, t('chapter.more')),
        h('div.endrow', null,
          h('button.pill.fwd.endindex', { type: 'button', onclick: onIndex }, t('index.open')),
          h('button.pill', { type: 'button', 'data-credits': '', onclick: onCredits }, t('credits.title'))))));
  return { el, focus: () => el.querySelector('.endindex').focus({ preventScroll: true }) };
}
