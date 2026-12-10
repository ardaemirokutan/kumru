// Rozet (sekme başlığı, uygulama simgesi; motorun counts.badge'i, badge_scope'a göre) ve bildirimler. Bildirimde posta gövdesi gösterilmez: yalnız gönderen + konu.
import { h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { S, cmd } from './store.js';
import { toast } from './ui.js';

const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* özel kip */ } return null; };
cmd.showUnread = () => {
  const n = S.counts.badge ?? S.counts.unread ?? 0;   // eski motor badge vermez
  document.title = n ? `(${n}) Kumru` : 'Kumru';
  try { if (n) navigator.setAppBadge?.(n)?.catch?.(() => {}); else navigator.clearAppBadge?.()?.catch?.(() => {}); } catch { /* rozet desteklenmiyor */ }
};

// 'unsupported' | 'default' | 'granted' | 'denied'
cmd.notifyState = () => ('Notification' in window ? Notification.permission : 'unsupported');
cmd.notifyRequest = async () => {
  pref('kumru.notify.asked', '1');
  let p = cmd.notifyState();
  if (p === 'default') { try { p = await Notification.requestPermission(); } catch { p = cmd.notifyState(); } }
  cmd.renderNotice();
  return p;
};
// İzin kibarca, uygulama içinden sorulur; tarayıcının izin penceresi yalnız kullanıcı "Aç" derse çıkar.
cmd.notifyAsk = () => {
  if (cmd.notifyState() !== 'default' || !S.settings?.notify || !S.accounts.length || pref('kumru.notify.asked') || S.route.box !== 'inbox') return null;
  return h('div', { class: 'notice ask' }, icon('bell', 18),
    h('div', { class: 'notice-t' }, h('b', {}, t('notify.ask.t')), h('span', {}, t('notify.ask.d'))),
    h('button', { type: 'button', class: 'btn sm primary', onclick: () => cmd.notifyRequest() }, t('notify.ask.yes')),
    h('button', { type: 'button', class: 'btn sm', onclick: () => { pref('kumru.notify.asked', '1'); cmd.renderNotice(); } }, t('notify.ask.no')));
};
const openThread = (id) => cmd.go({ box: 'all', q: '', folder: null, t: id });
async function show(title, body, threadId) {
  if (cmd.notifyState() !== 'granted') return;
  const opts = { body, tag: `kumru-${threadId}`, icon: '/icons/kumru-192.png', data: { thread: threadId } };
  try {
    // Telefon tarayıcıları yalnız servis çalışanı üzerinden bildirim gösterir; yoksa sayfa bildirimi.
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.showNotification) { await reg.showNotification(title, opts); return; }
    const n = new Notification(title, opts);
    n.onclick = () => { window.focus(); openThread(threadId); n.close(); };
  } catch { /* bildirim gösterilemedi: liste zaten güncellenir */ }
}
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.kumruOpen) openThread(Number(e.data.kumruOpen)); });
cmd.notifyMail = (d) => {
  if (!S.settings?.notify || S.route.t === d.thread_id) return;
  show(d.from?.name || d.from?.email || 'Kumru', d.subject || t('nosubject'), d.thread_id);
};
cmd.reminderDue = (d) => {
  const id = d.thread_ids?.[0]; if (!id) return;
  toast({ text: t('remind.toast'), duration: 10000, action: { label: t('remind.show'), fn: () => openThread(id) } });
  if (S.settings?.notify) show('Kumru', t('remind.toast'), id);
};
