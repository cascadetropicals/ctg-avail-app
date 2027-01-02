// What's new: green number on the account button and a short list in the account menu.
// AT EVERY DEPLOY: add one short line on top for each change people notice.
//   n = highest n + 1, never reuse or change an old n. d = date of the deploy (Pacific). Keep at most 12 lines.
//   3 to 9 plain words, no version numbers. This file is public: no customer or staff names, no amounts.
//   Nothing people notice (small fix, colour, speed, server work)? Then add no line.

import { esc, store } from './format.js';

export const WHATS_NEW = [
  { n: 5, d: '2026-12-31', t: 'Tap anything on the screen to give feedback' },
  { n: 4, d: '2026-11-26', t: 'The menu explains what each screen shows' },
  { n: 3, d: '2026-11-25', t: 'Red and amber counts show what needs attention' },
  { n: 2, d: '2026-11-02', t: 'Sync button gets the latest numbers right away' },
  { n: 1, d: '2026-11-02', t: 'Find an item by scanning its barcode' }
];

const KEY = 'cg-avail.whatsNew';   // one key per app: all our apps share cascadetropicals.github.io
const FIRST_START = 3;             // on a new device only the newest lines count as new
const top = Math.max(0, ...WHATS_NEW.map((u) => u.n));

let seenNow = null;                // remembered here too, for browsers that block storage
const seen = () => (seenNow !== null ? seenNow : Number(store.get(KEY, top - FIRST_START)) || 0);
const count = () => WHATS_NEW.filter((u) => u.n > seen()).length;

function badge(el, n, cls) {
  let b = el.querySelector('.wn-badge');
  if (!n) { if (b) b.remove(); return; }
  if (!b) { b = document.createElement('span'); b.className = 'wn-badge' + cls; el.append(b); }
  b.textContent = n;
}

/** Call after every change of the account button. */
export function drawBadges() {
  const n = count();
  const btn = document.querySelector('#userBtn');
  const item = document.querySelector('#menu [data-act="whatsnew"]');
  const words = n ? `, ${n} ${n === 1 ? 'update' : 'updates'}` : '';
  badge(btn, n, ' on-avatar');
  badge(item, n, '');
  btn.setAttribute('aria-label', 'Account menu' + words);
  item.setAttribute('aria-label', "What's new" + words);
}

/** Opens the list. Opening it clears the green number on this device. */
export function open() {
  const d = document.querySelector('#newDlg');
  if (!d || !d.showModal || d.open) return;
  const before = seen();
  d.querySelector('.wn-list').innerHTML = WHATS_NEW.map((u) => `
    <li class="${u.n > before ? 'is-new' : ''}">
      <span>${u.n > before ? '<b class="sr-only">New: </b>' : ''}${esc(u.t)}</span>
      <time datetime="${u.d}">${new Date(u.d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</time>
    </li>`).join('');
  seenNow = top;
  store.set(KEY, top);
  drawBadges();
  d.showModal();
}

/** A tap outside the list closes it. Escape and the button work by themselves. */
export function init() {
  const d = document.querySelector('#newDlg');
  d.addEventListener('click', (e) => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
  });
  drawBadges();
}
