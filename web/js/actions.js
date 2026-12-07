// Eylemler: iyimser güncelleme + her yıkıcı işlemde "Geri al".
import { h } from './dom.js';
import { post, del } from './api.js';
import { t, errText } from './i18n.js';
import { S, cmd, CATS, timeOptions, localInput, fmtWhen, account } from './store.js';
import { toast, toastErr, menu, confirm } from './ui.js';

const REMOVES = { archive: ['inbox'], trash: null, spam: null, not_spam: ['spam'], inbox: ['archive', 'trash', 'spam', 'snoozed'], move: null };
// Bu eylem konuşmayı şu anki listeden çıkarır mı?
function removesFromView(action) {
  if (!(action in REMOVES)) return false;
  const box = S.route.box;
  if (box === 'all' || S.route.q) return action === 'trash' || action === 'spam';
  if (action === 'trash') return box !== 'trash';
  if (action === 'spam') return box !== 'spam';
  if (action === 'move') return box !== 'starred';
  return REMOVES[action].includes(box);
}
// Listeden çıkar; açık konuşma gidiyorsa sıradakine geç (dar ekranda listeye dön).
function dropFromList(ids) {
  const open = S.route.t;
  if (open && ids.includes(open)) {
    const i = S.threads.findIndex((x) => x.id === open);
    const next = S.threads.slice(i + 1).find((x) => !ids.includes(x.id)) || S.threads.slice(0, i).reverse().find((x) => !ids.includes(x.id));
    S.threads = S.threads.filter((x) => !ids.includes(x.id));
    cmd.renderRows();
    if (S.narrow) cmd.back(); else cmd.go({ t: next?.id || null }, true);
  } else { S.threads = S.threads.filter((x) => !ids.includes(x.id)); cmd.renderRows(); }
}
let inflight = Promise.resolve();   // z'ye erken basılırsa süren işlemin bitmesi beklenir
let lastToast = null;
function undoToast(text, token) {
  S.lastUndo = token;
  lastToast = toast({ text, action: { label: t('undo'), fn: () => undo(token) }, duration: 8000 });
}
export async function undo(token) {
  await inflight;
  token ??= S.lastUndo;
  lastToast?.close();
  if (!token) { toast({ text: t('undo.none') }); return; }
  if (S.lastUndo === token) S.lastUndo = null;
  try {
    if (typeof token === 'function') await token(); else await post('/api/undo', { token });
    toast({ text: t('undo.done'), duration: 2500 });
  } catch (e) { toastErr(e.status === 404 ? t('undo.expired') : errText(e)); }
  cmd.softReload(); cmd.threadChanged();
}
export async function act(action, ids, extra = {}) {
  if (!ids?.length) return;
  const quiet = ['read', 'unread', 'star', 'unstar'].includes(action);
  if (quiet) {
    for (const th of S.threads) if (ids.includes(th.id)) { if (action === 'read' || action === 'unread') th.unread = action === 'unread'; else th.flagged = action === 'star'; }
    if (S.thread?.data && ids.includes(S.thread.id)) { const th = S.thread.data.thread; if (action === 'read' || action === 'unread') th.unread = action === 'unread'; else th.flagged = action === 'star'; cmd.renderThreadBar(); }
    cmd.renderRows();
  } else if (removesFromView(action)) dropFromList(ids);
  try {
    const req = post('/api/actions', { action, thread_ids: ids, ...extra });
    inflight = req.catch(() => {});
    const r = await req;
    if (!quiet) undoToast(t(`done.${action}`, { n: ids.length }), r.undo_token);
    cmd.refreshCounts();
    if (!quiet) cmd.softReload();
  } catch (e) { toastErr(errText(e)); cmd.loadList({ silent: true }); cmd.threadChanged(); }
}
export async function snooze(ids, until) {
  if (S.route.box === 'inbox' || (until === null && S.route.box === 'snoozed')) dropFromList(ids);
  try {
    const req = post('/api/snooze', { thread_ids: ids, until });
    inflight = req.catch(() => {});
    const r = await req;
    undoToast(until ? t('done.snooze', { when: fmtWhen(until) }) : t('done.unsnooze'), r.undo_token);
    cmd.softReload();
  } catch (e) { toastErr(errText(e)); cmd.loadList({ silent: true }); }
}
// Hazır zamanlar + tarih seçici; erteleme ve "sonra gönder" ortak kullanır.
export function timeMenu(anchor, title, pick, extra = []) {
  menu(anchor, [
    ...timeOptions().map((o) => ({ label: o.label, hint: fmtWhen(o.at), icon: 'clock', fn: () => pick(o.at) })),
    { sep: true },
    { node: (close) => {
      const inp = h('input', { type: 'datetime-local', class: 'inp', 'aria-label': t('time.custom'), min: localInput(Date.now()), value: localInput(Date.now() + 86400e3) });
      return h('form', { class: 'menu-form', onsubmit: (e) => { e.preventDefault(); const ms = new Date(inp.value).getTime(); if (ms > Date.now()) { close(); pick(ms); } else inp.focus(); } },
        h('span', { class: 'field-l' }, t('time.custom')), h('div', { class: 'inline' }, inp, h('button', { class: 'btn sm primary', type: 'submit' }, t('ok'))));
    } },
    ...extra,
  ], { title });
}
cmd.timeMenu = timeMenu;
cmd.snoozeMenu = (anchor, ids) => {
  const th = S.threads.find((x) => x.id === ids[0]) || S.thread?.data?.thread;
  timeMenu(anchor, t('snooze.title'), (at) => snooze(ids, at), th?.snoozed_until ? [{ sep: true }, { label: t('snooze.remove'), icon: 'inbox', fn: () => snooze(ids, null) }] : []);
};
cmd.categoryMenu = (anchor, th) => menu(anchor, CATS.map((c) => ({ label: t(`cat.${c}`), checked: th.category === c, fn: async () => {
  const old = th.category;
  try {
    await post('/api/categorize', { thread_ids: [th.id], category: c });
    S.lastUndo = () => post('/api/categorize', { thread_ids: [th.id], category: old });
    toast({ text: t('done.categorize', { cat: t(`cat.${c}`) }), action: { label: t('undo'), fn: () => undo() } });
    cmd.softReload(); cmd.threadChanged();
  } catch (e) { toastErr(errText(e)); }
} })), { title: t('cat.move') });
cmd.moveMenu = (anchor, th) => {
  const fs = S.folders.filter((f) => f.account_id === th.account_id && !['drafts', 'sent'].includes(f.role));
  menu(anchor, fs.map((f) => ({ label: f.role ? t(`box.${f.role}`) : f.name, icon: 'folder', fn: () => act('move', [th.id], { folder_id: f.id }) })), { title: t('act.move') });
};

// ---- screener ----
cmd.screen = async (s, decision) => {
  try {
    await post('/api/screener', { email: s.email, decision });
    // Geri al: karar 'pending' ile silinir, gönderici yeniden onay bekleyenlere düşer (API.md §11).
    if (decision === 'block') { S.lastUndo = () => post('/api/screener', { email: s.email, decision: 'pending' }); toast({ text: t('screener.blocked', { who: s.name || s.email }), action: { label: t('undo'), fn: () => undo() }, duration: 8000 }); }
    else { S.lastUndo = () => post('/api/screener', { email: s.email, decision: 'pending' }); toast({ text: t('screener.accepted', { who: s.name || s.email }), action: { label: t('undo'), fn: () => undo() }, duration: 8000 }); }
    cmd.softReload(); cmd.threadChanged();
  } catch (e) { toastErr(errText(e)); }
};

// ---- gönderim kuyruğu ----
cmd.outboxError = (err) => {
  const e = String(err || '');
  if (e.startsWith('rejected:')) return t('outbox.err.rejected', { who: e.slice(9).trim() });
  if (e === 'attachment_missing') return t('outbox.err.attachment');
  if (e === 'interrupted') return t('outbox.err.interrupted');
  return t('outbox.err.other', { err: e });
};
cmd.cancelOutbox = async (id, quiet) => {
  try {
    const r = await del(`/api/outbox/${id}`);
    cmd.softReload();
    if (r.draft_id) await cmd.openDraftById(r.draft_id);
    if (!quiet) toast({ text: t('outbox.cancelled'), duration: 3000 });
  } catch (e) { toastErr(e.code === 'too_late' ? t('err.too_late') : errText(e)); }
};
cmd.retryOutbox = async (o) => {
  if (o.error === 'interrupted' && !await confirm({ title: t('outbox.retry'), text: t('outbox.err.interrupted'), ok: t('outbox.retry') })) return;
  try { await post(`/api/outbox/${o.id}/retry`); toast({ text: t('outbox.retrying') }); cmd.softReload(); } catch (e) { toastErr(errText(e)); }
};
const pending = new Map();   // outbox id -> "Gönderiliyor" bildirimi
cmd.sendToast = (r, scheduled) => {
  const ms = Math.max(1500, r.send_at - Date.now());
  const tt = toast({ text: scheduled ? t('send.scheduled', { when: fmtWhen(r.send_at) }) : t('send.sending'), progress: !scheduled, duration: scheduled ? 8000 : ms + 400,
    action: { label: t('undo'), fn: () => cmd.cancelOutbox(r.id, true) } });
  S.lastUndo = () => cmd.cancelOutbox(r.id, true);
  pending.set(r.id, tt);
};
cmd.outboxEvent = (d) => {
  if (d.status === 'sent' || d.status === 'failed' || d.status === 'cancelled') { pending.get(d.id)?.close(); pending.delete(d.id); }
  if (d.status === 'sent') toast({ text: t('send.sent'), duration: 3000 });
  if (d.status === 'failed') toast({ kind: 'err', duration: 12000, text: d.rejected?.length ? t('outbox.err.rejected', { who: d.rejected.join(', ') }) : `${t('send.failed')} ${cmd.outboxError(d.error)}`,
    action: { label: t('box.outbox'), fn: () => cmd.goBox('outbox') } });
};

// ---- abonelikten çık ----
cmd.unsubscribe = async (m) => {
  const u = m.list_unsubscribe; if (!u) return;
  const who = m.from.name || m.from.email;
  if (!u.one_click && !u.mailto) {
    if (await confirm({ title: t('unsub.title'), text: t('unsub.link', { who, host: hostOf(u.url) }), ok: t('unsub.open') })) window.open(u.url, '_blank', 'noopener,noreferrer');
    return;
  }
  const method = u.one_click ? 'one_click' : 'mailto';
  if (!await confirm({ title: t('unsub.title'), text: u.one_click ? t('unsub.oneclick', { who }) : t('unsub.mailto', { who, to: u.mailto.to, from: account(m.account_id)?.email || '' }), ok: t('unsub.ok') })) return;
  try {
    const r = await post('/api/unsubscribe', { message_id: m.id, method });
    if (r.method === 'mailto') cmd.sendToast({ id: r.outbox_id, send_at: r.send_at });
    else if (r.ok) toast({ text: t('unsub.done', { who }) });
    else if (u.url && await confirm({ title: t('unsub.title'), text: t('unsub.refused', { host: hostOf(u.url) }), ok: t('unsub.open') })) window.open(u.url, '_blank', 'noopener,noreferrer');
    else if (!u.url) toastErr(t('err.unsubscribe_failed'));
  } catch (e) { toastErr(errText(e)); }
};
const hostOf = (u) => { try { return new URL(u).host; } catch { return u; } };

cmd.act = act; cmd.undo = undo; cmd.snooze = snooze;
