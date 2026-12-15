// AI dışındaki tüm API uç noktaları. Sözleşme: docs/API.md
import { HttpError } from './http-error.js';
import { PROVIDERS, UNSUPPORTED } from './providers.js';
import { listAccounts, testAccount, addAccount, updateAccount, deleteAccount } from './accounts.js';
import { listThreads, getThread, listFolders, suggestContacts, search, contactCard, threadIdsFor } from './store.js';
import { ACTIONS, MAX_IDS, respondInvite, applyAction, undo, snooze, screenerList, screenerDecide, setSenderImages, unsubscribe, loadAttachment, categorize, applyRuleToExisting } from './mail.js';
import { queueSend, listOutbox, cancelOutbox, retryOutbox, saveDraft, listDrafts, saveUpload, composePrefill } from './outbox.js';
import { CATEGORIES, ruleMatches, validateRule } from './classify.js';
import { tx } from './db.js';
import { pageSize } from './search.js';
import { storageInfo, clearStorage } from './storage.js';

const int = (v, name) => { const n = Number(v); if (!Number.isSafeInteger(n)) throw new HttpError(400, 'bad_request', `${name} sayı olmalı`); return n; };

export function rulePreview(db, rule) {
  const hits = db.prepare('SELECT id, thread_id, from_name, from_email, subject, text, date, to_json, cc_json FROM messages ORDER BY date DESC').all()
    .filter((m) => ruleMatches(rule, { ...m, to: [...JSON.parse(m.to_json), ...JSON.parse(m.cc_json)] }));
  return { count: hits.length, samples: hits.slice(0, 5).map((m) => ({ message_id: m.id, thread_id: m.thread_id, from: { name: m.from_name, email: m.from_email }, subject: m.subject, date: m.date })), ids: hits.map((m) => m.id) };
}
function checkedRule(rule) {
  const err = validateRule(rule);
  if (err) throw new HttpError(400, 'bad_rule', err);
  const actions = Object.fromEntries(Object.entries(rule.actions || {}).filter(([, v]) => v));
  return { match: rule.match, ...(rule.category ? { category: rule.category } : {}), ...(Object.keys(actions).length ? { actions } : {}) };
}
const ruleView = (r) => ({ id: r.id, description: r.description, created_at: r.created_at, position: r.position, enabled: !!r.enabled, ...JSON.parse(r.rule) });

// İndirilen her şey (ek, .eml) "attachment" olarak ve tür koklanmadan gider.
export function download(filename, body) {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return { __raw: true, body, headers: {
    'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Content-Security-Policy': "default-src 'none'; sandbox" } };
}

// Profil resmi: önbellekte (ya da bulunabilirse) görsel, yoksa 404 (arayüz baş harfe düşer). SVG yalnız güvenli alt küme ve sandbox CSP ile.
async function avatar(app, email) {
  const r = await app.avatars.get(email);
  if (!r) throw new HttpError(404, 'not_found', 'profil resmi yok');
  return { __raw: true, body: r.body, headers: { 'Content-Type': r.type, 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } };
}

export const routes = [
  ['GET', '/api/avatar', ({ app, query }) => avatar(app, query.get('email'))],
  ['GET', '/api/providers', () => ({ providers: PROVIDERS, unsupported: UNSUPPORTED })],
  ['GET', '/api/settings', ({ app }) => app.settings.public()],
  ['PATCH', '/api/settings', async ({ app, json }) => { const s = app.settings.patch(await json()); app.emit('settings', {}); return s; }],

  ['GET', '/api/accounts', ({ app }) => ({ accounts: listAccounts(app) })],
  ['POST', '/api/accounts/test', async ({ app, json }) => testAccount(app, await json())],
  ['POST', '/api/accounts', async ({ app, json }) => ({ account: await addAccount(app, await json()) })],
  ['PATCH', '/api/accounts/:id', async ({ app, params, json }) => ({ account: await updateAccount(app, params.id, await json()) })],
  ['DELETE', '/api/accounts/:id', ({ app, params }) => deleteAccount(app, params.id)],
  ['POST', '/api/accounts/:id/sync', ({ app, params }) => {
    if (!app.db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(int(params.id, 'id'))) throw new HttpError(404, 'not_found', 'hesap yok');
    app.backend(Number(params.id)).syncAll()?.catch(() => {}); // sonuç SSE "sync" olayıyla gelir
    return { ok: true };
  }],

  // OAuth ile giriş (v0.3). Akış bellekte tutulur; sonucu arayüz /api/oauth/flows/:id ile yoklar.
  ['GET', '/api/oauth/status', ({ app, loopbackBase }) => app.oauth.status(loopbackBase)],
  ['POST', '/api/oauth/microsoft/start', async ({ app, json }) => app.oauth.microsoftStart(await json())],
  ['POST', '/api/oauth/google/start', async ({ app, json, loopbackBase }) => app.oauth.googleStart(await json(), loopbackBase)],
  ['POST', '/api/oauth/google/exchange', async ({ app, json }) => app.oauth.googleExchange(await json())],
  ['GET', '/api/oauth/flows/:id', ({ app, params }) => app.oauth.flowStatus(params.id)],
  ['DELETE', '/api/oauth/flows/:id', ({ app, params }) => app.oauth.cancel(params.id)],

  ['GET', '/api/storage', ({ app }) => storageInfo(app)],
  ['POST', '/api/storage/clear', async ({ app, json }) => clearStorage(app, await json())],

  ['GET', '/api/folders', ({ app }) => listFolders(app)],
  ['POST', '/api/folders/:id/older', async ({ app, params, json }) => {
    const f = app.db.prepare('SELECT * FROM folders WHERE id = ?').get(int(params.id, 'id'));
    if (!f) throw new HttpError(404, 'not_found', 'klasör yok');
    const count = pageSize((await json()).count, app.settings.get().sync_limit, 2000);
    return { loaded: await app.backend(f.account_id).loadOlder(f, count) };
  }],

  ['GET', '/api/threads', ({ app, query }) => listThreads(app, Object.fromEntries(query))],
  ['GET', '/api/search', ({ app, query }) => search(app, Object.fromEntries(query))],
  ['GET', '/api/threads/:id', ({ app, params, query, origin }) => {
    const t = getThread(app, int(params.id, 'id'), { remote: query.get('images') === '1', origin });
    if (!t) throw new HttpError(404, 'not_found', 'konuşma yok');
    return t;
  }],
  ['POST', '/api/actions', async ({ app, json }) => {
    const b = await json();
    if (b.query === undefined) return applyAction(app, b);
    // "Listenin tamamını seç": kimlikler sorgudan çözülür (en çok MAX_IDS konuşma); kalanlar için next_cursor "cursor" olarak geri verilir.
    if (b.thread_ids != null || b.message_ids != null) throw new HttpError(400, 'bad_request', 'query ile thread_ids/message_ids birlikte verilmez');
    if (!ACTIONS.includes(b.action)) throw new HttpError(400, 'bad_request', 'geçersiz action');
    const { ids, next_cursor } = threadIdsFor(app, b.query, MAX_IDS, b.cursor ?? null);
    if (!ids.length) return { ok: true, affected: 0, undo_token: null, more: false, next_cursor: null };
    return { ...(await applyAction(app, { action: b.action, folder_id: b.folder_id, thread_ids: ids })), more: !!next_cursor, next_cursor };
  }],
  ['POST', '/api/undo', async ({ app, json }) => undo(app, String((await json()).token || ''))],
  ['POST', '/api/snooze', async ({ app, json }) => snooze(app, await json())],
  ['POST', '/api/categorize', async ({ app, json }) => {
    const { thread_ids, category } = await json();
    if (!CATEGORIES.includes(category)) throw new HttpError(400, 'bad_request', `category şunlardan biri olmalı: ${CATEGORIES.join(', ')}`);
    return categorize(app, { thread_ids, category });
  }],

  ['GET', '/api/attachments/:id', async ({ app, params }) => {
    const a = await loadAttachment(app, int(params.id, 'id')); // tembel ek ise önce posta sunucusundan çekilir
    // Ek asla tarayıcıda açılmaz: her zaman indirilir, tür koklanmaz.
    return download(a.filename, a.content);
  }],
  ['POST', '/api/uploads', async ({ app, req, query, raw }) => {
    const content = await raw(25 * 1024 * 1024);
    if (!content.length) throw new HttpError(400, 'bad_request', 'Boş dosya');
    return saveUpload(app, { filename: query.get('filename'), mime: String(req.headers['content-type'] || 'application/octet-stream').split(';')[0], content });
  }],
  ['DELETE', '/api/uploads/:id', ({ app, params }) => { app.db.prepare('DELETE FROM uploads WHERE id = ?').run(int(params.id, 'id')); return { ok: true }; }],

  ['GET', '/api/compose/prefill', ({ app, query }) => composePrefill(app, { mode: query.get('mode'), message_id: query.get('message_id'), tz: query.get('tz') })],
  ['GET', '/api/drafts', ({ app }) => ({ drafts: listDrafts(app) })],
  ['POST', '/api/drafts', async ({ app, json }) => saveDraft(app, null, await json())],
  ['PUT', '/api/drafts/:id', async ({ app, params, json }) => saveDraft(app, int(params.id, 'id'), await json())],
  ['DELETE', '/api/drafts/:id', ({ app, params }) => { app.db.prepare('DELETE FROM drafts WHERE id = ?').run(int(params.id, 'id')); return { ok: true }; }],
  ['POST', '/api/send', async ({ app, json }) => queueSend(app, await json())],
  ['GET', '/api/outbox', ({ app }) => ({ outbox: listOutbox(app) })],
  ['DELETE', '/api/outbox/:id', ({ app, params }) => cancelOutbox(app, params.id)],
  ['POST', '/api/outbox/:id/retry', ({ app, params }) => retryOutbox(app, params.id)],

  ['GET', '/api/contacts', ({ app, query }) => ({ contacts: suggestContacts(app.db, query.get('q'), query.get('limit')) })],
  ['GET', '/api/contacts/:email', ({ app, params }) => {
    const contact = contactCard(app, params.email);
    if (!contact) throw new HttpError(404, 'not_found', 'kişi yok');
    return { contact };
  }],
  ['POST', '/api/calendar/respond', async ({ app, json }) => respondInvite(app, await json())],
  ['GET', '/api/screener', ({ app }) => ({ senders: screenerList(app.db), blocked: app.db.prepare("SELECT email FROM contacts WHERE screen = 'blocked' ORDER BY email").all().map((r) => r.email) })],
  ['POST', '/api/screener', async ({ app, json }) => screenerDecide(app, await json())],
  ['POST', '/api/senders/images', async ({ app, json }) => setSenderImages(app, await json())],
  ['POST', '/api/unsubscribe', async ({ app, json }) => unsubscribe(app, await json())],

  ['GET', '/api/rules', ({ app }) => ({ rules: app.db.prepare('SELECT * FROM rules ORDER BY position, id').all().map(ruleView) })],
  ['POST', '/api/rules/preview', async ({ app, json }) => { const { ids, ...p } = rulePreview(app.db, checkedRule((await json()).rule)); return p; }],
  ['POST', '/api/rules', async ({ app, json }) => {
    const b = await json();
    const rule = checkedRule(b.rule);
    const { ids } = rulePreview(app.db, rule);
    const pos = (app.db.prepare('SELECT MAX(position) p FROM rules').get().p || 0) + 1;
    const id = Number(app.db.prepare('INSERT INTO rules (description, rule, created_at, position) VALUES (?,?,?,?)').run(String(b.description || '').slice(0, 300), JSON.stringify(rule), Date.now(), pos).lastInsertRowid);
    // Kullanıcı önizlemeyi onayladı: kural saklanır ve (apply_existing: false denmediyse) var olan postalara da uygulanır.
    const apply = b.apply_existing !== false;
    const undo_token = apply ? await applyRuleToExisting(app, rule, ids) : null;
    app.emit('mail', {});
    return { id, applied: apply ? ids.length : 0, undo_token };
  }],
  ['PATCH', '/api/rules/:id', async ({ app, params, json }) => {
    const id = int(params.id, 'id'), b = await json();
    if (!app.db.prepare('SELECT 1 FROM rules WHERE id = ?').get(id)) throw new HttpError(404, 'not_found', 'kural yok');
    if (b.rule !== undefined) app.db.prepare('UPDATE rules SET rule = ? WHERE id = ?').run(JSON.stringify(checkedRule(b.rule)), id);
    if (b.description !== undefined) app.db.prepare('UPDATE rules SET description = ? WHERE id = ?').run(String(b.description).slice(0, 300), id);
    if (b.enabled !== undefined) { if (typeof b.enabled !== 'boolean') throw new HttpError(400, 'bad_request', 'enabled true/false olmalı'); app.db.prepare('UPDATE rules SET enabled = ? WHERE id = ?').run(b.enabled ? 1 : 0, id); }
    return { rule: ruleView(app.db.prepare('SELECT * FROM rules WHERE id = ?').get(id)) };
  }],
  // Sıra: ilk eşleşen kuralın kategorisi geçerlidir; eylemler eşleşen tüm kurallardan toplanır.
  ['PUT', '/api/rules/order', async ({ app, json }) => {
    const ids = (await json()).ids, all = app.db.prepare('SELECT id FROM rules').all().map((r) => r.id);
    if (!Array.isArray(ids) || ids.length !== all.length || new Set(ids).size !== ids.length || ids.some((x) => !all.includes(x))) throw new HttpError(400, 'bad_request', 'ids tüm kural kimliklerini tam bir kez içermeli');
    tx(app.db, () => ids.forEach((id, i) => app.db.prepare('UPDATE rules SET position = ? WHERE id = ?').run(i + 1, id)));
    return { ok: true };
  }],
  ['DELETE', '/api/rules/:id', ({ app, params }) => { app.db.prepare('DELETE FROM rules WHERE id = ?').run(int(params.id, 'id')); return { ok: true }; }],
];
