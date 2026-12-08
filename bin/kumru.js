#!/usr/bin/env node
// Kumru başlatıcı. Seçenekler: --demo --no-open --port N --host H --data DIR --allowed-host AD --set-password
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';

const HELP = `Kumru - kendi makinende çalışan e-posta istemcisi

Kullanım: kumru [seçenekler]
  --demo               Uydurma posta kutusuyla aç (ağ kullanmaz, diske yazmaz)
  --port <n>           Dinlenecek port (varsayılan 7878)
  --host <adres>       Dinlenecek adres (varsayılan 127.0.0.1). Ağa açmak için önce --set-password
  --allowed-host <ad>  Ek olarak kabul edilecek alan adı (ters vekil arkasında; yinelenebilir)
  --data <klasör>      Veri klasörü (varsayılan ~/.kumru)
  --no-open            Tarayıcıyı kendiliğinden açma
  --set-password       Ağdan giriş parolasını belirle ve çık
                       (demo bellekte çalışır; ağdan açılan demoda parola KUMRU_DEMO_PASSWORD ortam değişkeninden okunur)
  --help               Bu yardım`;

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) { console.error(`Kumru Node.js 22.13 ya da üstünü ister (bu sürüm: ${process.versions.node}).`); process.exit(1); }

let args;
try {
  args = parseArgs({ options: {
    demo: { type: 'boolean' }, 'no-open': { type: 'boolean' }, port: { type: 'string', default: '7878' }, host: { type: 'string', default: '127.0.0.1' },
    data: { type: 'string', default: path.join(os.homedir(), '.kumru') }, 'allowed-host': { type: 'string', multiple: true, default: [] },
    'set-password': { type: 'boolean' }, help: { type: 'boolean' },
  } }).values;
} catch (e) { console.error(`${e.message}\n\n${HELP}`); process.exit(1); }
if (args.help) { console.log(HELP); process.exit(0); }
const port = Number(args.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error('--port 0-65535 arasında olmalı'); process.exit(1); }

const { createApp } = await import('../src/app.js');
const { createServer } = await import('../src/server.js');
const { hashPassword } = await import('../src/secret.js');
const { isLoopbackHost } = await import('../src/imap.js');

let app;
try { app = await createApp({ dataDir: args.demo ? null : args.data, demo: !!args.demo }); } catch (e) { console.error(`Kumru başlatılamadı: ${e.message}`); process.exit(1); }

if (args['set-password']) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const pw = (await rl.question('Yeni parola (en az 10 karakter): ')).trim();
  rl.close();
  if (pw.length < 10) { console.error('Parola en az 10 karakter olmalı.'); process.exit(1); }
  app.settings.setPasswordHash(hashPassword(pw));
  console.error('Parola kaydedildi.');
  await app.close();
  process.exit(0);
}

// Demo bellekte çalıştığı için --set-password kalıcı olmaz; barındırılan demo parolasını ortamdan alır.
if (args.demo && process.env.KUMRU_DEMO_PASSWORD) app.settings.setPasswordHash(hashPassword(process.env.KUMRU_DEMO_PASSWORD), { revoke: false });

if (!isLoopbackHost(args.host) && !app.settings.passwordHash()) {
  console.error('Güvenlik: 127.0.0.1 dışında dinlemek için önce parola belirleyin: kumru --set-password');
  process.exit(1);
}

const srv = createServer(app, { host: args.host, port, allowedHosts: args['allowed-host'] });
let actual;
try { actual = await srv.listen(); } catch (e) {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} kullanımda. Başka bir port deneyin: --port 7879` : `Sunucu açılamadı: ${e.message}`);
  process.exit(1);
}
app.start();

const local = isLoopbackHost(args.host);
const url = local ? `${srv.origin()}/#key=${srv.launchKey}` : `${srv.origin()}/`; // gerçek dinlenen adres (ör. ::1, 127.0.0.2)
console.log(`Kumru ${args.demo ? '(demo) ' : ''}çalışıyor: ${url}`);
if (local) console.log('Bu giriş bağlantısı tek kullanımlıktır ve 5 dakika geçerlidir. Süresi dolarsa Kumru\'yu yeniden başlatın ya da "kumru --set-password" ile parola belirleyin.');
if (!local) console.log('Ağdan erişim açık: giriş parola ile yapılır.');
if (!args['no-open'] && local) {
  const cmd = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* tarayıcı açılamazsa bağlantı yukarıda yazılı */ }
}

let closing = false;
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => {
  if (closing) return;
  closing = true;
  await srv.close();
  await app.close();
  process.exit(0);
});
