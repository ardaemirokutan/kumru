// Bildirim (toast), menü, iletişim kutusu.
import { h, add, $, $$ } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { S } from './store.js';

const layer = () => $('#layer');
const stack = [];   // açık katmanlar (Esc sırayla kapatır)
export const overlayOpen = () => stack.length > 0;
export function closeTop() { const top = stack[stack.length - 1]; if (top) top.close(); return !!top; }
function push(o) { stack.push(o); return () => { const i = stack.indexOf(o); if (i >= 0) stack.splice(i, 1); }; }

export function iconBtn(name, label, fn, cls = '') {
  return h('button', { type: 'button', class: `ib ${cls}`, 'aria-label': label, title: label, onclick: fn }, icon(name));
}

// ---- toast ----
export function toast({ text, action, duration = 6000, progress = false, kind = '' }) {
  const box = $('#toasts');
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, h('span', { class: 'toast-text' }, text));
  let timer; let done = false;
  const close = () => { if (done) return; done = true; clearTimeout(timer); el.classList.add('out'); setTimeout(() => el.remove(), 180); };
  if (action) add(el, h('button', { type: 'button', class: 'toast-act', onclick: () => { close(); action.fn(); } }, action.label));
  add(el, iconBtn('close', t('close'), close, 'sm'));
  if (progress) add(el, h('i', { class: 'toast-bar', style: `animation-duration:${duration}ms` }));
  while (box.children.length >= 3) box.firstChild.remove();
  box.append(el);
  if (duration) timer = setTimeout(close, duration);
  return { close, el };
}
export const toastErr = (text) => toast({ text, kind: 'err', duration: 8000 });

function trap(el, e) {
  if (e.key !== 'Tab') return;
  const f = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', el).filter((x) => !x.disabled && x.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

// ---- menü: masaüstünde açılır kutu, dar ekranda alt sayfa ----
export function menu(anchor, items, { title } = {}) {
  const prev = document.activeElement;
  const list = h('div', { class: 'menu', role: 'menu', 'aria-label': title || t('menu') });
  const back = h('div', { class: 'menu-back' });
  if (title) add(list, h('div', { class: 'menu-title' }, title));
  let pop;
  // Kapanırken sınıf değişir (.menu-out): kapanış animasyonu oynarken yeni açılan menüyle karışmaz, tıklanamaz.
  const close = () => { pop(); back.classList.add('out'); list.className = 'menu-out'; list.setAttribute('aria-hidden', 'true'); list.inert = true;
    setTimeout(() => { back.remove(); list.remove(); }, 240); if (prev?.isConnected) prev.focus(); };
  pop = push({ close });
  for (const it of items) {
    if (!it) continue;
    if (it.sep) { add(list, h('hr', {})); continue; }
    if (it.node) { add(list, it.node(close)); continue; }
    add(list, h('button', { type: 'button', role: it.checked != null ? 'menuitemradio' : 'menuitem', 'aria-checked': it.checked != null ? String(it.checked) : null,
      class: `mi ${it.danger ? 'danger' : ''}`, onclick: () => { close(); it.fn(); } },
      it.icon ? icon(it.icon, 18) : (it.checked != null ? (it.checked ? icon('check', 18) : h('span', { class: 'ic-gap' })) : null),
      h('span', { class: 'mi-l' }, it.label), it.hint ? h('span', { class: 'mi-h' }, it.hint) : null));
  }
  back.addEventListener('click', close);
  list.addEventListener('keydown', (e) => {
    const b = $$('.mi', list); const i = b.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); b[(i + 1) % b.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); b[(i - 1 + b.length) % b.length]?.focus(); }
    else trap(list, e);
  });
  layer().append(back, list);
  if (!S.narrow && anchor) {
    const r = anchor.getBoundingClientRect(), w = list.offsetWidth, hh = list.offsetHeight;
    let x = Math.min(r.left, innerWidth - w - 8), y = r.bottom + 4;
    if (y + hh > innerHeight - 8) y = Math.max(8, r.top - hh - 4);
    list.style.left = `${Math.max(8, x)}px`; list.style.top = `${y}px`;
    // Menü, onu açan düğmeden büyüyerek çıkar.
    list.style.transformOrigin = `${Math.round(r.left + r.width / 2 - Math.max(8, x))}px ${y < r.top ? '100%' : '0'}`;
  }
  ($('.mi', list) || list).focus();
  return { close };
}

// Alt sayfa: tutamaçtan aşağı çekilince parmağı birebir izler; yeterince çekilir ya da hızla bırakılırsa kapanır, yoksa yaylanıp yerine döner.
export function sheetDrag(el, handle, close) {
  let id = null, y0 = 0, dy = 0, last = [0, 0], v = 0;
  handle.addEventListener('pointerdown', (e) => {
    if (!S.narrow || e.target.closest('button, input, select, a')) return;
    id = e.pointerId; y0 = e.clientY; dy = 0; v = 0; last = [e.clientY, e.timeStamp];
    try { handle.setPointerCapture(id); } catch { /* yakalanamadıysa da izlenir */ }
  });
  handle.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    dy = Math.max(0, e.clientY - y0);
    const dt = e.timeStamp - last[1]; if (dt > 0) v = (e.clientY - last[0]) / dt; last = [e.clientY, e.timeStamp];
    el.style.transition = 'none'; el.style.transform = `translateY(${dy}px)`;
  });
  const end = (e) => {
    if (e.pointerId !== id) return;
    id = null; el.style.transition = '';
    if (e.type === 'pointerup' && (dy > 160 || (dy > 30 && v > 0.5))) { el.style.transform = 'translateY(100%)'; setTimeout(() => { Promise.resolve(close()).then((ok) => { if (ok === false) el.style.transform = ''; }); }, 160); }
    else el.style.transform = '';
  };
  handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
}

// ---- iletişim kutusu ----
// beforeClose: kullanıcı kapatmak isteyince sorulur; false dönerse pencere açık kalır (o.close() doğrudan kapatır).
export function dialog({ title, body, actions = [], cls = '', onClose, closable = true, beforeClose }) {
  const prev = document.activeElement;
  const id = `dlg${Math.random().toString(36).slice(2, 8)}`;
  const foot = actions.length ? h('div', { class: 'dlg-foot' }) : null;
  const box = h('div', { class: `dlg ${cls}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id },
    h('header', { class: 'dlg-head' }, h('h2', { id }, title), closable ? iconBtn('close', t('close'), () => ask()) : null),
    h('div', { class: 'dlg-body' }, body), foot);
  const back = h('div', { class: 'dlg-back' }, box);
  let pop;
  const o = { el: box, close: () => { pop(); back.remove(); onClose?.(); if (prev?.isConnected) prev.focus(); } };
  let asking = false;
  const ask = async () => { if (asking) return; asking = true; try { if (!beforeClose || await beforeClose() !== false) o.close(); } finally { asking = false; } };
  for (const a of actions) add(foot, h('button', { type: 'button', class: `btn ${a.kind || ''}`, onclick: () => a.fn(o) }, a.label));
  pop = push({ close: () => { if (closable) ask(); } });
  back.addEventListener('mousedown', (e) => { if (e.target === back && closable) ask(); });
  box.addEventListener('keydown', (e) => trap(box, e));
  layer().append(back);
  const f = $('[autofocus]', box) || $('[aria-selected="true"]', box) || $('input, textarea, select', box) || $('.dlg-foot .btn.primary', box) || $('button', box);
  f?.focus();
  return o;
}
export function confirm({ title, text, ok, danger }) {
  return new Promise((res) => {
    let r = false;
    dialog({ title, cls: 'small', body: h('p', { class: 'dlg-text' }, text), onClose: () => res(r), actions: [
      { label: t('cancel'), fn: (d) => d.close() },
      { label: ok, kind: danger ? 'danger' : 'primary', fn: (d) => { r = true; d.close(); } },
    ] });
  });
}
export const field = (label, control, hint) => h('label', { class: 'field' }, h('span', { class: 'field-l' }, label), control, hint ? h('span', { class: 'field-h' }, hint) : null);
export function toggle(label, checked, onchange, hint) {
  const inp = h('input', { type: 'checkbox', role: 'switch', checked, onchange: () => onchange(inp.checked) });
  return h('label', { class: 'switch' }, h('span', { class: 'switch-t' }, h('span', { class: 'switch-l' }, label), hint ? h('span', { class: 'field-h' }, hint) : null), inp, h('i', { class: 'switch-k' }));
}
