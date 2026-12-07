// Küçük DOM yardımcıları. Metin her zaman metin düğümü olarak eklenir; HTML olarak basılmaz.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'onclick') el.addEventListener('click', (e) => {
      // İşleyici bir söz (promise) döndürürse bitene kadar ikinci tıklama yok sayılır: çift tıklama çift eylem olmasın.
      if (el.dataset.busy) return;
      const r = v(e);
      if (r && typeof r.then === 'function') { el.dataset.busy = '1'; const done = () => { delete el.dataset.busy; }; r.then(done, done); }
    });
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && !k.startsWith('aria') && k !== 'list' && k !== 'role') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
export function add(el, ...kids) {
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}
export const clear = (el, ...kids) => { el.replaceChildren(); return add(el, kids); };
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
