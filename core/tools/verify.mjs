// Rust -> Node uyum denetimi (Node kaynağına DOKUNMAZ). Önce `cargo test` (target/rust-fixture üretir) ve `cargo build --release`.
// Çalıştır (depo kökünden): node core/tools/verify.mjs
//   1. Rust'ın oluşturduğu veritabanını Node açar (şema metni aynı), Rust'ın şifrelediği anahtarı çözer, parola özetini doğrular.
//   2. Oturum çerezi iki yönde: bir motorun verdiği çerezi, aynı veri klasöründe açılan diğer motor kabul eder
//      (ortak şema: imzalanan metin "session:<exp>:<session_epoch>").
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = (f) => import(path.join(ROOT, 'src', f));
const { openDb } = await src('db.js');
const { loadKey, decrypt, checkPassword } = await src('secret.js');
const { createApp } = await src('app.js');
const { createServer } = await src('server.js');
const BIN = process.env.KUMRU_SERVER_CMD || path.join(ROOT, 'core/target/release/kumru');
const FIX = path.join(ROOT, 'core/target/rust-fixture');
const PW = 'rust-parola-123';
let failed = 0;
async function step(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e.message).split('\n').join('\n     ')}`); }
}
const copy = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-verify-')); for (const f of ['kumru.db', 'key']) fs.copyFileSync(path.join(FIX, f), path.join(d, f)); return d; };
const schema = (db) => db.prepare("SELECT type || ' ' || name || ': ' || COALESCE(sql, '') AS s FROM sqlite_master WHERE name NOT LIKE 'messages_fts_%' ORDER BY name").all().map((r) => r.s);

await step('Rust veritabanını Node açar; şema metni aynı', () => {
  const d = copy(), db = openDb(path.join(d, 'kumru.db')), fresh = openDb(':memory:');
  assert.deepEqual(schema(db), schema(fresh));
  db.close(); fresh.close(); fs.rmSync(d, { recursive: true, force: true });
});
await step('Rust şifrelemesini Node çözer; Rust parola özetini Node doğrular', () => {
  const d = copy(), db = openDb(path.join(d, 'kumru.db')), key = loadKey(d);
  const get = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
  assert.equal(decrypt(key, get('ai_key_enc')), 'rust-uydurma-anahtar-çğış');
  assert.equal(checkPassword(PW, get('password_hash')), true);
  assert.equal(checkPassword('yanlis-parola-123', get('password_hash')), false);
  assert.equal(get('undo_send_seconds'), '33');
  db.close(); fs.rmSync(d, { recursive: true, force: true });
});

// ---- oturum çerezi: iki motor aynı veri klasöründe sırayla açılır ----
const loginAt = async (origin) => {
  const r = await fetch(`${origin}/api/login`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ password: PW }) });
  assert.equal(r.status, 200, `giriş ${r.status}`);
  return r.headers.get('set-cookie').split(';')[0];
};
const authedAt = async (origin, cookie) => (await (await fetch(`${origin}/api/session`, { headers: { cookie } })).json()).authenticated;
async function withNode(dir, fn) {
  const app = await createApp({ dataDir: dir, quiet: true });
  const srv = createServer(app, { port: 0 });
  await srv.listen();
  try { return await fn(srv.origin()); } finally { await srv.close(); await app.close(); }
}
async function withRust(dir, fn) {
  const proc = spawn(BIN, ['--no-open', '--port', '0', '--data', dir], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  try {
    const origin = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Rust motoru açılmadı:\n${out}`)), 10000);
      const on = (c) => { out += c; const m = out.match(/http:\/\/127\.0\.0\.1:\d+/); if (m) { clearTimeout(timer); resolve(m[0]); } };
      proc.stdout.on('data', on); proc.stderr.on('data', on);
      proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Rust motoru kapandı (${code}):\n${out}`)); });
    });
    return await fn(origin);
  } finally { proc.kill(); await new Promise((r) => (proc.exitCode !== null ? r() : proc.once('exit', r))); }
}
await step('Node çerezini Rust kabul eder', async () => {
  const d = copy();
  try { const c = await withNode(d, loginAt); assert.equal(await withRust(d, (o) => authedAt(o, c)), true, 'Rust, Node çerezini reddetti'); } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
await step('Rust çerezini Node kabul eder', async () => {
  const d = copy();
  try { const c = await withRust(d, loginAt); assert.equal(await withNode(d, (o) => authedAt(o, c)), true, 'Node, Rust çerezini reddetti'); } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
await step('Rust çıkışı (session_epoch artar) Node çerezini de geçersiz kılar', async () => {
  const d = copy();
  try {
    const c = await withNode(d, loginAt);
    await withRust(d, async (o) => { const mine = await loginAt(o); await fetch(`${o}/api/logout`, { method: 'POST', headers: { origin: o, cookie: mine } }); });
    assert.equal(await withNode(d, (o) => authedAt(o, c)), false, 'çıkıştan sonra eski çerez Node tarafında hâlâ geçerli');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
console.log(failed ? `KIRMIZI: ${failed} adım (çerez adımları Node tarafı session_epoch şemasına geçince yeşile döner)` : 'YEŞİL');
process.exit(failed ? 1 : 0);
