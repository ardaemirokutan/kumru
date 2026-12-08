// Çoklu seçim ve toplu işlem çubuğu (masaüstü: onay kutusu, Shift ile aralık, x; telefon: uzun basış).
import { h, clear, $ } from './dom.js';
import { icon } from './icons.js';
import { get, qs } from './api.js';
import { t, errText } from './i18n.js';
import { S, cmd } from './store.js';
import { iconBtn, menu, toastErr } from './ui.js';

let anchor = null;   // Shift ile aralık seçiminin başladığı satır
let gen = 0;         // seçim her değiştiğinde artar: süren "tamamını seç" isteği eskidiğini buradan anlar
const meta = new Map();   // yüklenmemiş sayfalardan seçilen konuşmaların hesabı ve okunmamış bilgisi
function changed() {
  gen++;
  if (!S.sel.size) { S.selTouch = false; anchor = null; }
  cmd.renderRows(); renderBulk();
}
cmd.selToggle = (id, { range } = {}) => {
  const list = S.threads.map((x) => x.id), a = list.indexOf(anchor), b = list.indexOf(id);
  if (range && a >= 0 && b >= 0) for (const x of list.slice(Math.min(a, b), Math.max(a, b) + 1)) S.sel.add(x);
  else { if (S.sel.has(id)) S.sel.delete(id); else S.sel.add(id); anchor = id; }
  changed();
};
// quiet: liste zaten yeniden çizilecekse (kutu değişimi) yalnız durumu temizle
cmd.clearSel = (quiet) => {
  gen++;
  if (!S.sel.size) return false;
  S.sel.clear(); meta.clear(); S.selTouch = false; anchor = null;
  if (quiet) renderBulk(); else changed();
  return true;
};
cmd.selCurrent = () => {
  const id = S.route.t || Number(document.activeElement?.closest?.('.row')?.dataset.id) || S.threads[0]?.id;
  if (id && S.threads.some((x) => x.id === id)) cmd.selToggle(id);
};
function selectVisible() { for (const x of S.threads) S.sel.add(x.id); changed(); }
// Listenin tamamı: sayfalar 200'er birleştirilir; işlemler 1000'lik dilimlerle gider (API.md §8).
async function selectWhole() {
  // Liste parametreleri başta sabitlenir; istekler sürerken kutu ya da seçim değişirse sonuç atılır
  // (yoksa yeni görünümde toplu işlem önceki görünümün postalarına uygulanırdı).
  const params = cmd.listParams(), key = JSON.stringify(params), my = gen;
  const stale = () => my !== gen || key !== JSON.stringify(cmd.listParams());
  const all = []; let cursor = null;
  try {
    do {
      const d = await get(`/api/threads?${qs({ ...params, limit: 200, cursor })}`);
      if (stale()) return;
      all.push(...d.threads); cursor = d.next_cursor;
    } while (cursor);
    meta.clear(); for (const x of all) meta.set(x.id, { id: x.id, account_id: x.account_id, unread: x.unread });
    S.sel = new Set(all.map((x) => x.id)); changed();
  } catch (e) { if (!stale()) toastErr(errText(e)); }
}

function renderBulk() {
  const el = $('#bulk'); if (!el) return;
  const n = S.sel.size;
  el.hidden = !n;
  document.body.classList.toggle('selecting', !!n);
  if (!n) { clear(el); return; }
  const ids = [...S.sel], box = S.route.box;
  const byId = new Map(S.threads.map((x) => [x.id, x]));
  const picked = ids.map((id) => byId.get(id) || meta.get(id) || { id, account_id: S.route.account ?? -1 });
  const anyUnread = picked.some((x) => x.unread);
  const run = (fn) => () => { cmd.clearSel(); return fn(); };
  const allVisible = S.threads.every((x) => S.sel.has(x.id));
  const b = (ic, label, fn) => iconBtn(ic, label, fn);
  clear(el,
    h('div', { class: 'bulk-top' },
      iconBtn('close', t('sel.clear'), () => cmd.clearSel()),
      h('b', { class: 'bulk-n', role: 'status' }, t('sel.count', { n })),
      !allVisible ? h('button', { type: 'button', class: 'linkb', onclick: selectVisible }, t('sel.all')) : S.cursor ? h('button', { type: 'button', class: 'linkb', onclick: selectWhole }, t('sel.whole')) : null),
    h('div', { class: 'bulk-acts', role: 'toolbar', 'aria-label': t('sel.actions') },
      ['trash', 'spam', 'archive'].includes(box) ? b('inbox', t('act.inbox'), run(() => cmd.act('inbox', ids))) : b('archive', t('act.archive'), run(() => cmd.act('archive', ids))),
      box !== 'trash' ? b('trash', t('act.trash'), run(() => cmd.act('trash', ids))) : null,
      b(anyUnread ? 'mailOpen' : 'mail', t(anyUnread ? 'act.read' : 'act.unread'), run(() => cmd.act(anyUnread ? 'read' : 'unread', ids))),
      box === 'inbox' ? b('clock', t('act.snooze'), (e) => cmd.snoozeMenu(e.currentTarget, ids, () => cmd.clearSel())) : null,
      b('move', t('act.move'), (e) => cmd.moveMenu(e.currentTarget, picked, () => cmd.clearSel())),
      b('tag', t('cat.move'), (e) => cmd.categoryMenu(e.currentTarget, picked, () => cmd.clearSel())),
      b('more', t('more'), (e) => menu(e.currentTarget, [
        { label: t('act.star'), icon: 'star', fn: run(() => cmd.act('star', ids)) },
        { label: t('act.unstar'), icon: 'star', fn: run(() => cmd.act('unstar', ids)) },
        { label: t('act.mute'), icon: 'bellOff', fn: run(() => cmd.mute(ids, true)) },
        box !== 'spam' ? { label: t('act.spam'), icon: 'spam', danger: true, fn: run(() => cmd.act('spam', ids)) } : null,
      ], { title: t('sel.count', { n }) }))));
}
cmd.renderBulk = renderBulk;
