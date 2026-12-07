// Kumru masaüstü: sunucuyu program içinde (yalnız 127.0.0.1) başlatır, pencereyi oturum açmış olarak açar.
// Seçenekler: --demo  --data <klasör>  --self-test
const { app, BrowserWindow, Menu, Tray, shell, session, screen, nativeImage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { parseArgs } = require('node:util');

// strict:false: Chromium'un kendi bayrakları (--no-sandbox vb.) hata sayılmaz.
const args = parseArgs({ args: process.argv.slice(app.isPackaged ? 1 : 2), strict: false,
  options: { demo: { type: 'boolean' }, 'self-test': { type: 'boolean' }, data: { type: 'string' } } }).values;
const selfTest = !!args['self-test'];
const dataDir = args.demo ? null : path.resolve(typeof args.data === 'string' ? args.data : path.join(os.homedir(), '.kumru'));
// Paketlenmiş hâlde kök depo (src/, web/, node_modules) asar içinde kumru/ altındadır.
const root = app.isPackaged ? path.join(__dirname, 'kumru') : path.join(__dirname, '..');
const load = (rel) => import(pathToFileURL(path.join(root, rel)).href);

// Tarayıcı profili (çerez, yerel depolama, pencere konumu) veri klasörünün içinde; demoda posta bellekte, profil geçici klasörde.
const userData = dataDir ? path.join(dataDir, 'masaustu') : path.join(os.tmpdir(), 'kumru-demo-profil');
fs.mkdirSync(userData, { recursive: true, mode: 0o700 });
app.setPath('userData', userData);
app.setName('Kumru');
if (process.platform === 'win32') app.setAppUserModelId('dev.kumru.app'); // bildirim ve görev çubuğu kimliği

const stateFile = path.join(userData, 'pencere.json');
let state = {};
try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* ilk açılış */ }
const saveState = () => { try { fs.writeFileSync(stateFile, JSON.stringify(state)); } catch { /* yazılamazsa varsayılanlar kullanılır */ } };

let win = null, tray = null, kumru = null, srv = null, origin = '', cookie = '', quitting = false, stopped = false;
const opened = []; // öz-denetim: dışarı açılmak istenen adresler (gerçekten açılmaz)

function openExternal(url) {
  let u; try { u = new URL(url); } catch { return; }
  if (!['http:', 'https:', 'mailto:'].includes(u.protocol)) return;
  if (selfTest) opened.push(url); else shell.openExternal(url);
}
const own = (url) => { try { return new URL(url).origin === origin; } catch { return false; } };

// Pencere kendi kökeni dışına gitmez: bağlantılar varsayılan tarayıcıda açılır, yeni pencere açılmaz.
app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(({ url }) => { if (!own(url)) openExternal(url); return { action: 'deny' }; });
  wc.on('will-frame-navigate', (e) => {
    if (own(e.url) || (!e.isMainFrame && /^about:(blank|srcdoc)$/.test(e.url))) return;
    e.preventDefault();
    if (e.isMainFrame) openExternal(e.url); // alt çerçeve (e-posta) kendi kendine tarayıcı açamaz
  });
  wc.on('will-attach-webview', (e) => e.preventDefault());
});

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

function createWindow() {
  const b = state.bounds || {};
  // Kayıtlı konum artık bağlı olmayan bir ekrandaysa ortala.
  const visible = Number.isFinite(b.x) && screen.getAllDisplays().some(({ workArea: a }) => b.x >= a.x - 50 && b.y >= a.y - 50 && b.x < a.x + a.width - 100 && b.y < a.y + a.height - 100);
  win = new BrowserWindow({
    width: b.width || 1200, height: b.height || 800, ...(visible ? { x: b.x, y: b.y } : {}), minWidth: 380, minHeight: 480,
    show: false, title: 'Kumru', icon: icon(256), backgroundColor: '#ffffff',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false, spellcheck: false },
  });
  if (state.maximized) win.maximize();
  win.once('ready-to-show', () => { if (!selfTest) win.show(); });
  win.on('close', (e) => {
    state.maximized = win.isMaximized();
    state.bounds = win.getNormalBounds();
    saveState();
    if (!quitting && state.closeToTray && tray) { e.preventDefault(); win.hide(); }
  });
  win.on('closed', () => { win = null; });
  return win.loadURL(`${origin}/`);
}

const icon = (size) => nativeImage.createFromBuffer(fs.readFileSync(path.join(root, 'web/icons/kumru-512.png'))).resize({ width: size, height: size });

function buildMenu() {
  const tr = (label, role, accelerator) => ({ label, role, ...(accelerator ? { accelerator } : {}) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'Düzen', submenu: [tr('Geri al', 'undo'), tr('Yinele', 'redo'), { type: 'separator' }, tr('Kes', 'cut'), tr('Kopyala', 'copy'), tr('Yapıştır', 'paste'), tr('Tümünü seç', 'selectAll')] },
    { label: 'Görünüm', submenu: [tr('Yenile', 'reload'), { type: 'separator' }, tr('Yakınlaştır', 'zoomIn'), tr('Uzaklaştır', 'zoomOut'), tr('Gerçek boyut', 'resetZoom'), { type: 'separator' }, tr('Tam ekran', 'togglefullscreen')] },
    { label: 'Pencere', submenu: [tr('Küçült', 'minimize'),
      { label: 'Kapatınca tepsiye küçült', type: 'checkbox', checked: !!state.closeToTray, click: (item) => { state.closeToTray = item.checked; saveState(); } },
      { type: 'separator' }, tr('Kapat', 'close'), { label: 'Çık', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() }] },
    { label: 'Yardım', submenu: [
      ...(dataDir ? [{ label: 'Veri klasörünü aç', click: () => shell.openPath(dataDir) }] : []),
      { label: `Kumru ${app.getVersion()} (Electron ${process.versions.electron})`, enabled: false }] },
  ]));
}

function buildTray() {
  try {
    tray = new Tray(icon(process.platform === 'darwin' ? 18 : 32));
    tray.setToolTip('Kumru');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Kumru\'yu göster', click: showWindow }, { label: 'Çık', click: () => app.quit() }]));
    tray.on('click', showWindow);
  } catch { tray = null; /* tepsisi olmayan masaüstü: kapatınca çıkılır */ }
}

const api = async (p) => {
  const r = await fetch(origin + p, { headers: { cookie } });
  if (!r.ok) throw new Error(`${p} -> ${r.status}`);
  return r.json();
};

// Windows görev çubuğu için 16x16 kırmızı nokta (sayı çizmek için tuval yok).
function dot() {
  const n = 16, buf = Buffer.alloc(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if ((x - 7.5) ** 2 + (y - 7.5) ** 2 <= 49) buf.set([0x2b, 0x2b, 0xe0, 0xff], (y * n + x) * 4); // BGRA
  return nativeImage.createFromBitmap(buf, { width: n, height: n });
}

let badgeTimer = null;
async function updateBadge() {
  let n = 0;
  try { n = Object.values((await api('/api/folders')).counts.inbox).reduce((a, b) => a + b, 0); } catch { return n; }
  app.setBadgeCount(n); // macOS dock, Linux (Unity başlatıcısı)
  if (process.platform === 'win32' && win) win.setOverlayIcon(n ? dot() : null, n ? `${n} okunmamış` : '');
  if (tray) tray.setToolTip(n ? `Kumru - ${n} okunmamış` : 'Kumru');
  return n;
}

async function startServer() {
  const { createApp } = await load('src/app.js');
  const { createServer } = await load('src/server.js');
  kumru = await createApp({ dataDir, demo: !!args.demo });
  // Aynı port = aynı köken: arayüzün yerel depolaması (tema, dil) açılışlar arasında korunur. Doluysa rastgele boş port.
  for (const port of state.port ? [state.port, 0] : [0]) {
    srv = createServer(kumru, { host: '127.0.0.1', port });
    try { state.port = await srv.listen(); break; } catch (e) { if (!port) throw e; }
  }
  saveState();
  kumru.start();
  origin = srv.origin();
  // Açılış anahtarını ana süreç kullanır; oturum çerezi pencereye buradan verilir, kullanıcı parola görmez.
  const r = await fetch(`${origin}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ key: srv.launchKey }) });
  const m = /kumru_session=([^;]+)/.exec(r.headers.getSetCookie().join(';'));
  if (!r.ok || !m) throw new Error(`oturum açılamadı (${r.status})`);
  cookie = `kumru_session=${m[1]}`;
  await session.defaultSession.cookies.set({ url: origin, name: 'kumru_session', value: m[1], httpOnly: true, sameSite: 'strict', expirationDate: Number(m[1].split('.')[0]) / 1000 });
  kumru.on(({ type }) => {
    if (type !== 'mail' && type !== 'accounts') return;
    clearTimeout(badgeTimer);
    badgeTimer = setTimeout(updateBadge, 500);
  });
}

async function runSelfTest() {
  const check = (name, ok, detail = '') => { console.log(`${ok ? 'tamam ' : 'HATA  '} ${name}${detail ? `: ${detail}` : ''}`); if (!ok) process.exitCode = 1; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  console.log(`electron ${process.versions.electron} node ${process.versions.node} chrome ${process.versions.chrome} paketli=${app.isPackaged} veri=${dataDir || 'bellek (demo)'}`);
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE VIRTUAL TABLE t USING fts5(x); INSERT INTO t VALUES ('merhaba kumru')");
  check('node:sqlite + FTS5', db.prepare("SELECT x FROM t WHERE t MATCH 'kumru'").all().length === 1, `sqlite ${db.prepare('SELECT sqlite_version() v').get().v}`);
  db.close();
  // Paketin kendi bağımlılıkları kullanılmalı (üst klasördeki bir node_modules sınamayı yanıltmasın).
  const dep = require.resolve('imapflow', { paths: [path.join(root, 'src')] });
  check('bağımlılıklar paketin içinde', dep.startsWith(root + path.sep), path.relative(root, dep));
  check('yalnız 127.0.0.1', srv.server.address().address === '127.0.0.1', origin);
  check('ana süreç oturumu', (await api('/api/session')).authenticated === true);
  const threads = await api('/api/threads');
  check('/api/threads', !!threads && typeof threads === 'object', `${JSON.stringify(threads).length} bayt`);
  if (args.demo) {
    const q = threads.threads[0].subject.split(/\s+/)[0];
    check('demo araması (FTS5)', (await api(`/api/threads?q=${encodeURIComponent(q)}`)).threads.length > 0, q);
  }
  const page = await fetch(`${origin}/`);
  check('statik arayüz', page.ok && /<html/i.test(await page.text()), `${page.status}`);
  check('okunmamış sayısı', Number.isInteger(await updateBadge()), String(await updateBadge()));
  const js = (code) => win.webContents.executeJavaScript(code);
  check('pencere oturumu', (await js("fetch('/api/session').then((r) => r.json())")).authenticated === true);
  const prefs = win.webContents.getLastWebPreferences();
  check('yalıtım', prefs.sandbox === true && prefs.contextIsolation === true && prefs.nodeIntegration === false && await js("typeof require === 'undefined' && typeof process === 'undefined'"));
  await js("window.open('https://example.org/pencere'); void 0");
  await js("location.href = 'https://example.com/gezinme'; void 0").catch(() => {});
  await wait(1000);
  check('dış adrese gezinme engellendi', own(win.webContents.getURL()) && BrowserWindow.getAllWindows().length === 1, win.webContents.getURL().replace(origin, ''));
  check('dış bağlantı tarayıcıya yönlendi', opened.includes('https://example.org/pencere') && opened.includes('https://example.com/gezinme'), opened.join(' '));
  const perm = (name) => js(`navigator.permissions.query({ name: '${name}' }).then((p) => p.state)`);
  check('izinler', await perm('notifications') === 'granted' && await perm('geolocation') === 'denied' && await perm('camera') === 'denied', `bildirim=${await perm('notifications')} konum=${await perm('geolocation')} kamera=${await perm('camera')}`);
  console.log(process.exitCode ? 'ÖZ-DENETİM BAŞARISIZ' : 'ÖZ-DENETİM GEÇTİ');
}

if (!app.requestSingleInstanceLock()) app.quit(); // ikinci açılış: ilk örnek pencereyi öne getirir
else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('window-all-closed', () => app.quit());
  // Sunucu ve veritabanı düzgün kapanmadan çıkılmaz (süren gönderim yarıda kalmasın).
  app.on('before-quit', (e) => {
    quitting = true;
    if (stopped) return;
    e.preventDefault();
    (async () => { clearTimeout(badgeTimer); await srv?.close(); await kumru?.close(); })().catch(() => {}).finally(() => {
      stopped = true;
      if (process.exitCode) app.exit(process.exitCode); else app.quit();
    });
  });
  app.whenReady().then(async () => {
    // Bildirim dışındaki bütün izinler (kamera, konum, pano okuma...) reddedilir.
    session.defaultSession.setPermissionRequestHandler((wc, perm, cb, d) => cb(perm === 'notifications' && own(d.requestingUrl || wc.getURL())));
    session.defaultSession.setPermissionCheckHandler((_wc, perm, reqOrigin) => perm === 'notifications' && own(reqOrigin));
    if (selfTest) setTimeout(() => { console.log('ÖZ-DENETİM BAŞARISIZ: zaman aşımı'); app.exit(1); }, 60000).unref();
    await startServer();
    buildMenu();
    if (!selfTest) buildTray();
    await createWindow();
    updateBadge();
    if (selfTest) { await runSelfTest(); app.quit(); }
  }).catch((e) => {
    console.error(`Kumru başlatılamadı: ${e.stack || e.message}`);
    if (!selfTest) require('electron').dialog.showErrorBox('Kumru başlatılamadı', String(e.message));
    process.exitCode = 1;
    app.quit();
  });
}
