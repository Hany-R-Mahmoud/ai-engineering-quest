import { t } from '../i18n.js';
import { h } from './dom.js';
import { framedArt } from './room-open.js';

export function mountHall(root, { catalog, statuses, issue, onEnter, onTransfer, onCredits, onRecover, focusChapter }) {
  const heading = h('h1#book-hall-title', { tabindex: -1 }, t('hall.title'));
  const home = h('a.hall-home', { href: './' }, t('hall.home'));
  const jump = h('nav.volume-nav', { 'aria-label': t('hall.volumes') },
    catalog.areas.map((area) => h('button', { type: 'button', onclick: () => {
      const target = volumes.querySelector('#volume-' + area.id);
      target?.focus({ preventScroll: true });
      target?.parentElement.scrollIntoView({ block: 'start' });
    } }, area.title)));
  const volumes = h('div.book-hall-volumes');
  const empty = h('p', null, t('hall.empty'));
  const banner = h('div.book-hall-banner');
  const orderMessage = h('p#book-hall-order-message');
  const orderNotice = h('dialog.book-hall-order', { 'aria-labelledby': orderMessage.id }, orderMessage,
    h('div.book-hall-order-actions', null,
      h('button.pill', { type: 'button', 'data-hall-action': 'go' }, t('hall.goAnyway')),
      h('button.pill', { type: 'button', 'data-hall-action': 'back', autofocus: true }, t('hall.orderBack'))));
  const footer = h('footer.book-hall-footer', null,
    h('button.pill', { type: 'button', 'data-hall-action': 'transfer' }, t('hall.transfer')),
    h('button.pill', { type: 'button', 'data-hall-action': 'credits' }, t('hall.credits')));
  const areaOpening = h('dialog.lightbox', { 'aria-labelledby': 'volume-opening-title' });
  const hall = h('main.book-hall', { 'aria-labelledby': heading.id }, home, heading, catalog.chapters.length ? jump : null, banner, catalog.chapters.length ? volumes : empty, footer, orderNotice, areaOpening);
  const tiles = new Map();
  const seenAreas = new Set();
  let pendingChapter;

  function update(nextStatuses, nextIssue) {
    statuses = nextStatuses;
    const active = hall.ownerDocument.activeElement;
    const chapter = active?.getAttribute('data-hall-chapter');
    function row(entry) {
      const status = nextStatuses[entry.id];
      const [phase, ...subject] = entry.title.split(': ');
      const title = h('strong.book-hall-name', null, subject.length
        ? [h('span.phase-number', null, phase), subject.join(': ')]
        : entry.title);
      const art = framedArt('book-hall-art', entry.openingArt);
      const done = entry.built && status?.done;
      const retry = entry.built && status?.unavailable && !done;
      const actionable = entry.built && (done || retry || status?.open);
      let label = null;
      if (done) {
        label = h('span.book-hall-label', null, h('i.book-hall-check', { 'aria-hidden': 'true' }),
          t('hall.done', { done: status.completedSteps, total: status.requiredSteps }));
      } else if (retry) {
        label = h('span.book-hall-label', null, t('hall.retry'));
      } else if (actionable && status.completedSteps > 0) {
        label = h('span.book-hall-label', null, t('hall.inProgress', { done: status.completedSteps, total: status.requiredSteps }));
      } else if (!actionable) {
        label = h('span.book-hall-label', null, h('i.book-hall-lock', { 'aria-hidden': 'true' }),
          t('hall.comingLater'));
      }
      const tile = actionable
        ? h('button.book-hall-tile', { type: 'button', 'data-hall-chapter': entry.id }, art, title, label)
        : h('div.book-hall-tile', null, art, title, label);
      if (actionable) tiles.set(entry.id, tile);
      return h('li', null, tile);
    }
    volumes.replaceChildren(...catalog.areas.map((area) => h('section.book-hall-volume', { 'aria-labelledby': `volume-${area.id}` },
      framedArt('book-hall-art', area.art),
      h('h2', { tabindex: -1, id: `volume-${area.id}` }, area.title), h('p', null, area.subtitle),
      h('ol.book-hall-list', { role: 'list' }, catalog.chapters.filter((entry) => entry.area === area.id).map(row)))));
    banner.hidden = !nextIssue;
    banner.replaceChildren();
    if (nextIssue) banner.append(h('p', { role: 'status' }, t(`save.recover.${nextIssue}`)));
    if (nextIssue === 'corrupt') {
      banner.append(h('button.pill', { type: 'button', 'data-hall-action': 'recover' }, t('save.recover.start')));
    }
    if (chapter && !active.isConnected) (tiles.get(chapter) ?? heading).focus();
    if (active?.getAttribute('data-hall-action') === 'recover' && !active.isConnected) {
      (banner.querySelector('button') ?? heading).focus();
    }
  }

  function enter(chapter) {
    const areaId = catalog.chapters.find((entry) => entry.id === chapter).area;
    const area = catalog.areas.find(({ id }) => id === areaId);
    if (seenAreas.has(areaId)) return onEnter(chapter);
    const go = h('button.pill.fwd', { type: 'button', 'data-primary': '', autofocus: true, onclick: () => {
      seenAreas.add(areaId);
      areaOpening.close();
      onEnter(chapter);
    } }, t('roomOpen.continue'));
    areaOpening.replaceChildren(h('article.sheet.compact.opening', null,
      framedArt('openart', area.art),
      h('div.opentext', null, h('h2#volume-opening-title', null, area.title),
        h('p', null, area.subtitle), h('ol.volume-opening-phases', null, catalog.chapters.filter((entry) => entry.area === areaId).map((entry) => h('li', null, entry.title))),
        h('div.book-hall-order-actions', null, go, h('button.pill', { type: 'button', onclick: () => areaOpening.close() }, t('index.back'))))));
    areaOpening.showModal();
  }

  function click(event) {
    const button = event.target.closest('button');
    if (!button || !hall.contains(button)) return;
    const chapter = button.getAttribute('data-hall-chapter');
    const action = button.getAttribute('data-hall-action');
    if (chapter) {
      const status = statuses[chapter];
      if (status?.outOfOrder) {
        pendingChapter = chapter;
        orderMessage.textContent = t('hall.orderNotice', { n: status.earlierChapter });
        orderNotice.showModal();
      } else {
        enter(chapter);
      }
    }
    if (action === 'back' || action === 'go') {
      const selected = pendingChapter;
      pendingChapter = undefined;
      orderNotice.close();
      (tiles.get(selected) ?? heading).focus();
      // An explicit out-of-order confirmation goes straight to the selected chapter.
      if (action === 'go' && selected) onEnter(selected);
    }
    if (action === 'transfer') onTransfer();
    if (action === 'credits') onCredits();
    if (action === 'recover' && window.confirm(t('save.recover.confirm'))) onRecover();
  }

  function render(nextStatuses, nextIssue) {
    tiles.clear();
    update(nextStatuses, nextIssue);
  }

  render(statuses, issue);
  root.append(hall);
  hall.addEventListener('click', click);
  (tiles.get(focusChapter) ?? heading).focus();
  return {
    update: render,
    destroy() {
      hall.removeEventListener('click', click);
      hall.remove();
    },
  };
}
