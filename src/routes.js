// AI dışındaki tüm API uç noktaları. Sözleşme: docs/API.md
import { HttpError } from './http-error.js';
import { PROVIDERS, UNSUPPORTED } from './providers.js';
import { listAccounts, testAccount, addAccount, updateAccount, deleteAccount } from './accounts.js';
import { listThreads, getThread, listFolders, suggestContacts } from './store.js';
import { applyAction, undo, snooze, screenerList, screenerDecide, setSenderImages, unsubscribe, loadAttachment, categorize, applyRuleToExisting } from './mail.js';
import { queueSend, listOutbox, cancelOutbox, retryOutbox, saveDraft, listDrafts, saveUpload, composePrefill } from './outbox.js';
import { CATEGORIES, ruleMatches, validateRule } from './classify.js';
import { tx } from './db.js';

const int = (v, name) => { const n = Number(v); if (!Number.isSafeInteger(n)) throw new HttpError(400, 'bad_request', `${name} sayı olmalı`); return n; };

export function rulePreview(db, rule) {
  const hits = db.prepare('SELECT id, thread_id, from_name, from_email, subject, text, date FROM messages ORDER BY date DESC').all().filter((m) => ruleMatches(rule, m));
  return { count: hits.length, samples: hits.slice(0, 5).map((m) => ({ message_id: m.id, thread_id: m.thread_id, from: { name: m.from_name, email: m.from_email }, subject: m.subject, date: m.date })), ids: hits.map((m) => m.id) };
}
function checkedRule(rule) {
  const err = validateRule(rule);
  if (err) throw new HttpError(400, 'bad_rule', err);
  return { match: rule.match, category: rule.category };
}

// İndirilen her şey (ek, .eml) "attachment" olarak ve tür koklanmadan gider.
export function download(filename, body) {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return { __raw: true, body, headers: {
    'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Content-Security-Policy': "default-src 'none'; sandbox" } };
}

export const routes = [
  ['GET', '/api/providers', () => ({ providers: PROVIDERS, unsupported: UNSUPPORTED })],
  ['GET', '/api/settings', ({ app }) => app.settings.public()],
  ['PATCH', '/api/settings', async ({ app, json }) => { const s = app.settings.patch(await json()); app.emit('settings', {}); return s; }],

  ['GET', '/api/accounts', ({ app }) => ({ accounts: listAccounts(app) })],
  ['POST', '/api/accounts/test', async ({ app, json }) => testAccount(app, await json())],
  ['POST', '/api/accounts', async ({ app, json }) => ({ account: await addAccount(app, await json()) })],
  ['PATCH', '/api/accounts/:id', async ({ app, params, json }) => ({ account: updateAccount(app, params.id, await json()) })],
  ['DELETE', '/api/accounts/:id', ({ app, params }) => deleteAccount(app, params.id)],
  ['POST', '/api/accounts/:id/sync', ({ app, params }) => {
    if (!app.db.prepare('SELECT 1 FROM accounts WHERE id = ?').get(int(params.id, 'id'))) throw new HttpError(404, 'not_found', 'hesap yok');
    app.backend(Number(params.id)).syncAll()?.catch(() => {}); // sonuç SSE "sync" olayıyla gelir
    return { ok: true };
  }],

  ['GET', '/api/folders', ({ app }) => listFolders(app)],
  ['POST', '/api/folders/:id/older', async ({ app, params, json }) => {
    const f = app.db.prepare('SELECT * FROM folders WHERE id = ?').get(int(params.id, 'id'));
    if (!f) throw new HttpError(404, 'not_found', 'klasör yok');
    const count = Math.min(Math.max(Number((await json()).count) || app.settings.get().sync_limit, 1), 2000);
    return { loaded: await app.backend(f.account_id).loadOlder(f, count) };
  }],

  ['GET', '/api/threads', ({ app, query }) => listThreads(app, Object.fromEntries(query))],
  ['GET', '/api/threads/:id', ({ app, params, query, origin }) => {
    const t = getThread(app, int(params.id, 'id'), { remote: query.get('images') === '1', origin });
    if (!t) throw new HttpError(404, 'not_found', 'konuşma yok');
    return t;
  }],
  ['POST', '/api/actions', async ({ app, json }) => applyAction(app, await json())],
  ['POST', '/api/undo', async ({ app, json }) => undo(app, String((await json()).token || ''))],
  ['POST', '/api/snooze', async ({ app, json }) => snooze(app, await json())],
  ['POST', '/api/categorize', async ({ app, json }) => {
    const { thread_ids, category } = await json();
    if (!CATEGORIES.includes(category)) throw new HttpError(400, 'bad_request', `category şunlardan biri olmalı: ${CATEGORIES.join(', ')}`);
    if (!Array.isArray(thread_ids) || !thread_ids.length) throw new HttpError(400, 'bad_request', 'thread_ids gerekli');
    tx(app.db, () => { for (const t of thread_ids) app.db.prepare("UPDATE messages SET category = ?, category_source = 'user' WHERE thread_id = ?").run(category, int(t, 'thread_id')); });
    app.emit('mail', { thread_ids: thread_ids.map(Number) });
    return { ok: true };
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
  ['GET', '/api/screener', ({ app }) => ({ senders: screenerList(app.db), blocked: app.db.prepare("SELECT email FROM contacts WHERE screen = 'blocked' ORDER BY email").all().map((r) => r.email) })],
  ['POST', '/api/screener', async ({ app, json }) => screenerDecide(app, await json())],
  ['POST', '/api/senders/images', async ({ app, json }) => setSenderImages(app, await json())],
  ['POST', '/api/unsubscribe', async ({ app, json }) => unsubscribe(app, await json())],

  ['GET', '/api/rules', ({ app }) => ({ rules: app.db.prepare('SELECT * FROM rules ORDER BY id').all().map((r) => ({ id: r.id, description: r.description, created_at: r.created_at, ...JSON.parse(r.rule) })) })],
  ['POST', '/api/rules/preview', async ({ app, json }) => { const { ids, ...p } = rulePreview(app.db, checkedRule((await json()).rule)); return p; }],
  ['POST', '/api/rules', async ({ app, json }) => {
    const b = await json();
    const rule = checkedRule(b.rule);
    const { ids } = rulePreview(app.db, rule);
    const id = tx(app.db, () => {
      // Kullanıcı önizlemeyi onayladı: kural hem saklanır hem var olan postalara uygulanır.
      for (const mid of ids) app.db.prepare("UPDATE messages SET category = ?, category_source = 'user_rule' WHERE id = ?").run(rule.category, mid);
      return Number(app.db.prepare('INSERT INTO rules (description, rule, created_at) VALUES (?,?,?)').run(String(b.description || '').slice(0, 300), JSON.stringify(rule), Date.now()).lastInsertRowid);
    });
    app.emit('mail', {});
    return { id, applied: ids.length };
  }],
  ['DELETE', '/api/rules/:id', ({ app, params }) => { app.db.prepare('DELETE FROM rules WHERE id = ?').run(int(params.id, 'id')); return { ok: true }; }],
];
