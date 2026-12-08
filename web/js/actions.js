// Eylemler: iyimser güncelleme + her yıkıcı işlemde "Geri al".
import { h } from './dom.js';
import { icon } from './icons.js';
import { post, del } from './api.js';
import { t, errText } from './i18n.js';
import { S, cmd, CATS, timeOptions, localInput, fmtWhen, account } from './store.js';
import { toast, toastErr, menu, confirm } from './ui.js';

// Toplu istek: kimlikler 1000'lik dilimlerle gider (API.md §8), geri alma belirteçleri tek "Geri al"da birleşir.
const CHUNK = 1000;
async function bulk(path, ids, body = {}) {
  const tokens = [];
  const all = () => (tokens.length > 1 ? () => Promise.all(tokens.map((tk) => post('/api/undo', { token: tk }))) : tokens[0] || null);
  for (let i = 0; i < ids.length; i += CHUNK) {
    try { const r = await post(path, { ...body, thread_ids: ids.slice(i, i + CHUNK) }); if (r.undo_token) tokens.push(r.undo_token); }
    catch (e) { e.partialUndo = all(); throw e; }   // yarıda kesilirse yapılan kısım yine geri alınabilsin
  }
  return all();
}
const fail = (e) => { if (e.partialUndo) S.lastUndo = e.partialUndo; toastErr(errText(e)); };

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
  if (!token) { toast({ text, duration: 4000 }); return; }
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
    const req = bulk('/api/actions', ids, { action, ...extra });
    inflight = req.catch(() => {});
    const token = await req;
    const many = ids.length > 1;
    if (!quiet || many) undoToast(many ? t('done.n', { n: ids.length, what: t(`done.${action}`) }) : t(`done.${action}`), token);
    cmd.refreshCounts();
    if (!quiet) cmd.softReload();
  } catch (e) { fail(e); cmd.loadList({ silent: true }); cmd.threadChanged(); }
}
export async function snooze(ids, until) {
  if (S.route.box === 'inbox' || (until === null && S.route.box === 'snoozed')) dropFromList(ids);
  try {
    const req = bulk('/api/snooze', ids, { until });
    inflight = req.catch(() => {});
    undoToast(until ? t('done.snooze', { when: fmtWhen(until) }) : t('done.unsnooze'), await req);
    cmd.softReload();
  } catch (e) { fail(e); cmd.loadList({ silent: true }); }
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
// Aşağıdaki menüler tek konuşmayla da seçili konuşmalarla da çalışır; after: seçim kipini kapatmak için.
const many = (x) => (Array.isArray(x) ? x : [x]);
cmd.snoozeMenu = (anchor, ids, after) => {
  const th = S.threads.find((x) => x.id === ids[0]) || S.thread?.data?.thread;
  timeMenu(anchor, t('snooze.title'), (at) => { after?.(); snooze(ids, at); }, th?.snoozed_until ? [{ sep: true }, { label: t('snooze.remove'), icon: 'inbox', fn: () => { after?.(); snooze(ids, null); } }] : []);
};
cmd.categoryMenu = (anchor, ths, after) => {
  const list = many(ths), ids = list.map((x) => x.id);
  menu(anchor, CATS.map((c) => ({ label: t(`cat.${c}`), checked: list.length === 1 ? list[0].category === c : false, fn: async () => {
    after?.();
    try {
      undoToast(t('done.categorize', { cat: t(`cat.${c}`) }), await bulk('/api/categorize', ids, { category: c }));
      cmd.softReload(); cmd.threadChanged(); cmd.refreshCounts();
    } catch (e) { fail(e); }
  } })), { title: t('cat.move') });
};
cmd.moveMenu = (anchor, ths, after) => {
  const list = many(ths), acc = list[0]?.account_id;
  // Klasör bir hesaba aittir: farklı hesaplardan seçim tek klasöre taşınamaz.
  if (list.some((x) => x.account_id !== acc)) { toast({ text: t('move.mixed') }); return; }
  const fs = S.folders.filter((f) => f.account_id === acc && !['drafts', 'sent'].includes(f.role));
  menu(anchor, fs.map((f) => ({ label: f.role ? t(`box.${f.role}`) : f.name, icon: 'folder', fn: () => { after?.(); act('move', list.map((x) => x.id), { folder_id: f.id }); } })), { title: t('act.move') });
};
// Sessize al: konuşma arşivlenir, sonradan gelenler gelen kutusuna düşmez (API.md §17.3).
cmd.mute = async (ids, muted) => {
  try {
    const token = await bulk('/api/threads/mute', ids, { muted });
    // Sunucunun jetonu yalnız arşivlemeyi geri alır; sessiz bayrağı ayrıca kaldırılır (yoksa sonraki yanıtlar sessizce arşivlenirdi).
    if (muted) undoToast(t('done.mute'), async () => {
      if (typeof token === 'function') await token(); else if (token) await post('/api/undo', { token });
      await bulk('/api/threads/mute', ids, { muted: false });
    });
    else toast({ text: t('done.unmute'), duration: 4000 });
    cmd.softReload(); cmd.threadChanged(); cmd.refreshCounts();
  } catch (e) { fail(e); }
};
// Gönderen engelle / engeli kaldır (API.md §17.3).
cmd.blockSender = async (from, blocked = true) => {
  const who = from.name || from.email;
  if (blocked && !await confirm({ title: t('block.title'), text: t('block.q', { who, email: from.email }), ok: t('block.ok'), danger: true })) return;
  try {
    await post('/api/senders/block', { email: from.email, blocked });
    // Geri al: sunucu göndereni engellenmeden önceki durumuna döndürür (API.md §17.3).
    if (blocked) undoToast(t('block.done', { who }), () => post('/api/senders/block', { email: from.email, blocked: false }));
    else toast({ text: t('block.undone', { who }), duration: 4000 });
    cmd.softReload(); cmd.threadChanged(); cmd.refreshCounts();
  } catch (e) { toastErr(errText(e)); }
};
// "Kodu kopyala": yalnız kullanıcı dokununca panoya yazar; düğme kısa süre "Kopyalandı" der.
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* güvenli bağlam yoksa eski yol */ }
  const ta = h('textarea', { class: 'offscreen', readOnly: true }); ta.value = text;
  document.body.append(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* pano kapalı */ }
  ta.remove(); return ok;
}
cmd.copyBtn = (code, cls = 'sm') => {
  const label = h('span', {}, t('otp.copy'));
  const b = h('button', { type: 'button', class: `btn ${cls} copy-b`, 'aria-live': 'polite', onclick: async () => {
    const ok = await copyText(code);
    b.classList.toggle('done', ok); label.textContent = t(ok ? 'otp.copied' : 'otp.failed');
    b.firstChild.replaceWith(icon(ok ? 'check' : 'copy', 16));
    setTimeout(() => { if (!b.isConnected) return; b.classList.remove('done'); label.textContent = t('otp.copy'); b.firstChild.replaceWith(icon('copy', 16)); }, 2200);
  } }, icon('copy', 16), label);
  return b;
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
  if (!await confirm({ title: t('unsub.title'), text: u.one_click ? t('unsub.oneclick', { who }) : account(m.account_id) ? t('unsub.mailto', { who, to: u.mailto.to, from: account(m.account_id).email }) : t('unsub.mailto.any', { who, to: u.mailto.to }), ok: t('unsub.ok') })) return false;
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
