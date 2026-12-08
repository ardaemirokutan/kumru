// Çapraz uyum: Node motorunun eşitlediği veri klasörünü Rust motoru açıp sürdürür, sonra yine Node; ve tersi (Rust -> Node -> Rust).
// Aynı GreenMail hesabı, aynı --data klasörü, yalnız HTTP API. Docker'da GreenMail ister; kap iş bitince silinir.
// Kullanım (depo kökünden, `cargo build --release` sonrası): node core/tools/cross.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const NAME = `kumru-cross-${process.pid}`;
const ENGINES = { node: [process.execPath, [path.join(ROOT, 'bin/kumru.js')]], rust: [process.env.KUMRU_RUST_BIN || path.join(ROOT, 'core/target/release/kumru'), ['--web', path.join(ROOT, 'web')]] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
async function until(what, fn, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`zaman aşımı: ${what}`); await sleep(250); }
}

let smtpPort, imapPort;
const imapAs = async (user, pass) => { const c = new ImapFlow({ host: '127.0.0.1', port: imapPort, secure: false, doSTARTTLS: false, auth: { user, pass }, logger: false }); await c.connect(); return c; };
const deliver = (subject, text) => nodemailer.createTransport({ host: '127.0.0.1', port: smtpPort, secure: false, ignoreTLS: true, auth: { user: 'ali', pass: 'sifre456' } })
  .sendMail({ from: 'Ali Veli <ali@example.com>', to: 'ben@example.com', subject, text });
/** Sunucudaki durum: klasör yolu -> konu -> bayraklar. */
async function server(user = 'ben', pass = 'sifre123') {
  const c = await imapAs(user, pass), out = {};
  try {
    for (const b of await c.list()) {
      const lock = await c.getMailboxLock(b.path);
      try { out[b.path] = c.mailbox.exists ? Object.fromEntries((await c.fetchAll('1:*', { envelope: true, flags: true })).map((m) => [m.envelope.subject, [...m.flags].sort()])) : {}; } finally { lock.release(); }
    }
  } finally { await c.logout(); }
  return out;
}

/** Motoru veri klasörüyle başlatır, açılış anahtarıyla giriş yapar. */
async function start(kind, data) {
  const [cmd, pre] = ENGINES[kind];
  const proc = spawn(cmd, [...pre, '--no-open', '--port', '0', '--data', data], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${kind} motoru açılmadı:\n${out}`)), 20000);
    const on = (c) => { out += c; const m = out.match(/http:\/\/127\.0\.0\.1:\d+\/#key=\S+/); if (m) { clearTimeout(timer); resolve(m[0]); } };
    proc.stdout.on('data', on); proc.stderr.on('data', on);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`${kind} motoru kapandı (${code}):\n${out}`)); });
  });
  const [base, key] = url.split('/#key=');
  const call = async (method, p, body, cookie) => {
    const r = await fetch(base + p, { method, headers: { origin: base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* ham yanıt */ }
    return { status: r.status, json, text, headers: r.headers };
  };
  const login = await call('POST', '/api/login', { key });
  assert.equal(login.status, 200, `${kind}: giriş`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const e = {
    kind, get: (p) => call('GET', p, null, cookie), post: (p, b) => call('POST', p, b, cookie), patch: (p, b) => call('PATCH', p, b, cookie),
    stop: async () => { proc.kill('SIGTERM'); await new Promise((r) => proc.once('exit', r)); },
    /** Yerel durum: klasör yolu -> posta sayısı; ve tüm konuşmalar. */
    folders: async () => Object.fromEntries((await e.get('/api/folders')).json.folders.map((f) => [f.path, f.total])),
    threads: async (box = 'all') => (await e.get(`/api/threads?box=${box}&limit=200`)).json.threads,
  };
  return e;
}

/** Motorun yerel durumu sunucuyla aynı olana dek bekler (klasör başına posta sayısı: fazlası = çift kayıt, eksiği = kayıp). */
async function inSync(e, what) {
  let last;
  await until(`${e.kind}: ${what}`, async () => {
    const want = Object.fromEntries(Object.entries(await server()).map(([p, m]) => [p, Object.keys(m).length]));
    const have = await e.folders();
    last = { want, have };
    const st = (await e.get('/api/accounts')).json.accounts[0]?.status;
    return st?.state === 'connected' && Object.keys(want).every((p) => (have[p] ?? 0) === want[p]) && Object.keys(have).every((p) => have[p] === (want[p] ?? 0));
  }).catch((err) => { throw new Error(`${err.message}\n${JSON.stringify(last)}`); });
}
const account = () => ({ provider: 'other', name: 'Ben', email: 'ben@example.com', username: 'ben', password: 'sifre123',
  imap: { host: '127.0.0.1', port: imapPort, security: 'none' }, smtp: { host: '127.0.0.1', port: smtpPort, security: 'none' } });
const bySubject = async (e, subject, box = 'all') => (await e.threads(box)).find((t) => t.subject === subject);
const messageOf = async (e, subject) => { const t = await bySubject(e, subject); return (await e.get(`/api/threads/${t.id}`)).json.messages.find((m) => m.subject === subject); };

let step = 0;
const ok = (msg) => console.log(`ok ${++step} ${msg}`);

/** first motoru hesabı ekler ve eşitler; second aynı klasörü açıp sürdürür; sonra yine first. tag: konuları ayırmak için. */
async function roundTrip(first, second, tag) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), `kumru-cross-${first}-`));
  try {
    for (const s of ['Bir', 'İki', 'Üç']) await deliver(`${tag} ${s}`, `${s} numaralı posta`);
    let e = await start(first, data);
    assert.equal((await e.patch('/api/settings', { undo_send_seconds: 0 })).status, 200);
    const add = await e.post('/api/accounts', account());
    assert.equal(add.status, 200, add.text);
    await inSync(e, 'ilk eşitleme');
    let m = await messageOf(e, `${tag} Bir`);
    assert.equal((await e.post('/api/actions', { action: 'read', message_ids: [m.id] })).status, 200);
    m = await messageOf(e, `${tag} İki`);
    assert.equal((await e.post('/api/actions', { action: 'archive', message_ids: [m.id] })).status, 200);
    await inSync(e, 'arşivden sonra');
    const before = await e.threads();
    await e.stop();
    ok(`${first}: hesap eklendi, eşitlendi, okundu + arşiv uygulandı`);

    // --- ikinci motor aynı klasörü açar ---
    await deliver(`${tag} Dört`, 'motor değiştikten sonra gelen posta');
    e = await start(second, data);
    const acc = (await e.get('/api/accounts')).json.accounts;
    assert.deepEqual(acc.map((a) => [a.email, a.auth, a.imap.port]), [['ben@example.com', 'password', imapPort]], 'hesap ve ayarları okunur');
    assert.equal((await e.get('/api/settings')).json.undo_send_seconds, 0, 'ayarlar taşınır');
    await inSync(e, `${first} verisini açıp eşitleme (kayıtlı şifre çözülür, yeni posta gelir, çift kayıt olmaz)`);
    const after = await e.threads();
    for (const t of before) assert.ok(after.some((x) => x.id === t.id && x.subject === t.subject), `konuşma kimliği korunur: ${t.subject}`);
    assert.equal((await bySubject(e, `${tag} Bir`)).unread, false, 'okundu bilgisi korunur');
    assert.deepEqual((await bySubject(e, `${tag} İki`)).folder_roles, ['archive'], 'arşivlenen posta arşivde');
    assert.ok(await bySubject(e, `${tag} Dört`, 'inbox'), 'yeni posta gelen kutusunda');
    // ikinci motor da yazar: yıldız, çöp, gönderim
    m = await messageOf(e, `${tag} Üç`);
    assert.equal((await e.post('/api/actions', { action: 'star', message_ids: [m.id] })).status, 200);
    m = await messageOf(e, `${tag} İki`);
    assert.equal((await e.post('/api/actions', { action: 'trash', message_ids: [m.id] })).status, 200);
    m = await messageOf(e, `${tag} Bir`);
    const q = await e.post('/api/send', { account_id: acc[0].id, to: ['ali@example.com'], subject: `Re: ${tag} Bir`, text: `${second} motorundan yanıt`, reply_to_message_id: m.id });
    assert.equal(q.status, 200, q.text);
    await until(`${second}: gönderim`, async () => (await e.get('/api/outbox')).json.outbox.length === 0 && !!(await server('ali', 'sifre456')).INBOX[`Re: ${tag} Bir`]);
    await inSync(e, 'gönderimden sonra');
    const srv = await server();
    assert.deepEqual(srv.INBOX[`${tag} Üç`], ['\\Flagged'], 'yıldız sunucuda');
    assert.ok(srv.Trash[`${tag} İki`], 'silinen posta sunucuda çöpte');
    assert.deepEqual(srv.Sent[`Re: ${tag} Bir`], ['\\Seen'], 'Gönderilenler kopyası sunucuda');
    const mid = await e.threads();
    await e.stop();
    ok(`${second}: ${first} verisini açtı, sürdürdü (yeni posta, yıldız, çöp, gönderim)`);

    // --- yine ilk motor ---
    await deliver(`${tag} Beş`, 'geri dönüşten sonra gelen posta');
    e = await start(first, data);
    await inSync(e, `${second} verisini açıp eşitleme`);
    const end = await e.threads();
    for (const t of mid) assert.ok(end.some((x) => x.id === t.id && x.subject === t.subject), `konuşma kimliği korunur: ${t.subject}`);
    assert.equal((await bySubject(e, `${tag} Üç`)).flagged, true, 'yıldız korunur');
    const re = await bySubject(e, `${tag} Bir`);
    assert.ok(re.count === 2 && re.folder_roles.includes('sent'), `yanıt aynı konuşmada, tek kopya: ${JSON.stringify(re)}`);
    assert.ok(await bySubject(e, `${tag} Beş`, 'inbox'));
    assert.ok((await e.threads('trash')).some((t) => t.subject === `${tag} İki`));
    await e.stop();
    ok(`${first}: ${second} verisini açtı, sürdürdü`);
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
}

async function wipe() {
  for (const [user, pass] of [['ben', 'sifre123'], ['ali', 'sifre456']]) {
    const c = await imapAs(user, pass);
    try {
      for (const b of await c.list()) {
        const lock = await c.getMailboxLock(b.path);
        try { if (c.mailbox.exists) await c.messageDelete('1:*'); } finally { lock.release(); }
      }
    } finally { await c.logout(); }
  }
}

try {
  smtpPort = await freePort(); imapPort = await freePort();
  execFileSync('docker', ['run', '-d', '--rm', '--name', NAME, '-p', `127.0.0.1:${smtpPort}:3025`, '-p', `127.0.0.1:${imapPort}:3143`,
    '-e', 'GREENMAIL_OPTS=-Dgreenmail.setup.test.smtp -Dgreenmail.setup.test.imap -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=ben:sifre123@example.com,ali:sifre456@example.com',
    'greenmail/standalone:2.1.9'], { stdio: ['ignore', 'ignore', 'inherit'] });
  await until('GreenMail IMAP açılışı', async () => { try { const c = await imapAs('ben', 'sifre123'); await c.logout(); return true; } catch { return false; } }, 90000);
  await roundTrip('node', 'rust', 'N');
  await wipe();
  await roundTrip('rust', 'node', 'R');
  console.log(`YEŞİL: çapraz uyum (${step} adım)`);
} catch (e) {
  console.error(`KIRMIZI: ${e.stack || e}`);
  process.exitCode = 1;
} finally {
  try { execFileSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' }); } catch { /* zaten yok */ }
}
