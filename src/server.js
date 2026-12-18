// HTTP sunucusu: Host/Origin denetimi, oturum çerezi, JSON API, SSE, statik dosyalar, görsel vekili.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { HttpError } from './http-error.js';
import { checkPassword } from './secret.js';
import { checkProxySig } from './store.js';
import { safeRequest } from './net-guard.js';
import { DEMO_PNG } from './demo.js';
import { isLoopbackHost } from './imap.js';
import { routes } from './routes.js';
import { aiRoutes } from './ai/index.js';
import { extraRoutes } from './extras.js';
import { GOOGLE_CALLBACK } from './oauth.js';

export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const COOKIE = 'kumru_session';
const SESSION_MS = 30 * 24 * 3600 * 1000;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
// Arayüz sayfasının CSP'si. E-posta iframe'i (srcdoc) bunu devralır; satır içi stil o yüzden açık.
const APP_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

/** server.address() -> "http://adres:port"; IPv6 köşeli parantezle. */
export const originFor = ({ address, family, port }) => `http://${family === 'IPv6' || family === 6 ? `[${address}]` : address}:${port}`;

const compile = (list) => list.map(([method, pattern, fn, opts]) => {
  const names = [];
  const re = new RegExp('^' + pattern.replace(/:([a-z_]+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
  return { method, re, names, fn, opts: opts || {} };
});

export function createServer(app, { host = '127.0.0.1', port = 7878, allowedHosts = [], launchKeyMs = 5 * 60 * 1000, webDir = fileURLToPath(new URL('../web', import.meta.url)) } = {}) {
  const loopback = isLoopbackHost(host);
  // Açılış anahtarı: tek kullanımlık ve kısa ömürlü. URL parçasında (#key=) taşınır, sunucuya yalnız POST /api/login gövdesinde gelir.
  const launchKey = crypto.randomBytes(24).toString('base64url');
  const launch = { used: false, exp: Date.now() + launchKeyMs };
  const table = compile([...routes, ...extraRoutes, ...aiRoutes]);
  const fails = { n: 0, until: 0 };
  const hostname = (h) => String(h || '').toLowerCase().replace(/:\d+$/, '');

  // DNS rebinding: yalnız bilinen adlarla gelen istekler kabul edilir.
  function hostAllowed(h) {
    const name = hostname(h);
    if (!name) return false;
    if (isLoopbackHost(name)) return true;
    if (allowedHosts.some((a) => a.toLowerCase() === name || a.toLowerCase() === String(h).toLowerCase())) return true;
    return !loopback && net.isIP(name.replace(/^\[|\]$/g, '')) !== 0; // ağa açık kipte IP ile erişim (rebinding alan adı ister)
  }

  // Google OAuth yalnız bu makineden açılmış arayüzde sunulur: istek loopback soketinden, loopback Host adıyla ve vekilsiz gelmiş
  // olmalı. Dönen değer yönlendirme adresinin köküdür ve İSTEKTEN DEĞİL sunucunun kendi dinlediği adresten kurulur.
  function loopbackBase(req) {
    const h = req.headers;
    if (!isLoopbackHost(hostname(h.host)) || !isLoopbackHost(String(req.socket.remoteAddress || '').replace(/^::ffff:/i, ''))) return null;
    if (h['x-forwarded-for'] || h['x-forwarded-host'] || h['x-forwarded-proto'] || h.forwarded || h['cf-connecting-ip']) return null;
    const a = server.address();
    if (!a) return null;
    if (a.address === '::1') return `http://[::1]:${a.port}`;
    if (net.isIPv4(a.address) && isLoopbackHost(a.address)) return `http://${a.address}:${a.port}`;
    return a.address === '0.0.0.0' || a.address === '::' ? `http://127.0.0.1:${a.port}` : null;
  }
  // Google'dan dönüş sayfası: sabit metin (istekten hiçbir şey yansıtılmaz), betik yok.
  const callbackPage = (ok) => `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Kumru</title>
<body style="font: 16px system-ui, sans-serif; max-width: 32rem; margin: 15vh auto; padding: 0 1rem"><h1 style="font-size: 1.3rem">${ok ? 'Giriş tamamlandı' : 'Giriş tamamlanamadı'}</h1>
<p>${ok ? 'Bu sekmeyi kapatıp Kumru\'ya dönebilirsiniz.' : 'Bağlantı geçersiz, süresi dolmuş ya da giriş reddedilmiş. Kumru\'ya dönün; ayrıntı orada yazar, gerekirse girişi yeniden başlatın.'}</p>
<p lang="en" style="color: #666">${ok ? 'Sign-in complete. You can close this tab and return to Kumru.' : 'Sign-in could not be completed. Return to Kumru for details and start again if needed.'}</p></body></html>`;

  // İmzaya oturum dönemi (session_epoch) girer: çıkış ve parola değişimi dönemi artırır, eski çerezlerin hepsi geçersiz olur.
  // Biçim Rust motoruyla ortaktır (aynı veritabanı ve anahtar).
  const sign = (exp) => crypto.createHmac('sha256', app.cookieKey).update(`session:${exp}:${app.settings.sessionEpoch()}`).digest('base64url');
  function authed(req) {
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d+)\\.([\\w-]+)`).exec(req.headers.cookie || '');
    if (!m || Number(m[1]) < Date.now()) return false;
    const want = Buffer.from(sign(m[1])), got = Buffer.from(m[2]);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  }
  function sessionCookie(req, clear = false) {
    const exp = Date.now() + SESSION_MS;
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return clear ? `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`
      : `${COOKIE}=${exp}.${sign(exp)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${secure}`;
  }
  function useKey(k) {
    if (!loopback || launch.used || Date.now() > launch.exp || typeof k !== 'string' || k.length !== launchKey.length) return false;
    if (!crypto.timingSafeEqual(Buffer.from(k), Buffer.from(launchKey))) return false;
    return (launch.used = true);
  }

  function send(res, status, body, headers = {}) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length, 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', ...headers,
    });
    res.end(buf);
  }
  const fail = (res, status, code, message, extra) => send(res, status, { error: { code, message, ...extra } });

  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = []; let n = 0;
      req.on('data', (c) => { n += c.length; if (n > limit) { reject(new HttpError(413, 'too_large', 'İstek gövdesi çok büyük')); req.resume(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  async function serveStatic(req, res, pathname) {
    let rel = decodeURIComponent(pathname);
    if (rel.endsWith('/') || !path.extname(rel)) rel = '/index.html';
    const file = path.resolve(webDir, '.' + rel);
    if (!file.startsWith(path.resolve(webDir) + path.sep)) return fail(res, 404, 'not_found', 'yok');
    let data;
    try { data = await fs.promises.readFile(file); } catch { return fail(res, 404, 'not_found', 'yok'); }
    send(res, 200, data, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Content-Security-Policy': APP_CSP, 'Cache-Control': 'no-cache', 'X-Frame-Options': 'DENY' });
  }

  // Görsel vekili: çerez yerine imzalı URL ile yetkilenir (sandbox'lı iframe çerez gönderemez).
  async function serveImage(res, q) {
    const url = q.get('u') || '';
    if (!checkProxySig(app, url, q.get('s'))) return fail(res, 403, 'bad_signature', 'Görsel bağlantısı geçersiz');
    const ok = (type, body) => send(res, 200, body, { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    if (app.demo) return ok('image/png', DEMO_PNG);
    try {
      const r = await (app.opts.imageRequest || safeRequest)(url, { maxBytes: 10 * 1024 * 1024, headers: { accept: 'image/*' } });
      const type = String(r.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (r.status !== 200) return fail(res, 502, 'upstream_error', `Görsel sunucusu ${r.status} döndü`);
      if (!/^image\/(png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)$/.test(type)) return fail(res, 415, 'not_an_image', 'Yanıt izin verilen bir görsel türü değil');
      ok(type, r.body);
    } catch (e) {
      fail(res, e.code === 'blocked_address' ? 403 : 502, e.code === 'blocked_address' ? 'blocked_address' : 'upstream_error', e.code === 'blocked_address' ? 'Özel ya da yerel ağ adresine istek atılmaz' : 'Görsel alınamadı');
    }
  }

  async function handle(req, res) {
    if (!hostAllowed(req.headers.host)) return fail(res, 403, 'bad_host', 'Bu ad ile erişime izin yok (--allowed-host ile ekleyin)');
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const origin = `${proto}://${req.headers.host}`;

    if (p === '/img' && req.method === 'GET') return serveImage(res, url.searchParams);
    // Google OAuth geri çağırması: tarayıcı Google'dan yönlendirilerek gelir (çerez SameSite=Strict olduğu için gelmez, Origin denetimi
    // de uygulanamaz). Yetki: yalnız loopback + tek kullanımlık, kısa ömürlü state (oauth.js) + PKCE.
    if (p === GOOGLE_CALLBACK && req.method === 'GET') {
      if (!loopbackBase(req)) return fail(res, 403, 'loopback_only', 'Bu adres yalnız bu bilgisayardan açılabilir');
      const ok = await app.oauth.googleCallback(url.searchParams);
      return send(res, ok ? 200 : 400, callbackPage(ok), { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'X-Frame-Options': 'DENY' });
    }
    if (!p.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'method_not_allowed', 'yalnız GET');
      return serveStatic(req, res, p);
    }

    // Telefon eşleştirme, push ve AI harcama sınırı yalnız Rust motorunda (docs/API.md §18).
    if (p === '/api/pair' || p.startsWith('/api/push/') || p === '/api/ai/budget') return fail(res, 501, 'not_implemented', 'Bu uç yalnız Rust motorunda var');

    // --- API: Origin denetimi (CSRF) ---
    const o = req.headers.origin, site = req.headers['sec-fetch-site'];
    const mutating = req.method !== 'GET' && req.method !== 'HEAD';
    let originOk = true;
    if (o) { try { originOk = new URL(o).host.toLowerCase() === String(req.headers.host).toLowerCase(); } catch { originOk = false; } } else if (mutating) originOk = false;
    if (site && site !== 'same-origin' && site !== 'none') originOk = false;
    if (!originOk) return fail(res, 403, 'bad_origin', 'İstek başka bir kaynaktan geliyor ya da Origin başlığı eksik');

    const json = async () => {
      const buf = await readBody(req, 5 * 1024 * 1024);
      if (!buf.length) return {};
      try { const v = JSON.parse(buf.toString('utf8')); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* aşağıda */ }
      throw new HttpError(400, 'bad_json', 'Gövde geçerli bir JSON nesnesi değil');
    };

    // --- oturum uçları (çerez istemez) ---
    if (p === '/api/session' && req.method === 'GET') {
      return send(res, 200, { authenticated: authed(req), password_login: !!app.settings.passwordHash(), demo: app.demo, version: VERSION });
    }
    if (p === '/api/login' && req.method === 'POST') {
      // Gövde, sınır denetiminden ÖNCE okunur: denetim, parola doğrulaması (eşzamanlı) ve sayaç artışı araya await girmeden aynı adımda
      // çalışır; yoksa gövdesini geç gönderen eşzamanlı istekler sınırı geçip parola dener.
      const b = await json();
      if (Date.now() < fails.until) return fail(res, 429, 'too_many_attempts', 'Çok fazla hatalı deneme. Bir dakika sonra yeniden deneyin.');
      const good = useKey(b.key) || (typeof b.password === 'string' && checkPassword(b.password, app.settings.passwordHash()));
      if (!good) {
        if (++fails.n >= 5) { fails.n = 0; fails.until = Date.now() + 60000; }
        return fail(res, 401, 'bad_credentials', 'Parola ya da anahtar hatalı');
      }
      fails.n = 0;
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req) });
    }
    if (p === '/api/logout' && req.method === 'POST') {
      if (authed(req)) app.settings.revokeSessions(); // tek kullanıcılı: tüm cihazlardan çıkış; oturumsuz istek kimseyi düşüremez
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, true) });
    }
    if (!authed(req)) return fail(res, 401, 'unauthorized', 'Oturum yok ya da süresi dolmuş');

    if (p === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' });
      res.write('event: hello\ndata: {}\n\n');
      const off = app.on(({ type, data }) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
      const beat = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { off(); clearInterval(beat); });
      return;
    }

    let pathMatched = false;
    for (const r of table) {
      const m = r.re.exec(p);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      const params = Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
      const ctx = { app, req, params, query: url.searchParams, origin, json, loopbackBase: loopbackBase(req), raw: (limit) => readBody(req, limit) };
      const out = await r.fn(ctx);
      if (out && out.__raw) return send(res, out.status || 200, out.body, out.headers);
      return send(res, 200, out ?? { ok: true });
    }
    return pathMatched ? fail(res, 405, 'method_not_allowed', 'Bu yol için yöntem desteklenmiyor') : fail(res, 404, 'not_found', 'Böyle bir uç nokta yok');
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) return res.end();
      if (e instanceof HttpError || (e.status && e.code)) return fail(res, e.status, e.code, e.message, e.extra);
      app.log(`sunucu hatası ${req.method} ${req.url.split('?')[0]}: ${e.code || e.name}: ${String(e.message).slice(0, 200)}`);
      fail(res, 500, 'internal', 'Beklenmeyen sunucu hatası');
    });
  });

  return {
    server, launchKey,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve(server.address().port));
    }),
    origin: () => originFor(server.address()),
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}
