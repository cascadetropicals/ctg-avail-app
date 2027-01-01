// Feedback button: tap the thing, the app takes the screenshot. Same way as in the CRM, CT App and Count Cycle.
// 1. A dark bar asks "Tap what your feedback is about". 2. The tap makes a screenshot with that thing outlined.
// 3. The person picks Problem, Idea or Confusing, writes a line and sends.
// The monthly question card is separate (feedback.js). Server side: feedback_() in CGAvailApi.gs.

import * as api from './api.js';
import { S, VIEWS } from './store.js';
import { APP_ID, APP_VERSION, LANGUAGE, MAX_TEXT, MAX_PHOTOS, PHOTO_EDGE, PHOTO_QUALITY, compress, camIcon, el, closeCard } from './feedback.js';

const MIN_TEXT = 3;
const SHOT_LIMIT_MS = 10000;      // after this the form opens without a screenshot
const MAX_SHOT_CHARS = 900000;    // the server refuses pictures above 1,100,000 characters
const MARK = '#d9730d';           // outline colour, same in every app
const KINDS = ['Problem', 'Idea', 'Confusing'];
const ASK = {
  '': 'What happened, or what would you like?',
  Problem: 'What went wrong?',
  Idea: 'What would make this better?',
  Confusing: 'What was unclear?'
};

const $ = (s, r = document) => r.querySelector(s);
let stopPicking = null;           // set while someone is picking
let entry = null;                 // { kind, text } kept when the person picks something else
let photos = [];                  // [{ b64, url }]
let form = null;                  // the open <dialog>

// ----- What was tapped -------------------------------------------------------

const cut = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

function nameOf(e) {
  const label = $('.field-label, .tile-label, dt', e);
  if (label) return cut(label.textContent, 60);
  if (e.matches('li.row')) return cut($('.row-name', e).textContent, 60);
  const words = [];
  const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) words.push(w.currentNode.data);
  return cut(e.getAttribute('aria-label') || e.placeholder || words.join(' '), 60);
}

// The nearest thing a person would name: a chip in a row, a field, a button, a heading, or else the whole row.
function targetOf(node) {
  if (!node || !node.closest) return null;
  const hit = node.closest('.chip, .stat, .tag, .row-x, .row-note')
    || node.closest('.stepper, .field, .tile, .tchip, .kv')
    || node.closest('li.row')
    || node.closest('button, a, input, textarea, summary, h1, h2, h3, .viewnote, .sec, .d-sub, .progress, .empty, .brand, .banner, .fb, .grp');
  return hit && nameOf(hit) ? hit : null;
}

// Screen > row or section > "thing", in the words on the screen.
function whereOf(e) {
  const item = S.sel !== null && S.byRow ? S.byRow.get(S.sel) : null;
  const itemName = item ? cut(item.v.name, 60) : '';
  const view = (VIEWS.find((v) => v.id === S.view) || VIEWS[0]).label;
  const onItemPage = e ? !!e.closest('#detail') : ($('#shell').dataset.pane === 'detail' && !!item);
  const out = [];
  if (e && e.closest('.topbar')) out.push('Top bar');
  else if (onItemPage && itemName) out.push('Item page', itemName);
  else out.push(view);
  if (!e) { out.push('Whole screen'); return out.join(' > '); }
  const row = e.closest('li.row');
  if (row && row !== e) out.push(nameOf(row));
  const group = e.closest('.grp');
  const head = group && group !== e ? $('h3, summary', group) : null;
  if (head && head !== e) out.push(cut(head.textContent, 40));
  out.push(`"${nameOf(e)}"`);
  return out.join(' > ');
}

// ----- Picking ---------------------------------------------------------------

// The button in the top bar, or the one on the item page (phone).
function focusButton() {
  const b = [...document.querySelectorAll('.fb-btn')].find((x) => x.offsetParent && x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden');
  if (b) b.focus({ preventScroll: true });
}

export function isBusy() { return !!stopPicking || !!form; }

/** The Feedback button. */
export function start() {
  if (isBusy()) return;
  entry = null;
  photos = [];
  closeCard();
  pick();
}

// back: where the form was about, when the person came from the form. Cancel then returns to it.
function pick(back) {
  const off = new AbortController();
  const frame = el('div', { class: 'pickbox', 'data-fbui': '', hidden: '' });
  const text = el('b', { role: 'status', text: 'Tap what your feedback is about' });
  const whole = el('button', { type: 'button', class: 'all', text: 'Whole screen' });
  const cancel = el('button', { type: 'button', text: 'Cancel' });
  const bar = el('div', { class: 'pickbar', 'data-fbui': '', role: 'region', 'aria-label': 'Feedback' }, [text, whole, cancel]);

  const own = (e) => !!(e.target.closest && e.target.closest('[data-fbui]'));
  const on = (name, fn) => document.addEventListener(name, fn, { capture: true, signal: off.signal, passive: false });
  const show = (t) => {
    frame.hidden = !t;
    if (!t) return;
    const r = t.getBoundingClientRect();
    Object.assign(frame.style, { left: r.left - 3 + 'px', top: r.top - 3 + 'px', width: r.width + 6 + 'px', height: r.height + 6 + 'px' });
  };
  const stop = () => {
    off.abort();
    bar.remove();
    frame.remove();
    document.documentElement.classList.remove('picking');
    if (stopPicking === stop) stopPicking = null;
  };
  const quit = () => {
    stop();
    if (back) { openForm(back, null); return; }
    entry = null;
    photos = [];
    focusButton();
  };
  let chosen = false;
  const choose = async (t) => {
    if (chosen) return;
    chosen = true;
    show(t);
    text.textContent = 'Taking a screenshot…';
    whole.remove();
    cancel.remove();
    const where = whereOf(t);
    const shot = await screenshot(t);
    if (stopPicking !== stop) return;
    stop();
    // A new pick replaces the old automatic screenshot; photos the person added stay.
    photos = photos.filter((p) => !p.auto);
    if (shot) photos.unshift(shot);
    photos = photos.slice(0, MAX_PHOTOS);
    openForm(where, !!shot);
  };

  whole.addEventListener('click', () => choose(null));
  cancel.addEventListener('click', quit);

  // Nothing behind the tap may react: every press is caught before the app sees it. Scrolling still works.
  on('click', (e) => {
    if (own(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const t = targetOf(e.target);
    if (t) choose(t);
  });
  for (const n of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'touchstart', 'touchend']) {
    on(n, (e) => { if (own(e)) return; e.stopImmediatePropagation(); if (n === 'mousedown') e.preventDefault(); });
  }
  on('mouseover', (e) => { if (!chosen) show(own(e) ? null : targetOf(e.target)); });
  on('scroll', () => { if (!chosen) show(null); });
  on('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (!chosen) quit(); return; }
    // Only the bar's own buttons and moving around work from the keyboard while picking.
    if (!own(e) && e.key !== 'Tab' && e.key !== 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); }
  });

  stopPicking = stop;
  document.documentElement.classList.add('picking');
  document.body.append(frame, bar);
  whole.focus({ preventScroll: true });
}

// ----- Screenshot ------------------------------------------------------------

let library = null;
function loadLibrary() {
  if (!library) {
    library = new Promise((ok, no) => {
      const s = el('script', { src: 'html2canvas.min.js?v=1.4.1' });
      s.onload = ok;
      s.onerror = () => { library = null; s.remove(); no(new Error('load')); };
      document.head.append(s);
    });
  }
  return library;
}

// html2canvas 1.4.1 stops at color(srgb ...), which is what color-mix() in app.css turns into.
const COLOR_PROPS = ['color', 'background-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'outline-color', 'text-decoration-color', 'caret-color', '-webkit-text-stroke-color', 'fill', 'stroke'];
function plainColors(value) {
  return value.replace(/color\(srgb ([^)]+)\)/g, (all, body) => {
    const [rgb, a = '1'] = body.split('/');
    const [r, g, b] = rgb.trim().split(/\s+/).map((x) => Math.round(Math.min(1, Math.max(0, Number(x) || 0)) * 255));
    return `rgba(${r}, ${g}, ${b}, ${a.trim()})`;
  });
}

// Changes only the copy that html2canvas draws, never the page itself.
function prepareCopy(doc) {
  const win = doc.defaultView;
  let marked = $('[data-fbpick]', doc);
  doc.querySelectorAll('details:not([open]) > :not(summary)').forEach((x) => x.remove());
  // Nothing may be caught halfway through an animation. No shadows: the library can draw them as grey blocks in the wrong place.
  const still = doc.createElement('style');
  still.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;content-visibility:visible!important;box-shadow:none!important;text-shadow:none!important}';
  doc.head.append(still);
  // Icons point to a shared drawing in the page, which the library cannot follow: put the drawing inside each icon.
  doc.querySelectorAll('svg use').forEach((use) => {
    // Taken from the page: in the copy the library has already frozen every shape in black.
    const symbol = document.getElementById((use.getAttribute('href') || '').slice(1));
    const svg = use.closest('svg');
    if (!symbol || !svg) return;
    const cs = win.getComputedStyle(svg);
    if (symbol.getAttribute('viewBox')) svg.setAttribute('viewBox', symbol.getAttribute('viewBox'));
    for (const p of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin']) svg.setAttribute(p, plainColors(cs.getPropertyValue(p)));
    svg.style.color = plainColors(cs.color);
    use.replaceWith(...[...symbol.childNodes].map((n) => doc.importNode(n, true)));
    // An icon placed with left/top would be shifted twice: a plain box takes over the place.
    if (cs.position === 'absolute') {
      const box = doc.createElement('span');
      for (const p of ['position', 'left', 'top', 'width', 'height']) box.style.setProperty(p, cs.getPropertyValue(p));
      for (const p of ['position', 'left', 'top', 'right', 'bottom']) svg.style.setProperty(p, p === 'position' ? 'static' : 'auto', 'important');
      svg.replaceWith(box);
      box.append(svg);
    }
  });
  doc.querySelectorAll('body, body *').forEach((x) => {
    if (!x.style) return;
    const cs = win.getComputedStyle(x);
    for (const p of COLOR_PROPS) {
      const v = cs.getPropertyValue(p);
      if (v && v.includes('color(')) x.style.setProperty(p, plainColors(v), 'important');
    }
  });
  // The library draws the text of a one-line field too high: show it as a centred box instead.
  doc.querySelectorAll('input').forEach((x) => {
    const words = x.value || x.placeholder;
    if (!words || /^(checkbox|radio|file|hidden)$/.test(x.type)) return;
    const box = doc.createElement('div');
    const cs = win.getComputedStyle(x);
    for (const p of ['position', 'top', 'left', 'right', 'bottom', 'width', 'height', 'min-width', 'margin', 'padding', 'border', 'border-radius',
      'box-sizing', 'flex', 'grid-area', 'z-index', 'background-color', 'color', 'font', 'letter-spacing']) box.style.setProperty(p, cs.getPropertyValue(p));
    if (!x.value) box.style.opacity = '.6';
    box.textContent = words;
    for (const [p, v] of [['display', 'flex'], ['align-items', 'center'], ['white-space', 'nowrap'], ['overflow', 'hidden'],
      ['justify-content', cs.textAlign === 'center' ? 'center' : 'flex-start']]) box.style.setProperty(p, v, 'important');
    if (x === marked) box.setAttribute('data-fbpick', '');
    x.replaceWith(box);
  });
  // The outline sits on the element inside the copy, so it is right in scrolled lists too.
  marked = $('[data-fbpick]', doc);
  if (marked) marked.style.setProperty('box-shadow', `inset 0 0 0 3px ${MARK}`, 'important');
}

function toPhoto(canvas) {
  let q = PHOTO_QUALITY;
  let url = canvas.toDataURL('image/jpeg', q);
  while (url.length > MAX_SHOT_CHARS && q > 0.3) { q -= 0.15; url = canvas.toDataURL('image/jpeg', q); }
  return { b64: url.split(',')[1], url, auto: true };
}

// The visible screen as a JPEG, or null when it did not work (the form opens without it).
function screenshot(target) {
  const make = async () => {
    await loadLibrary();
    if (target) target.setAttribute('data-fbpick', '');
    const w = window.innerWidth;
    const h = window.innerHeight;
    const canvas = await window.html2canvas(document.body, {
      x: 0, y: 0, width: w, height: h, windowWidth: w, windowHeight: h,
      scale: Math.min(2, PHOTO_EDGE / Math.max(w, h)),
      logging: false,
      backgroundColor: getComputedStyle(document.body).backgroundColor,
      ignoreElements: (e) => e.hasAttribute('data-fbui') || e.tagName === 'DIALOG' || e.tagName === 'IFRAME',
      onclone: prepareCopy
    });
    return toPhoto(canvas);
  };
  const limit = new Promise((r) => setTimeout(r, SHOT_LIMIT_MS, null));
  return Promise.race([make().catch((e) => { console.warn('Screenshot failed:', e && e.message); return null; }), limit])
    .finally(() => { if (target) target.removeAttribute('data-fbpick'); });
}

// ----- Form ------------------------------------------------------------------
// shot: true = screenshot added, false = it failed, null = say nothing about it

function openForm(where, shot) {
  entry = entry || { kind: '', text: '' };
  let sending = false;
  let sent = false;
  let moved = false;   // gone back to picking: text, choice and pictures are kept
  const fine = !!(window.matchMedia && matchMedia('(pointer:fine)').matches);

  const d = el('dialog', { class: 'dialog fbform', 'aria-labelledby': 'fbFormTitle' });
  const file = el('input', { type: 'file', accept: 'image/*', multiple: '', hidden: '', tabindex: '-1' });
  const err = el('p', { class: 'fb-err', role: 'alert', hidden: '' });
  const say = (m) => { err.textContent = m; err.hidden = !m; };

  const header = (title) => {
    const x = el('button', { class: 'fb-x', type: 'button', 'aria-label': 'Close' });
    x.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-x"/></svg>';
    x.addEventListener('click', () => { if (!sending) d.close(); });
    return el('div', { class: 'fb-head' }, [el('h2', { id: 'fbFormTitle', text: title }), x]);
  };

  const again = el('button', { class: 'btn btn-sm', type: 'button', text: 'Pick something else' });
  again.addEventListener('click', () => { moved = true; form = null; d.close(); pick(where); });

  const ta = el('textarea', { class: 'fb-text', rows: '3', maxlength: String(MAX_TEXT), 'aria-label': 'Your feedback', placeholder: ASK[entry.kind] });
  ta.value = entry.text;
  ta.addEventListener('input', () => { entry.text = ta.value; say(''); });

  const kinds = el('div', { class: 'fb-kinds', role: 'group', 'aria-label': 'What is it?' }, KINDS.map((k) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(entry.kind === k), text: k });
    b.addEventListener('click', () => {
      entry.kind = k;
      [...kinds.children].forEach((c) => c.setAttribute('aria-pressed', String(c === b)));
      ta.placeholder = ASK[k];
      say('');
    });
    return b;
  }));

  const info = el('p', { class: 'fb-info', text: shot ? 'The screenshot is added. Tap ✕ to leave it out.' : 'The screenshot did not work this time. You can add a photo.' });
  info.hidden = shot === null;
  const pics = el('div', { class: 'fb-pics' });
  function drawPics() {
    pics.replaceChildren();
    if (photos.length) {
      pics.append(el('div', { class: 'fb-th' }, photos.map((p, i) => {
        const x = el('button', { type: 'button', 'aria-label': p.auto ? 'Remove screenshot' : 'Remove photo', text: '✕' });
        x.addEventListener('click', () => { photos.splice(i, 1); if (p.auto) info.hidden = true; say(''); drawPics(); });
        return el('div', { class: 'fb-ph' }, [el('img', { src: p.url, alt: p.auto ? 'Screenshot' : 'Photo' }), x]);
      })));
    }
    if (photos.length < MAX_PHOTOS) {
      const b = el('button', { class: 'fb-add small', type: 'button' }, [camIcon(), el('span', { text: 'Add photo' })]);
      b.addEventListener('click', () => file.click());
      pics.append(b);
    }
  }
  async function addFiles(list) {
    if (sending || sent) return;
    say('');
    for (const f of [...list].filter((x) => /^image\//.test(x.type) || /\.(heic|heif|jpe?g|png|webp|gif)$/i.test(x.name || ''))) {
      if (photos.length >= MAX_PHOTOS) { say('Up to 3 pictures.'); break; }
      try { photos.push(await compress(f)); } catch (e) { say('Could not read this image.'); }
    }
    drawPics();
  }
  file.addEventListener('change', () => { const l = [...file.files]; file.value = ''; addFiles(l); });
  const onPaste = (e) => { const l = [...((e.clipboardData && e.clipboardData.files) || [])]; if (l.length) { e.preventDefault(); addFiles(l); } };
  document.addEventListener('paste', onPaste, true);
  d.addEventListener('dragover', (e) => e.preventDefault());
  d.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer) addFiles(e.dataTransfer.files); });

  const send = el('button', { class: 'btn btn-primary', type: 'button', text: 'Send' });
  send.addEventListener('click', async () => {
    if (sending) return;
    if (!entry.kind) { say('Choose Problem, Idea or Confusing.'); return; }
    if (ta.value.trim().length < MIN_TEXT) { say('Please write a few words.'); ta.focus(); return; }
    sending = true;
    say('');
    const all = [...d.querySelectorAll('button, textarea')];
    all.forEach((b) => { b.disabled = true; });
    send.textContent = 'Sending…';
    try {
      const r = await api.call('feedback', {
        app: APP_ID, v: APP_VERSION, lang: LANGUAGE, kind: entry.kind, where, text: ta.value.trim(), photos: photos.map((p) => p.b64)
      });
      sending = false;
      sent = true;
      const ok = el('button', { class: 'btn btn-primary', type: 'button', text: 'OK' });
      ok.addEventListener('click', () => d.close());
      d.replaceChildren(header('Thank you!'), el('p', { text: r && r.lost
        ? 'Your words were sent, but the picture could not be saved.'
        : 'Your feedback was sent.' }), el('div', { class: 'dialog-actions' }, ok));
      ok.focus();
    } catch (e) {
      sending = false;
      all.forEach((b) => { b.disabled = false; });
      send.textContent = 'Send';
      say(e.code === 'AUTH' || e.code === 'FORBIDDEN' ? 'Not sent. Your sign-in has ended: copy your text, then sign in again.'
        : e.code === 'LIMIT' ? 'Too many answers this month. Tell your manager directly.'
          : 'Not sent. Check the connection and try again.');
    }
  });

  d.append(header('Feedback'), el('div', { class: 'fb-about' }, [el('b', { text: where }), again]), kinds, ta, info, pics);
  if (fine) d.append(el('p', { class: 'fb-hint', text: 'You can also paste or drop a picture here.' }));
  d.append(file, err, el('div', { class: 'fb-actions' }, send));
  drawPics();

  d.addEventListener('cancel', (e) => { if (sending) e.preventDefault(); });
  d.addEventListener('close', () => {
    document.removeEventListener('paste', onPaste, true);
    d.remove();
    if (form === d) form = null;
    if (!moved) { entry = null; photos = []; focusButton(); }
  });
  form = d;
  document.body.append(d);
  d.showModal();
  d.scrollTop = 0;
}
