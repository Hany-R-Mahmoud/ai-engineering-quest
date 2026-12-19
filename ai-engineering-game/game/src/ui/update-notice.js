// Offline cache registration and the Update notice. A new worker only waits; nothing changes until the player taps Update.
// The notice sits on <body> (outside #app, which re-renders). It never reads or writes the save.
import { h } from './dom.js';
import { t } from '../i18n.js';

// Shows the notice once (a small mint button over the top bar's free space; icon only on a phone); `onTap` runs when the player taps it.
export function showUpdate(onTap) {
  if (document.querySelector('.upd')) return;
  document.body.append(h('div.upd', { role: 'status' }, h('button.updbtn', { type: 'button', onclick: (e) => { e.currentTarget.disabled = true; onTap(); } }, h('span', { 'aria-hidden': 'true' }, '↻'), h('span.updtx', null, t('update.ready')))));
}

function offer(waiting) {
  showUpdate(() => {
    let done = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { // the new worker took over: reload once
      if (done) return;
      done = true;
      location.reload();
    });
    waiting.postMessage({ type: 'skip' });
  });
}

export function offlineAvailable() {
  const q = new URLSearchParams(location.search);
  return 'serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !q.has('hook') && !q.has('step');
}

export function savePhaseOffline(phase) {
  if (offlineAvailable()) navigator.serviceWorker.ready.then(({ active }) => {
    active?.postMessage({ type: 'save-phase', phase });
  }).catch(() => {});
}

export async function saveAllOffline() {
  const worker = navigator.serviceWorker.controller;
  if (!worker) return false;
  const { port1, port2 } = new MessageChannel();
  return new Promise((resolve) => {
    const finish = (ok) => { clearTimeout(timer); port1.close(); resolve(ok); };
    const timer = setTimeout(() => finish(false), 120_000);
    port1.onmessage = ({ data }) => finish(data === true);
    worker.postMessage({ type: 'save-all' }, [port2]);
  });
}

// Scratch runs skip registration so their cache never outlives them.
export function registerOffline() {
  if (!offlineAvailable()) return;
  const start = () => navigator.serviceWorker.register('sw.js').then((reg) => {
    const check = () => { if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting); }; // no controller = first install: nothing to update
    check();
    reg.addEventListener('updatefound', () => {
      const next = reg.installing;
      next?.addEventListener('statechange', () => { if (next.state === 'installed') check(); });
    });
  }).catch(() => {}); // the game plays online without the worker
  // The shell download waits for an idle moment so it never competes with boot.
  const idle = () => (window.requestIdleCallback ? requestIdleCallback(start) : setTimeout(start, 2000));
  if (document.readyState === 'complete') idle();
  else window.addEventListener('load', idle, { once: true });
}
