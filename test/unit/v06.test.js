// v0.6 motor: arama süzgeçleri ve alaka sırası, silinen postanın geri gelmemesi, depolama, Okul sınıfı, özet dayanakları, AI anahtarları.
// Kanıt: ~/projeler/kumru-tasarim/yorumlar-2026-12-10.md (arama 41, senkron 26, depolama, AI zorla, yanlış özet).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeApp, serve } from './helpers.js';
import { createApp } from '../../src/app.js';
import { insertAccount } from '../../src/accounts.js';
import { listThreads, getThread, ingest } from '../../src/store.js';
import { parseQuery } from '../../src/search.js';
import { openDb, MIGRATIONS } from '../../src/db.js';
import { summarize, classifyMessages, ask, today, draftReply, translate } from '../../src/ai/index.js';
import { FakeImapServer, compose } from './fake-imap.js';

const subjects = (app, q, extra = {}) => listThreads(app, { box: 'all', q, ...extra }).threads.map((t) => t.subject);

test('arama: from/to/subject/has/is/in/before/after süzgeçleri, tam ifade, Türkçe ı/İ ve büyük harf eşdeğerliği', async () => {
  const { app, add } = await makeApp();
  const day = 86400e3, now = Date.now();
  await add({ from: 'İrem Işık <irem@okul.example.com>', to: 'ben@example.com, Çağla <cagla@example.net>', subject: 'IŞIK deneyi raporu', text: 'Çağrı yarın son ödeme günü dedi.', date: new Date(now - 60e3), attachments: [{ filename: 'r.pdf', content: 'x' }] });
  await add({ from: 'Can <can@example.net>', subject: 'Son gün ödeme', text: 'ödeme son değil', date: new Date(now - 3 * day), flags: ['\\Seen'] });
  await add({ from: 'Can <can@example.net>', subject: 'Eski posta', text: 'geçen ay', date: new Date(now - 40 * day) });
  const custom = Number(app.db.prepare('INSERT INTO folders (account_id, path, name, role) VALUES (1, ?, ?, NULL)').run('Okul/Duyurular', 'Duyurular').lastInsertRowid);
  app.db.prepare("UPDATE messages SET folder_id = ? WHERE subject = 'Eski posta'").run(custom);

  assert.deepEqual(subjects(app, 'from:İREM'), ['IŞIK deneyi raporu']);
  assert.deepEqual(subjects(app, 'from:ırem'), ['IŞIK deneyi raporu']);
  assert.deepEqual(subjects(app, 'to:ÇAĞLA'), ['IŞIK deneyi raporu']);
  assert.deepEqual(subjects(app, 'subject:ışık'), ['IŞIK deneyi raporu']);
  assert.deepEqual(subjects(app, 'isik'), ['IŞIK deneyi raporu'], 'ı -> i katlaması FTS dizininde');
  assert.deepEqual(subjects(app, 'CAGRI'), ['IŞIK deneyi raporu']);
  assert.deepEqual(subjects(app, 'has:attachment'), ['IŞIK deneyi raporu']);
  assert.deepEqual(subjects(app, 'is:unread can'), ['Eski posta']);
  assert.deepEqual(subjects(app, 'in:"okul/duyurular"'), ['Eski posta']);
  assert.deepEqual(subjects(app, 'in:Duyurular'), ['Eski posta']);
  assert.deepEqual(subjects(app, 'after:bugün'), ['IŞIK deneyi raporu']);
  assert.deepEqual(subjects(app, 'after:hafta').sort(), ['IŞIK deneyi raporu', 'Son gün ödeme']);
  assert.deepEqual(subjects(app, 'before:hafta'), ['Eski posta']);
  assert.deepEqual(subjects(app, 'after:dün before:bugün'), []);
  // Tırnaklı ifade sözcük sırasıyla birebir aranır; tırnaksız sözcükler her yerde.
  assert.deepEqual(subjects(app, '"son ödeme"'), ['IŞIK deneyi raporu']);
  assert.deepEqual(subjects(app, 'son ödeme').sort(), ['IŞIK deneyi raporu', 'Son gün ödeme']);
  // Göreli gün: yerel gün başı
  const p = parseQuery('after:bugün before:dün', now);
  const d0 = new Date(now); d0.setHours(0, 0, 0, 0);
  assert.deepEqual(p.params, [d0.getTime(), d0.getTime() - day]);
  assert.deepEqual(p.filters, [{ key: 'after', value: 'bugün' }, { key: 'before', value: 'dün' }]);
  await app.close();
});

test('arama: göreli gün yaz saati geçişinde de takvim günüyle hesaplanır (dün = önceki günün yerel gece yarısı)', () => {
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin'; // 2026-03-29 03:00'te yaz saatine geçer (o gün 23 saat)
  try {
    const now = new Date(2026, 2, 30, 12).getTime();
    assert.deepEqual(parseQuery('after:dün before:hafta', now).params, [new Date(2026, 2, 29).getTime(), new Date(2026, 2, 23).getTime()]);
    const fall = new Date(2026, 9, 26, 12).getTime(); // 2026-10-25 kış saatine dönüş (o gün 25 saat)
    assert.deepEqual(parseQuery('after:dün', fall).params, [new Date(2026, 9, 25).getTime()]);
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});

test('arama: yeni gelen posta FTS dizinine anında girer; /api/search süzgeçleri ve alaka sırası döner', async () => {
  const { app, add } = await makeApp();
  await add({ subject: 'Haftalık özet', text: 'kapadokya kapadokya kapadokya gezisi', date: new Date(Date.now() - 5000) });
  await add({ subject: 'Kapadokya gezisi', text: 'program ekte', date: new Date(Date.now() - 9000) });
  await add({ subject: 'Başka', text: 'yalnız bir kez kapadokya geçer', date: new Date(Date.now() - 1000) });
  const s = await serve(app);
  try {
    assert.deepEqual((await s.get('/api/search?q=balon')).json.threads, []);
    await add({ subject: 'Balon turu', text: 'yarın sabah' }); // eşitlemeyle gelen postanın yolu: ingest
    const r = await s.get('/api/search?q=balon%20is%3Aunread');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.threads.map((t) => t.subject), ['Balon turu']);
    assert.deepEqual(r.json.filters, [{ key: 'is', value: 'unread' }]);
    assert.deepEqual(r.json.terms, ['balon']);
    assert.equal(r.json.sort, 'date');
    const byDate = (await s.get('/api/search?q=kapadokya')).json.threads.map((t) => t.subject);
    assert.deepEqual(byDate, ['Başka', 'Haftalık özet', 'Kapadokya gezisi']);
    const rel = await s.get('/api/search?q=kapadokya&sort=relevance&limit=2');
    assert.equal(rel.json.sort, 'relevance');
    assert.equal(rel.json.threads[0].subject, 'Kapadokya gezisi', 'konudaki eşleşme ağır basar');
    assert.equal(rel.json.next_cursor, 'r2');
    const rest = await s.get(`/api/search?q=kapadokya&sort=relevance&limit=2&cursor=${rel.json.next_cursor}`);
    assert.equal(rest.json.threads.length, 1);
    assert.equal(rest.json.next_cursor, null);
    assert.equal(new Set([...rel.json.threads, ...rest.json.threads].map((t) => t.id)).size, 3);
    assert.equal((await s.get('/api/search?q=x&sort=yanlis')).status, 400);
    assert.equal((await s.get('/api/search?q=has%3Aattachment&sort=relevance')).json.sort, 'date', 'metin yoksa tarih sırası');
  } finally { await s.close(); }
});

test('göç 4: eski arama dizini ı/İ katlamasıyla yeniden kurulur', async () => {
  // Göç 4'ten önceki şema: katlamasız FTS satırı yazılır, sürüm geri alınır, yeniden açılınca göç dizini kurar.
  const v3 = 3;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-g4-'));
  const file = path.join(dir, 'k.db');
  const a = openDb(file);
  a.exec(`INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username, secret_enc, created_at)
    VALUES (1, 'B', 'b@example.com', 'other', 'h', 993, 'tls', 'h', 465, 'tls', 'b', 'x', 0);
    INSERT INTO folders (id, account_id, path, name, role) VALUES (1, 1, 'INBOX', 'INBOX', 'inbox');
    INSERT INTO threads (id, account_id) VALUES (1, 1);
    INSERT INTO messages (id, account_id, folder_id, uid, thread_id, subject, from_name, from_email, date, text) VALUES (1, 1, 1, 1, 1, 'Çağrı', 'Işıl', 'isil@example.net', 0, 'ılık su');
    DELETE FROM messages_fts; INSERT INTO messages_fts (rowid, subject, sender, body) VALUES (1, 'Çağrı', 'Işıl isil@example.net', 'ılık su');
    DROP TABLE moved_no_uid; PRAGMA user_version = ${v3};`);
  assert.equal(a.prepare("SELECT COUNT(*) n FROM messages_fts WHERE messages_fts MATCH '\"ilik\"*'").get().n, 0, 'eski dizin ı içerir');
  a.close();
  const b = openDb(file);
  assert.equal(b.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  for (const q of ['"ilik"*', '"cagri"*', '"isil"*']) assert.equal(b.prepare('SELECT COUNT(*) n FROM messages_fts WHERE messages_fts MATCH ?').get(q).n, 1, q);
  b.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('senkron: başka istemcide \\Deleted işaretlenen (EXPUNGE edilmemiş) posta yerelden kalkar ve bir daha inmez', async () => {
  const server = new FakeImapServer({ gmail: false, boxes: [{ path: 'INBOX', name: 'INBOX', label: 'INBOX' }, { path: 'Trash', name: 'Trash', specialUse: '\\Trash', label: 'Trash' }] });
  await server.deliver({ subject: 'Kalacak' });
  const gone = await server.deliver({ subject: 'Silinecek' });
  await server.deliver({ subject: 'Zaten silinmiş' }, { flags: ['\\Deleted'] });
  const app = await createApp({ quiet: true, imapClient: () => server.client(), retryMs: 15 });
  const id = insertAccount(app, { name: 'Ben', email: 'ben@example.com', provider: 'other', imap_host: 'imap.example.com', imap_port: 993, imap_security: 'tls',
    smtp_host: 'smtp.example.com', smtp_port: 465, smtp_security: 'tls', username: 'ben@example.com', password: 'gizli' });
  const b = app.backend(id);
  b.stopped = false;
  const local = () => app.db.prepare('SELECT subject FROM messages ORDER BY subject').all().map((r) => r.subject);
  await b.syncAll();
  assert.deepEqual(local(), ['Kalacak', 'Silinecek']);
  gone.flags.add('\\Deleted'); // sunucuda gecikmeli silme: işaret var, EXPUNGE yok
  await b.syncAll();
  assert.deepEqual(local(), ['Kalacak']);
  await b.syncAll();
  assert.deepEqual(local(), ['Kalacak'], 'sonraki eşitlemede geri gelmez');
  // Yerelde silinen (çöpe taşınan) posta da gelen kutusuna geri dönmez.
  const kalacak = app.db.prepare("SELECT id FROM messages WHERE subject = 'Kalacak'").get().id;
  const { applyAction } = await import('../../src/mail.js');
  await applyAction(app, { action: 'trash', message_ids: [kalacak] });
  await b.syncAll();
  await b.syncAll();
  assert.deepEqual(app.db.prepare('SELECT m.subject, f.role FROM messages m JOIN folders f ON f.id = m.folder_id').all().map((r) => `${r.subject}:${r.role}`), ['Kalacak:trash']);
  await app.close();
});

test('depolama: boyutlar; temizlik yalnız yeniden indirilebilir ekleri ve önbelleği siler, posta silinmez; saklama süresi ayarı', async () => {
  const { app, add } = await makeApp();
  const day = 86400e3;
  const old = await add({ subject: 'Eski ekli', date: new Date(Date.now() - 40 * day), attachments: [{ filename: 'a.pdf', content: Buffer.alloc(5000, 1) }] });
  const fresh = await add({ subject: 'Yeni ekli', attachments: [{ filename: 'b.pdf', content: Buffer.alloc(3000, 2) }] });
  const local = await add({ subject: 'Parçasız', date: new Date(Date.now() - 40 * day), attachments: [{ filename: 'c.pdf', content: Buffer.alloc(1000, 3) }] });
  // Tembel indirilip açılmış ekler parça numarası taşır; yalnız onlar sunucudan yeniden çekilebilir.
  app.db.prepare("UPDATE attachments SET part = '2' WHERE message_id IN (?, ?)").run(old, fresh);
  const s = await serve(app);
  try {
    const st = (await s.get('/api/storage')).json;
    assert.ok(st.database > 0);
    assert.equal(st.attachments, 9000);
    assert.equal(st.attachments_removable, 8000);
    assert.equal(st.cache, 0);
    assert.equal((await s.post('/api/storage/clear', {})).status, 400);
    assert.equal((await s.post('/api/storage/clear', { attachments_older_than_days: -1 })).status, 400);
    const r = await s.post('/api/storage/clear', { cache: true, attachments_older_than_days: 30 });
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.attachments_cleared, r.json.attachment_bytes], [1, 5000]);
    assert.equal(r.json.storage.attachments, 4000);
    assert.equal(app.db.prepare('SELECT COUNT(*) n FROM messages').get().n, 3, 'posta silinmez');
    const t = getThread(app, app.db.prepare('SELECT thread_id t FROM messages WHERE id = ?').get(old).t);
    assert.equal(t.messages[0].attachments[0].state, 'remote', 'açılınca yeniden indirilir');
    assert.equal(app.db.prepare('SELECT content IS NOT NULL k FROM attachments WHERE message_id = ?').get(local).k, 1, 'parçasız ek korunur');
    // Ayar: saklama süresi, zamanlayıcı saatte bir uygular.
    assert.equal((await s.req('PATCH', '/api/settings', { attachment_keep_days: 9999 })).status, 400);
    assert.equal((await s.req('PATCH', '/api/settings', { attachment_keep_days: 0 })).json.attachment_keep_days, 0);
    app.db.prepare("UPDATE messages SET date = ? WHERE id = ?").run(Date.now() - 10 * day, fresh);
    app.settings.patch({ attachment_keep_days: 7 });
    await app.tick();
    assert.equal(app.db.prepare('SELECT content IS NULL k FROM attachments WHERE message_id = ?').get(fresh).k, 1);
  } finally { await s.close(); }
});

test('Okul: ayardaki alan adları ve duyuru kalıbı Okul sekmesine; ayar eklenince eski postalar taşınır; uzun okul postası otomatik özet bayrağı', async () => {
  const { app, add, msg } = await makeApp();
  const before = await add({ from: 'Müdürlük <mudur@okul.example.com>', subject: 'Gezi', text: 'Kısa' });
  assert.equal(msg(before).category, 'important');
  assert.equal(msg(await add({ from: 'Sistem <bildirim@example.org>', subject: 'e-Okul: not girişi' })).category, 'school');
  assert.throws(() => app.settings.patch({ school_domains: ['okul .example'] }), { code: 'bad_request' });
  assert.throws(() => app.settings.patch({ school_domains: 'okul.example.com' }), { code: 'bad_request' });
  assert.deepEqual(app.settings.patch({ school_domains: ['@OKUL.example.com'] }).school_domains, ['okul.example.com']);
  assert.equal(msg(before).category, 'school', 'var olan posta Okul sekmesine geçer');
  const long = await add({ from: 'Öğretmen <ogretmen@sinif.okul.example.com>', subject: 'Dönem planı', text: 'Ders planı ayrıntıları. '.repeat(80) });
  assert.equal(msg(long).category, 'school');
  assert.equal(getThread(app, msg(long).thread_id).auto_summary, false, 'AI ayarlı değilse bayrak yok');
  app.settings.patch({ ai_provider: 'mock' });
  assert.equal(getThread(app, msg(long).thread_id).auto_summary, true);
  assert.equal(getThread(app, msg(before).thread_id).auto_summary, false, 'kısa posta');
  app.settings.patch({ ai_features: { auto_summary: false } });
  assert.equal(getThread(app, msg(long).thread_id).auto_summary, false);
  const s = await serve(app);
  try {
    const f = (await s.get('/api/folders')).json.counts.inbox;
    assert.equal(f.school, 3);
    assert.deepEqual((await s.get('/api/threads?tab=school')).json.threads.length, 3);
  } finally { await s.close(); }
});

test('hesap: Microsoft 365 ve .edu/.k12 hesaplarında okul alanı önerilir', async () => {
  const { schoolSuggestion } = await import('../../src/accounts.js');
  assert.equal(schoolSuggestion({ email: 'ogr@okul.example.com', provider: 'microsoft365' }), 'okul.example.com');
  assert.equal(schoolSuggestion({ email: 'a@uni.edu.tr', provider: 'other' }), 'uni.edu.tr');
  assert.equal(schoolSuggestion({ email: 'a@lise.k12.tr', provider: 'other' }), 'lise.k12.tr');
  assert.equal(schoolSuggestion({ email: 'a@gmail.example.com', provider: 'gmail' }), null);
  assert.equal(schoolSuggestion({ email: 'a@education.example.com', provider: 'other' }), null);
});

test('özet: her madde postadaki birebir alıntıya bağlanır; postada olmayan alıntı atılır; sahte sağlayıcı da üretir', async () => {
  const replies = [];
  const provider = { local: false, requests: [], async complete(req) { this.requests.push(req); return replies.shift(); }, async test() { return { ok: true }; } };
  const { app, add, msg } = await makeApp({ aiProvider: provider });
  app.settings.patch({ ai_provider: 'mock' });
  const id = await add({ subject: 'Gezi', text: 'Merhaba,\nKapora cumaya kadar\n  gönderilmeli. Kişi başı 1.000 TL.' });
  replies.push(JSON.stringify({ points: ['Kapora cumaya kadar.', 'Uydurma madde.'], asked_of_you: '', sources: [{ point: 1, quote: 'Kapora cumaya kadar gönderilmeli.' }, { point: 2, quote: 'Bu cümle postada yok.' }, { point: 9, quote: 'Kişi başı 1.000 TL.' }] }));
  const out = await summarize(app, { thread_id: msg(id).thread_id });
  assert.deepEqual(out.sources, [{ point: 1, message_id: id, quote: 'Kapora cumaya kadar\n  gönderilmeli.', offset: 9 }]);
  assert.equal(msg(id).text.slice(9, 9 + out.sources[0].quote.length), out.sources[0].quote);
  assert.match(provider.requests[0].system, /copied character for character/);
  assert.match(provider.requests[0].system, /do not write that point/);

  const demo = await createApp({ quiet: true, demo: true });
  demo.settings.patch({ ai_provider: 'mock' });
  const tid = demo.db.prepare("SELECT thread_id t FROM messages WHERE subject LIKE '%Kapadokya%' LIMIT 1").get().t;
  const d = await summarize(demo, { thread_id: tid });
  assert.ok(d.sources.length >= 1);
  for (const src of d.sources) {
    const text = demo.db.prepare('SELECT text FROM messages WHERE id = ?').get(src.message_id).text;
    assert.equal(text.slice(src.offset, src.offset + src.quote.length), src.quote);
  }
  await demo.close();
});

test('AI anahtarları: ana anahtar kapalıyken hiçbir özellik (ve otomatik sınıflandırma) istek yapmaz; durum configured:false', async () => {
  const provider = { local: false, requests: [], async complete(req) { this.requests.push(req); return '{}'; }, async test() { return { ok: true }; } };
  const { app, add, msg } = await makeApp({ aiProvider: provider });
  app.settings.patch({ ai_provider: 'mock', ai_features: { classify: true }, ai_enabled: false });
  const m = await add({ subject: 'Soru', text: 'Akşam uygun musun?' });
  const tid = msg(m).thread_id;
  for (const call of [() => summarize(app, { thread_id: tid }), () => classifyMessages(app, {}), () => ask(app, { question: 'akşam ne var' }), () => today(app, {}),
    () => draftReply(app, { message_id: m, intent: 'accept' }), () => translate(app, { message_id: m })]) {
    await assert.rejects(call(), { code: 'ai_feature_disabled' });
  }
  app.emit('mail', {});
  await new Promise((r) => setTimeout(r, 2200)); // otomatik sınıflandırma gecikmesi
  assert.equal(provider.requests.length, 0);
  const s = await serve(app);
  try {
    const st = (await s.get('/api/ai/status')).json;
    assert.equal(st.configured, false);
    assert.equal(st.enabled, false);
    assert.ok(Object.values(st.features).every((v) => v === false));
    assert.equal((await s.post('/api/ai/summary', { thread_id: tid })).status, 403);
    const set = (await s.get('/api/settings')).json;
    assert.deepEqual(Object.keys(set.ai_features).sort(), ['ask', 'auto_summary', 'classify', 'draft', 'rewrite', 'rules', 'summary', 'today', 'translate']);
    assert.equal((await s.req('PATCH', '/api/settings', { ai_enabled: 'evet' })).status, 400);
    await s.req('PATCH', '/api/settings', { ai_enabled: true, ai_features: { translate: false } });
    assert.equal((await s.post('/api/ai/translate', { message_id: m })).json.error.code, 'ai_feature_disabled');
    assert.equal(provider.requests.length, 0, 'kapalı tek özellik de istek yapmaz');
  } finally { await s.close(); }
});

test('AI ana anahtarı kapalıyken sağlayıcıya hiç ağ isteği gitmez: bağlantı sınama, model listesi, OpenRouter anahtar takası', async () => {
  const urls = [];
  const fetch = async (url) => { urls.push(String(url)); return new Response('{"models":[],"data":[]}', { status: 200, headers: { 'content-type': 'application/json' } }); };
  const { app } = await makeApp({ fetch });
  app.settings.patch({ ai_provider: 'ollama', ai_base_url: 'http://127.0.0.1:11434', ai_model: 'm1', ai_enabled: false });
  const s = await serve(app);
  try {
    const t = (await s.post('/api/ai/test', {})).json;
    assert.deepEqual([t.ok, t.error?.code], [false, 'ai_feature_disabled']);
    const ml = await s.get('/api/ai/models?provider=openrouter');
    assert.deepEqual([ml.status, ml.json.models, ml.json.manual], [200, [], true]);
    const ex = await s.post('/api/ai/openrouter/exchange', { code: 'k', code_verifier: 'v' });
    assert.deepEqual([ex.status, ex.json.error?.code], [403, 'ai_feature_disabled']);
    assert.deepEqual(urls, []);
    await s.req('PATCH', '/api/settings', { ai_enabled: true });
    await s.post('/api/ai/test', {});
    assert.equal(urls.length, 1, 'açıkken sınama sağlayıcıya gider');
  } finally { await s.close(); }
});

test('eylem sırası hesap başınadır: bir hesaptaki yavaş taşıma başka hesabın eylemini bekletmez', async () => {
  const { app, backend, add } = await makeApp();
  const { ingest: put } = await import('../../src/store.js');
  const b = insertAccount(app, { name: 'İş', email: 'is@example.com', provider: 'other', imap_host: 'imap.example.com', imap_port: 993, imap_security: 'tls',
    smtp_host: 'smtp.example.com', smtp_port: 465, smtp_security: 'tls', username: 'is@example.com', password: 'gizli' });
  const fb = {};
  for (const role of ['inbox', 'archive']) fb[role] = Number(app.db.prepare('INSERT INTO folders (account_id, path, name, role) VALUES (?,?,?,?)').run(b, role, role, role).lastInsertRowid);
  const slow = await add({ subject: 'Yavaş hesap' });
  const other = await put(app, { accountId: b, folderId: fb.inbox, uid: 1, raw: await compose({ subject: 'Diğer hesap' }) });
  let release;
  const gate = new Promise((r) => { release = r; });
  backend.move = async (folder) => { if (folder.account_id !== b) await gate; return new Map(); };
  const { applyAction } = await import('../../src/mail.js');
  const first = applyAction(app, { action: 'archive', message_ids: [slow] });
  const second = await Promise.race([applyAction(app, { action: 'archive', message_ids: [other] }).then(() => 'bitti'), new Promise((r) => setTimeout(() => r('bekledi'), 1000))]);
  release();
  await first;
  assert.equal(second, 'bitti');
  await app.close();
});

// Test mühendisi bulgusu (Rust kenar_greenmail_dusen): aynı postaya aynı anda arşiv + çöp; sunucuda tek kopya kalırken
// yerelde uid'siz bayat kopya kalıyordu. Eylemler sıraya girer; tam eşitleme uid'siz bayat kopyayı uzlaştırır.
test('aynı postaya eşzamanlı arşiv + çöp: yerelde ve sunucuda tek kopya, aynı klasör', async () => {
  const server = new FakeImapServer({ gmail: false, boxes: [{ path: 'INBOX', name: 'INBOX', label: 'INBOX' }, { path: 'Archive', name: 'Archive', specialUse: '\\Archive', label: 'Archive' },
    { path: 'Trash', name: 'Trash', specialUse: '\\Trash', label: 'Trash' }] });
  await server.deliver({ subject: 'Eşzamanlı taşıma' });
  const app = await createApp({ quiet: true, imapClient: () => server.client(), retryMs: 15 });
  const id = insertAccount(app, { name: 'Ben', email: 'ben@example.com', provider: 'other', imap_host: 'imap.example.com', imap_port: 993, imap_security: 'tls',
    smtp_host: 'smtp.example.com', smtp_port: 465, smtp_security: 'tls', username: 'ben@example.com', password: 'gizli' });
  const b = app.backend(id);
  b.stopped = false;
  await b.syncAll();
  const mid = app.db.prepare('SELECT id FROM messages').get().id;
  const { applyAction } = await import('../../src/mail.js');
  const r = await Promise.allSettled([applyAction(app, { action: 'archive', message_ids: [mid] }), applyAction(app, { action: 'trash', message_ids: [mid] })]);
  assert.ok(r.every((x) => x.status === 'fulfilled'), JSON.stringify(r.map((x) => x.reason?.message)));
  await b.syncAll();
  const rows = app.db.prepare('SELECT m.uid, f.path FROM messages m JOIN folders f ON f.id = m.folder_id').all();
  const onServer = server.msgs.filter((m) => [...m.labels].length).map((m) => [...m.labels]).flat();
  assert.equal(rows.length, 1, JSON.stringify(rows));
  assert.ok(rows[0].uid != null);
  assert.deepEqual(onServer, [rows[0].path]);
  await app.close();
});

test('uzlaştırma: uid\'siz taşıma kanıtı veritabanında kalır; yeniden başlatmadan sonra da bayat kopya silinir, kanıt temizlenir', async () => {
  const server = new FakeImapServer({ gmail: false, boxes: [{ path: 'INBOX', name: 'INBOX', label: 'INBOX' }, { path: 'Archive', name: 'Archive', specialUse: '\\Archive', label: 'Archive' },
    { path: 'Trash', name: 'Trash', specialUse: '\\Trash', label: 'Trash' }] });
  await server.deliver({ subject: 'Yeniden başlatma' });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-kanit-'));
  try {
    // Sunucu taşımada uid vermiyor (UIDPLUS yanıtı yok): arşiv + çöp sonrası yerelde Çöp'te uid'siz kopya, sunucuda Arşiv'de tek kopya.
    const noUid = () => { const c = server.client(); const mv = c.messageMove.bind(c); c.messageMove = async (r, d) => ({ ...(await mv(r, d)), uidMap: new Map() }); return c; };
    let app = await createApp({ dataDir, quiet: true, imapClient: noUid, retryMs: 15 });
    const id = insertAccount(app, { name: 'Ben', email: 'ben@example.com', provider: 'other', imap_host: 'imap.example.com', imap_port: 993, imap_security: 'tls',
      smtp_host: 'smtp.example.com', smtp_port: 465, smtp_security: 'tls', username: 'ben@example.com', password: 'gizli' });
    let b = app.backend(id);
    b.stopped = false;
    await b.syncAll();
    const mid = app.db.prepare('SELECT id FROM messages').get().id;
    const { applyAction } = await import('../../src/mail.js');
    await applyAction(app, { action: 'archive', message_ids: [mid] });
    await applyAction(app, { action: 'trash', message_ids: [mid] });
    assert.equal(app.db.prepare('SELECT uid FROM messages WHERE id = ?').get(mid).uid, null);
    await app.close();
    app = await createApp({ dataDir, quiet: true, imapClient: () => server.client(), retryMs: 15 });
    b = app.backend(id);
    b.stopped = false;
    await b.syncAll();
    const rows = app.db.prepare('SELECT m.uid FROM messages m').all();
    assert.equal(rows.length, 1, JSON.stringify(rows));
    assert.ok(rows[0].uid != null);
    assert.equal(app.db.prepare('SELECT COUNT(*) n FROM moved_no_uid').get().n, 0);
    await app.close();
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test('uzlaştırma: taşıma kanıtı olmayan uid\'siz kopya silinmez (kendine gönderilen posta: Gönderilenler uid\'siz + Gelen kutusu)', async () => {
  const server = new FakeImapServer({ gmail: false, boxes: [{ path: 'INBOX', name: 'INBOX', label: 'INBOX' }, { path: 'Sent', name: 'Sent', specialUse: '\\Sent', label: 'Sent' }] });
  const app = await createApp({ quiet: true, imapClient: () => server.client(), retryMs: 15 });
  const id = insertAccount(app, { name: 'Ben', email: 'ben@example.com', provider: 'other', imap_host: 'imap.example.com', imap_port: 993, imap_security: 'tls',
    smtp_host: 'smtp.example.com', smtp_port: 465, smtp_security: 'tls', username: 'ben@example.com', password: 'gizli' });
  const b = app.backend(id);
  b.stopped = false;
  await b.syncAll();
  // Gönderilenler eşitlenmiyor; APPEND uid vermedi (processOutbox uid'siz yazar). Aynı posta kendimize de geldi.
  const sent = app.db.prepare("SELECT * FROM folders WHERE path = 'Sent'").get();
  app.db.prepare('UPDATE folders SET synced = 0 WHERE id = ?').run(sent.id);
  const raw = await compose({ subject: 'Kendime not', from: 'ben@example.com', messageId: '<kendime@example.com>' });
  await ingest(app, { accountId: id, folderId: sent.id, uid: null, raw, flags: new Set(['\\Seen']) });
  await server.deliver(raw);
  await b.syncAll();
  const rows = app.db.prepare('SELECT f.path, m.uid FROM messages m JOIN folders f ON f.id = m.folder_id ORDER BY f.path').all().map((r) => [r.path, r.uid != null]);
  assert.deepEqual(rows, [['INBOX', true], ['Sent', false]]);
  await app.close();
});
