// Şema göçü: v0.1 veritabanı veri kaybı olmadan v0.2'ye yükselir.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb, MIGRATIONS, migrate } from '../../src/db.js';
import { createApp } from '../../src/app.js';
import { listThreads, listFolders } from '../../src/store.js';

const V01 = fs.readFileSync(new URL('./fixtures/v01-schema.sql', import.meta.url), 'utf8');

function v01Db(dir) {
  const file = path.join(dir, 'kumru.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(V01);
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('password_hash', 'scrypt$uydurma$ozet');
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('language', '"tr"');
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('undo_send_seconds', '25');
  db.prepare(`INSERT INTO accounts (id, name, email, provider, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username, secret_enc, signature, created_at)
    VALUES (1, 'Ben', 'ben@example.com', 'other', 'imap.example.com', 993, 'tls', 'smtp.example.com', 465, 'tls', 'ben@example.com', 'x', 'Ben imza', 1)`).run();
  db.prepare("INSERT INTO folders (id, account_id, path, name, role) VALUES (1, 1, 'INBOX', 'INBOX', 'inbox')").run();
  db.prepare('INSERT INTO threads (id, account_id) VALUES (1, 1), (2, 1)').run();
  const ins = db.prepare("INSERT INTO messages (id, account_id, folder_id, uid, thread_id, msgid, subject, from_name, from_email, date, text, snoozed_until, category) VALUES (?, 1, 1, ?, ?, ?, ?, 'Ali', 'ali@example.net', ?, ?, ?, 'important')");
  ins.run(1, 10, 1, '<a@example.net>', 'Merhaba', 1000, 'Nasılsın?', null);
  ins.run(2, 11, 2, '<b@example.net>', 'Giriş', 2000, 'Doğrulama kodunuz: 482913', 99999999999999);
  for (const [id, s, b] of [[1, 'Merhaba', 'Nasılsın?'], [2, 'Giriş', 'Doğrulama kodunuz: 482913']]) db.prepare('INSERT INTO messages_fts (rowid, subject, sender, body) VALUES (?, ?, ?, ?)').run(id, s, 'Ali ali@example.net', b);
  db.prepare("INSERT INTO attachments (message_id, filename, mime, size, content) VALUES (1, 'a.txt', 'text/plain', 3, ?)").run(Buffer.from('abc'));
  db.prepare("INSERT INTO rules (id, description, rule, created_at) VALUES (7, 'ali önemli', ?, 5)").run(JSON.stringify({ match: { from: 'ali@example.net' }, category: 'important' }));
  db.prepare("INSERT INTO contacts (email, screen) VALUES ('kotu@example.org', 'blocked')").run();
  db.prepare("INSERT INTO drafts (account_id, data, updated_at) VALUES (1, '{\"subject\":\"taslak\"}', 3)").run();
  db.close();
  return file;
}

test('göç: v0.1 veritabanı veri kaybı olmadan yükselir', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-goc-'));
  try {
    const file = v01Db(dir);
    let db = openDb(file);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
    assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'password_hash'").get().value, 'scrypt$uydurma$ozet');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM messages').get().n, 2);
    assert.equal(db.prepare('SELECT snoozed_until s FROM messages WHERE id = 2').get().s, 99999999999999);
    assert.equal(db.prepare('SELECT otp FROM messages WHERE id = 2').get().otp, '482913', 'var olan postalarda kod geriye dönük algılanır');
    assert.equal(db.prepare('SELECT otp FROM messages WHERE id = 1').get().otp, null);
    assert.deepEqual({ ...db.prepare('SELECT position, enabled FROM rules WHERE id = 7').get() }, { position: 7, enabled: 1 });
    assert.equal(Buffer.from(db.prepare('SELECT content FROM attachments WHERE message_id = 1').get().content).toString(), 'abc');
    assert.equal(db.prepare('SELECT muted FROM threads WHERE id = 1').get().muted, 0);
    assert.equal(db.prepare("SELECT rowid FROM messages_fts WHERE messages_fts MATCH 'kodunuz'").get().rowid, 2);
    db.close();
    db = openDb(file); // ikinci açılış: göç yeniden çalışmaz, hata vermez
    assert.equal(db.prepare('SELECT COUNT(*) n FROM templates').get().n, 0);
    db.close();
    // Uygulama aynı klasörle açılır: ayarlar, parola özeti, hesap ve postalar yerinde.
    const app = await createApp({ dataDir: dir, quiet: true });
    assert.equal(app.settings.passwordHash(), 'scrypt$uydurma$ozet');
    assert.equal(app.settings.get().language, 'tr');
    assert.equal(app.settings.get().undo_send_seconds, 25);
    assert.equal(listThreads(app, { box: 'inbox' }).threads.length, 1);
    assert.equal(listThreads(app, { box: 'snoozed' }).threads.length, 1);
    assert.equal(listFolders(app).counts.drafts, 1);
    assert.equal(app.db.prepare('SELECT signature FROM accounts WHERE id = 1').get().signature, 'Ben imza');
    await app.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('göç: yarıda kalan adım geri alınır, sürüm artmaz', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(V01);
  db.exec('ALTER TABLE messages ADD COLUMN otp TEXT'); // adım 1 bu sütunu eklerken çakışır
  assert.throws(() => migrate(db));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM pragma_table_info('messages') WHERE name = 'gm_msgid'").get().n, 0, 'yarım değişiklik kalmaz');
});

test('göç: daha yeni sürümün veritabanı açılmaz (veri bozulmasın)', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
  assert.throws(() => migrate(db), /daha yeni/);
});
