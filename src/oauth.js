// OAuth 2.0 ile hesap girişi: Microsoft cihaz kodu akışı, Google yetkilendirme kodu + PKCE (loopback), erişim anahtarı yenileme.
// Sözleşme: docs/API.md "OAuth (v0.3)". Kaynaklar (2026-12-08 doğrulandı):
//   https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code
//   https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth
//   https://developers.google.com/identity/protocols/oauth2/native-app
//   https://developers.google.com/workspace/gmail/imap/xoauth2-protocol
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './http-error.js';
import { encrypt, decrypt } from './secret.js';
import { providerById, OAUTH_SETUP } from './providers.js';
import { EMAIL, insertAccount, view, probe, restartBackend } from './accounts.js';

// Uç adresleri SABİTTİR: kullanıcı girdisinden, ayarlardan ya da sunucu yanıtından adres kurulmaz. Her anahtar (cihaz kodu,
// yetkilendirme kodu, yenileme anahtarı, istemci sırrı) yalnız kendi sağlayıcısının buradaki ucuna gider; yönlendirme izlenmez.
export const ENDPOINTS = {
  microsoft: {
    // "common": hem kişisel (Outlook.com) hem iş/okul hesapları; uygulama kaydı da bu hesap türüyle açılmalıdır.
    device: 'https://login.microsoftonline.com/common/oauth2/v2.0/devicecode',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access',
  },
  // contacts.*: gönderen profil resimleri (avatar.js, People API); openid email: mobil akışta adres id_token'dan okunur.
  google: { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token',
    scope: 'https://mail.google.com/ openid email https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly' },
};
// Mobil (iOS) istemci kimliği ve onun tersine çevrilmiş şemayla yönlendirme adresi (Google "iOS" istemci türü; sırrı yoktur).
const GOOGLE_CLIENT_ID = /^([0-9]{1,30}-[a-z0-9]{1,64})\.apps\.googleusercontent\.com$/;

/**
 * Hazır Google istemcisi (depoda YOK): ortam KUMRU_GOOGLE_CLIENT_ID / KUMRU_GOOGLE_CLIENT_SECRET, yoksa veri klasöründe
 * oauth.json {"google": {"client_id", "client_secret"}}. Ayarlar'a girilen kimlik her zaman önce gelir. -> {client_id, client_secret?} | null
 */
export function loadGoogleDefault(opts = {}, env = process.env) {
  if (opts.googleDefault !== undefined) return opts.googleDefault; // testler
  let id = env.KUMRU_GOOGLE_CLIENT_ID || '', secret = env.KUMRU_GOOGLE_CLIENT_SECRET || '';
  if (!id && opts.dataDir) {
    try { const g = JSON.parse(fs.readFileSync(path.join(opts.dataDir, 'oauth.json'), 'utf8')).google || {}; id = String(g.client_id || ''); secret = String(g.client_secret || ''); } catch { /* dosya yok */ }
  }
  return /^[\w.-]{1,200}$/.test(id) ? { client_id: id, ...(secret ? { client_secret: secret } : {}) } : null;
}
const CLIENT_KEY = (id) => `oauth_client:${id}`; // Google hesabının yetkilendirildiği istemci kimliği (settings tablosu; yenileme aynı istemciyle)
export const GOOGLE_CALLBACK = '/oauth/google/callback';

const SKEW_MS = 5 * 60 * 1000; // erişim anahtarı bitmeden bu kadar önce yenilenir
const GOOGLE_FLOW_MS = 10 * 60 * 1000;
const MAX_FLOWS = 20;
const rand = () => crypto.randomBytes(32).toString('base64url');
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const errCode = (v) => (/^[a-z_]{1,40}$/.test(String(v || '')) ? v : 'unknown'); // sağlayıcının hata kodu; açıklama metni dışarı verilmez
const REASONS = {
  demo: 'Demo kipinde hesap eklenmez.',
  no_client_id: 'İstemci kimliği girilmemiş. Ayarlar > OAuth bölümüne kendi istemci kimliğinizi kaydedin.',
  not_loopback: 'Google ile giriş yalnız Kumru bu bilgisayarda (127.0.0.1 / localhost) açıkken yapılabilir. Ağdan ya da alan adıyla açılmış Kumru\'da uygulama şifresi kullanın.',
};
const reauthError = (message = 'Giriş süresi dolmuş ya da izin geri alınmış. Hesaba yeniden giriş yapın.') => Object.assign(new Error(message), { code: 'reauth_required' });
const netError = () => Object.assign(new Error('Giriş sunucusuna ulaşılamadı'), { code: 'ECONNECTION' });

export function createOAuth(app) {
  const now = () => (app.opts.now ? app.opts.now() : Date.now());
  const tokens = new Map(); // hesap kimliği -> {token, exp}: erişim anahtarı YALNIZ bellekte durur
  const inflight = new Map(); // hesap kimliği -> süren yenileme (tek uçuş)
  const dead = new Set(); // yenilemesi reddedilen hesaplar: yeniden giriş yapılana dek sağlayıcıya istek atılmaz
  const flows = new Map(); // flow_id -> akış (bellekte, kısa ömürlü)
  const byState = new Map(); // Google "state" -> akış; ilk kullanımda silinir
  const googleDefault = loadGoogleDefault(app.opts);

  /** Sabit uca form gönderir. -> {ok, status, data}. Yanıt gövdesi günlüğe ya da hata iletisine yazılmaz. */
  async function post(url, params) {
    let res;
    try {
      res = await app.fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(params).toString() });
    } catch { throw netError(); }
    let data = null;
    try { data = await res.json(); } catch { /* JSON olmayan yanıt: aşağıda hata sayılır */ }
    if (!data || typeof data !== 'object') data = {};
    return { ok: res.ok && !data.error, status: res.status, data };
  }

  function client(kind) {
    const s = app.settings.get();
    if (kind === 'google' && !s.oauth_google_client_id) return googleDefault;
    const id = kind === 'google' ? s.oauth_google_client_id : s.oauth_microsoft_client_id;
    if (!id) return null;
    const secret = kind === 'google' ? app.settings.googleSecret() : null;
    return { client_id: id, ...(secret ? { client_secret: secret } : {}) };
  }
  /** Belirli bir Google istemci kimliğinin bilgileri: sır yalnız o kimliğe ait bilinen sırsa eklenir (iOS istemcisinin sırrı yoktur). */
  function googleClient(id) {
    const s = app.settings.get();
    const secret = s.oauth_google_client_id === id ? app.settings.googleSecret() : googleDefault?.client_id === id ? googleDefault.client_secret : null;
    return { client_id: id, ...(secret ? { client_secret: secret } : {}) };
  }
  const storedClient = (accountId) => { const v = app.db.prepare('SELECT value FROM settings WHERE key = ?').get(CLIENT_KEY(accountId))?.value; return v ? JSON.parse(v) : null; };

  /** loopbackBase: istek bu makineden geldiyse sunucunun loopback adresi ("http://127.0.0.1:7878"), değilse null (server.js). */
  function availability(kind, loopbackBase) {
    const reason = app.demo ? 'demo' : !client(kind) ? 'no_client_id' : kind === 'google' && !loopbackBase ? 'not_loopback' : null;
    return { available: !reason, reason, message: reason ? REASONS[reason] : null, flow: kind === 'google' ? 'redirect' : 'device_code',
      providers: kind === 'google' ? ['gmail'] : ['outlook', 'microsoft365'], setup: OAUTH_SETUP[kind] };
  }
  function requireAvailable(kind, loopbackBase) {
    const a = availability(kind, loopbackBase);
    if (!a.available) throw new HttpError(409, 'oauth_unavailable', a.message, { reason: a.reason });
  }

  function remember(accountId, tok) {
    tokens.set(accountId, { token: tok.access_token, exp: now() + (Number(tok.expires_in) || 3600) * 1000 });
    return tok.access_token;
  }

  async function refresh(accountId) {
    const a = app.db.prepare("SELECT id, provider, secret_enc FROM accounts WHERE id = ? AND auth = 'oauth'").get(accountId);
    if (!a) throw Object.assign(new Error('hesap yok'), { code: 'no_account' });
    const kind = providerById(a.provider)?.oauth, stored = kind === 'google' && storedClient(a.id), c = stored ? googleClient(stored) : kind && client(kind);
    if (!c) throw reauthError('Bu hesabın OAuth istemci kimliği ayarlardan silinmiş. Kimliği yeniden girin ya da hesaba yeniden giriş yapın.');
    const r = await post(ENDPOINTS[kind].token, { grant_type: 'refresh_token', refresh_token: decrypt(app.key, a.secret_enc), ...c });
    // Bu sırada yeniden giriş yapıldıysa (secret_enc değişti) eski yanıt ne saklanır ne uygulanır: ret de başarı da yeni anahtarı ezmez.
    // inflight'taki kendi sözümüzü beklemek döngü olurdu; önbellekte yoksa yeni anahtarla doğrudan yenilenir.
    if (app.db.prepare('SELECT secret_enc FROM accounts WHERE id = ?').get(accountId)?.secret_enc !== a.secret_enc) return tokens.get(accountId)?.token ?? refresh(accountId);
    if (!r.ok || !r.data.access_token) {
      if (r.status >= 500 || r.status === 429 || r.data.error === 'temporarily_unavailable') throw netError(); // geçici: sonra yeniden denenir
      // invalid_grant vb.: anahtar iptal edilmiş, süresi dolmuş (Microsoft 90 gün, Google test kipinde 7 gün) ya da istemci değişmiş.
      dead.add(accountId); tokens.delete(accountId);
      app.log(`oauth yenileme reddedildi (hesap ${accountId}): ${errCode(r.data.error)}`);
      throw reauthError();
    }
    // Microsoft her yenilemede yeni bir yenileme anahtarı verir; eskisinin yerine o saklanır.
    if (typeof r.data.refresh_token === 'string' && r.data.refresh_token) app.db.prepare('UPDATE accounts SET secret_enc = ? WHERE id = ?').run(encrypt(app.key, r.data.refresh_token), accountId);
    return remember(accountId, r.data);
  }

  /** Geçerli erişim anahtarı; bitmek üzereyse (ya da force) yeniler. Aynı hesap için eşzamanlı çağrılar tek yenileme isteğini paylaşır. */
  function accessToken(accountId, { force = false } = {}) {
    const hit = tokens.get(accountId);
    if (!force && hit && hit.exp - SKEW_MS > now()) return Promise.resolve(hit.token);
    if (dead.has(accountId)) return Promise.reject(reauthError());
    if (!inflight.has(accountId)) inflight.set(accountId, refresh(accountId).finally(() => inflight.delete(accountId)));
    return inflight.get(accountId);
  }

  // ---- akışlar ----
  /** Yeni hesap: {provider?, email, name?}; yeniden giriş: {account_id} (hesap silinmez, yerel veri kalır). */
  function target(kind, body) {
    if (body.account_id != null) {
      const a = app.db.prepare('SELECT * FROM accounts WHERE id = ?').get(Number(body.account_id));
      if (!a) throw new HttpError(404, 'not_found', 'hesap yok');
      if (providerById(a.provider)?.oauth !== kind) throw new HttpError(400, 'bad_request', 'Bu hesabın sağlayıcısı bu giriş türünü desteklemiyor');
      return { account_id: a.id, email: a.username };
    }
    const p = providerById(body.provider ?? (kind === 'google' ? 'gmail' : 'outlook'));
    if (!p || p.oauth !== kind) throw new HttpError(400, 'bad_request', 'provider bu giriş türüne uymuyor');
    const email = String(body.email || '').trim();
    if (!EMAIL.test(email)) throw new HttpError(400, 'bad_request', 'E-posta adresi geçersiz');
    if (app.db.prepare('SELECT 1 FROM accounts WHERE lower(email) = lower(?)').get(email)) throw new HttpError(409, 'account_exists', 'Bu adres zaten ekli');
    return { account_id: null, provider: p.id, email, name: String(body.name || email.split('@')[0]).replace(/[\r\n]/g, ' ').slice(0, 100) };
  }

  function newFlow(kind, fields) {
    for (const [id, f] of flows) {
      if (f.state === 'pending' && now() >= f.exp) end(f, 'expired'); // terk edilmiş (yoklanmamış) akış sınıra sayılmaz
      if (now() > f.exp + GOOGLE_FLOW_MS) { flows.delete(id); if (f.oauthState) byState.delete(f.oauthState); }
    }
    if ([...flows.values()].filter((f) => f.state === 'pending').length >= MAX_FLOWS) throw new HttpError(429, 'too_many_flows', 'Çok fazla bekleyen giriş var; birkaç dakika sonra yeniden deneyin');
    const flow = { id: rand(), kind, state: 'pending', error: null, account_id: null, busy: null, ...fields };
    flows.set(flow.id, flow);
    return flow;
  }
  function end(flow, state, error = null) {
    flow.state = state; flow.error = error;
    flow.device_code = flow.verifier = null; // artık gerekmeyen sırlar bellekten de atılır
    if (flow.oauthState) byState.delete(flow.oauthState);
  }
  const fail = (flow, code, message) => end(flow, 'error', { code, message });

  /** Anahtarlar alındı: IMAP/SMTP'yi erişim anahtarıyla sına, sonra hesabı oluştur ya da yeniden yetkilendir. */
  async function finish(flow, tok) {
    if (typeof tok.refresh_token !== 'string' || !tok.refresh_token) {
      return fail(flow, 'no_refresh_token', 'Sağlayıcı kalıcı giriş anahtarı vermedi. İstemci kaydının türünü ve kapsamlarını denetleyin (Google: "Masaüstü uygulaması"; Microsoft: offline_access).');
    }
    const t = flow.target, p = providerById(t.provider);
    const base = t.account_id ? app.db.prepare('SELECT * FROM accounts WHERE id = ?').get(t.account_id)
      : { imap_host: p.imap.host, imap_port: p.imap.port, imap_security: p.imap.security, smtp_host: p.smtp.host, smtp_port: p.smtp.port, smtp_security: p.smtp.security };
    if (!base) return fail(flow, 'not_found', 'Hesap bu sırada silinmiş');
    const c = { imap_host: base.imap_host, imap_port: base.imap_port, imap_security: base.imap_security, smtp_host: base.smtp_host, smtp_port: base.smtp_port, smtp_security: base.smtp_security,
      username: t.email, accessToken: tok.access_token };
    // Girilen adres IMAP kullanıcı adıdır; tarayıcıda başka bir hesapla giriş yapıldıysa posta sunucusu anahtarı reddeder.
    const r = await probe(app, c);
    if (flow.state !== 'pending') return; // sınama sürerken iptal edildi
    if (!r.ok) {
      const bad = r.imap.ok ? r.smtp : r.imap;
      if (bad.code !== 'auth_failed') return fail(flow, bad.code, bad.message);
      if (r.imap.ok) return fail(flow, 'smtp_auth_failed', 'IMAP girişi başarılı ama SMTP girişi reddedildi. Hesabınızda ya da kurumunuzda SMTP ile gönderim (SMTP AUTH) kapalı olabilir.');
      return fail(flow, 'account_mismatch', `Posta sunucusu bu girişi ${t.email} için kabul etmedi. Tarayıcıda başka bir hesapla giriş yapılmış ya da hesapta IMAP erişimi kapalı olabilir.`);
    }
    let id = t.account_id;
    const enc = encrypt(app.key, tok.refresh_token);
    if (id) {
      app.db.prepare("UPDATE accounts SET auth = 'oauth', secret_enc = ?, is_gmail = ? WHERE id = ?").run(enc, r.is_gmail ? 1 : 0, id);
    } else {
      if (app.db.prepare('SELECT 1 FROM accounts WHERE lower(email) = lower(?)').get(t.email)) return fail(flow, 'account_exists', 'Bu adres zaten ekli');
      id = insertAccount(app, { ...c, provider: t.provider, email: t.email, name: t.name, password: tok.refresh_token, auth: 'oauth' }, r.is_gmail);
    }
    if (flow.kind === 'google') app.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(CLIENT_KEY(id), JSON.stringify(flow.client_id));
    dead.delete(id); remember(id, tok);
    flow.account_id = id;
    end(flow, 'done');
    await restartBackend(app, id); // yeni hesapta ilk eşitleme, yeniden girişte taze anahtarla yeniden bağlanma
    app.emit('accounts', {});
  }

  async function microsoftStart(body) {
    requireAvailable('microsoft');
    const t = target('microsoft', body), c = client('microsoft');
    const r = await post(ENDPOINTS.microsoft.device, { client_id: c.client_id, scope: ENDPOINTS.microsoft.scope })
      .catch(() => { throw new HttpError(502, 'oauth_failed', 'Microsoft giriş sunucusuna ulaşılamadı.'); });
    const d = r.data;
    if (!r.ok || typeof d.device_code !== 'string' || typeof d.user_code !== 'string' || !/^https:\/\//.test(String(d.verification_uri))) {
      throw new HttpError(502, 'oauth_failed', `Microsoft girişi başlatılamadı (${errCode(d.error)}). İstemci kimliğini ve uygulama kaydında "genel istemci akışları"nın açık olduğunu denetleyin.`);
    }
    const interval = clamp(Number(d.interval) || 5, 1, 60), expires = clamp(Number(d.expires_in) || 900, 60, 1800);
    const flow = newFlow('microsoft', { target: t, client_id: c.client_id, device_code: d.device_code, interval, nextPoll: now() + interval * 1000, exp: now() + expires * 1000 });
    return { flow_id: flow.id, state: 'pending', user_code: d.user_code, verification_uri: d.verification_uri, expires_in: expires, interval, email: t.email };
  }

  // Cihaz kodu yoklaması arayüzün durum sorgusuyla ilerler (arka plan zamanlayıcısı yok); sağlayıcıya en çok "interval" saniyede bir gidilir.
  async function advance(flow) {
    if (flow.busy) return flow.busy; // süren yoklama / hesap sınaması: ikinci istek atılmaz
    if (flow.state !== 'pending') return;
    if (now() >= flow.exp) return end(flow, 'expired');
    if (flow.kind !== 'microsoft' || now() < flow.nextPoll) return;
    flow.busy = (async () => {
      const r = await post(ENDPOINTS.microsoft.token, { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: flow.client_id, device_code: flow.device_code });
      if (flow.state !== 'pending') return; // yoklama sürerken iptal edildi
      if (r.ok && r.data.access_token) return finish(flow, r.data);
      const e = r.data.error;
      if (e === 'slow_down') flow.interval = clamp(flow.interval + 5, 1, 120); // RFC 8628 §3.5
      if (e === 'authorization_pending' || e === 'slow_down' || r.status >= 500) flow.nextPoll = now() + flow.interval * 1000;
      else if (e === 'authorization_declined' || e === 'access_denied') end(flow, 'declined');
      else if (e === 'expired_token') end(flow, 'expired');
      else fail(flow, 'oauth_failed', `Microsoft girişi tamamlanamadı (${errCode(e)}).`);
    })().catch((e) => {
      if (e.code === 'ECONNECTION') flow.nextPoll = now() + flow.interval * 1000; // ağ hatası: sonraki aralıkta yeniden
      else { app.log(`oauth akış hatası: ${e.code || e.name}`); if (flow.state === 'pending') fail(flow, 'internal', 'Giriş tamamlanırken beklenmeyen bir hata oluştu.'); }
    }).finally(() => { flow.busy = null; });
    return flow.busy;
  }

  function flowView(flow) {
    const a = flow.state === 'done' ? app.db.prepare('SELECT * FROM accounts WHERE id = ?').get(flow.account_id) : null;
    return { flow_id: flow.id, kind: flow.kind, state: flow.state, expires_in: Math.max(0, Math.ceil((flow.exp - now()) / 1000)),
      ...(flow.kind === 'microsoft' ? { interval: flow.interval } : {}), error: flow.error,
      ...(a ? { account: view(a, app), reauthorized: !!flow.target.account_id } : {}) };
  }
  function getFlow(id) {
    const f = flows.get(String(id));
    if (!f) throw new HttpError(404, 'not_found', 'Böyle bir giriş akışı yok ya da süresi çoktan doldu');
    return f;
  }

  /** loopbackBase: server.js'in hesapladığı, sunucunun KENDİ dinlediği loopback adresi (istekten alınmaz). */
  function googleStart(body, loopbackBase) {
    requireAvailable('google', loopbackBase);
    const t = target('google', body), c = client('google');
    const verifier = rand(), oauthState = rand();
    const flow = newFlow('google', { target: t, client_id: c.client_id, verifier, oauthState, redirect_uri: loopbackBase + GOOGLE_CALLBACK, exp: now() + GOOGLE_FLOW_MS });
    byState.set(oauthState, flow);
    const u = new URL(ENDPOINTS.google.auth);
    u.search = new URLSearchParams({ client_id: c.client_id, redirect_uri: flow.redirect_uri, response_type: 'code', scope: ENDPOINTS.google.scope, state: oauthState,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', login_hint: t.email,
      // Daha önce izin verilmiş hesapta Google yenileme anahtarını yalnız açık onayla yeniden verir (web-server belgesi: access_type, prompt).
      access_type: 'offline', prompt: 'consent' }).toString();
    return { flow_id: flow.id, state: 'pending', auth_url: u.toString(), expires_in: GOOGLE_FLOW_MS / 1000, email: t.email };
  }

  /** Google'ın tarayıcıyı geri gönderdiği uç. Çerezsiz çalışır: güvenlik tek kullanımlık state + PKCE + loopback (server.js). -> akış başarıyla bitti mi */
  async function googleCallback(query) {
    const flow = byState.get(String(query.get('state') || ''));
    if (!flow) return false; // bilinmeyen, süresi geçmiş ya da daha önce kullanılmış state
    byState.delete(flow.oauthState); // tek kullanımlık: hata olsa da ikinci kez kabul edilmez
    if (flow.state !== 'pending') return false;
    if (now() >= flow.exp) { end(flow, 'expired'); return false; }
    const code = query.get('code');
    if (query.get('error') || !code) {
      if (query.get('error') === 'access_denied') end(flow, 'declined'); else fail(flow, 'oauth_failed', `Google girişi tamamlanamadı (${errCode(query.get('error'))}).`);
      return false;
    }
    flow.busy = (async () => {
      const r = await post(ENDPOINTS.google.token, { grant_type: 'authorization_code', code, code_verifier: flow.verifier, redirect_uri: flow.redirect_uri, ...googleClient(flow.client_id) });
      if (flow.state !== 'pending') return;
      if (!r.ok || !r.data.access_token) return fail(flow, 'oauth_failed', `Google girişi tamamlanamadı (${errCode(r.data.error)}). İstemci kimliğini ve sırrını denetleyin.`);
      await finish(flow, r.data);
    })().catch((e) => {
      if (e.code !== 'ECONNECTION') app.log(`oauth akış hatası: ${e.code || e.name}`);
      if (flow.state === 'pending') fail(flow, e.code === 'ECONNECTION' ? 'connect_failed' : 'internal', e.code === 'ECONNECTION' ? 'Google giriş sunucusuna ulaşılamadı.' : 'Giriş tamamlanırken beklenmeyen bir hata oluştu.');
    }).finally(() => { flow.busy = null; });
    await flow.busy;
    return flow.state === 'done';
  }

  /**
   * Mobil akış: uygulama Google'ın yetkilendirme kodunu sistem tarayıcısında PKCE ile kendisi aldı (yönlendirme tersine çevrilmiş
   * istemci kimliği şeması). Motor kodu sabit anahtar ucunda değiştirir, adresi id_token'dan okur, hesabı sınar ve ekler (ya da
   * {account_id} ile yeniden yetkilendirir). Yanıt akış görünümüdür (done | error); aynı akış /api/oauth/flows/:id ile de okunur.
   */
  async function googleExchange(body) {
    if (app.demo) throw new HttpError(409, 'oauth_unavailable', REASONS.demo, { reason: 'demo' });
    const clientId = String(body.client_id || ''), m = GOOGLE_CLIENT_ID.exec(clientId);
    if (!m) throw new HttpError(400, 'bad_request', 'client_id bir Google istemci kimliği olmalı');
    const redirect = String(body.redirect_uri || '');
    if (!redirect.startsWith(`com.googleusercontent.apps.${m[1]}:/`) || !/^[\w.-]+:\/[\w/-]{0,100}$/.test(redirect)) throw new HttpError(400, 'bad_request', 'redirect_uri istemci kimliğinin tersine çevrilmiş şeması olmalı');
    const code = String(body.code || ''), verifier = String(body.code_verifier || '');
    if (!code || code.length > 2048 || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw new HttpError(400, 'bad_request', 'code ve code_verifier (43-128 karakter) gerekli');
    const r = await post(ENDPOINTS.google.token, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect, ...googleClient(clientId) })
      .catch(() => { throw new HttpError(502, 'oauth_failed', 'Google giriş sunucusuna ulaşılamadı.'); });
    if (!r.ok || !r.data.access_token) throw new HttpError(502, 'oauth_failed', `Google girişi tamamlanamadı (${errCode(r.data.error)}).`);
    // id_token doğrudan Google'ın anahtar ucundan TLS ile geldi: imza denetimi gerekmez (OpenID Connect Core 3.1.3.7), aud yine sınanır.
    let claims = {};
    try { claims = JSON.parse(Buffer.from(String(r.data.id_token).split('.')[1], 'base64url').toString('utf8')) || {}; } catch { /* aşağıda */ }
    const email = typeof claims.email === 'string' ? claims.email : '';
    if (claims.aud !== clientId || !email || claims.email_verified === false) throw new HttpError(502, 'oauth_failed', 'Google e-posta adresini vermedi ("openid email" kapsamlarını isteyin).');
    const t = target('google', body.account_id != null ? { account_id: body.account_id } : { email, name: typeof claims.name === 'string' ? claims.name : '' });
    if (t.email.toLowerCase() !== email.toLowerCase()) throw new HttpError(409, 'account_mismatch', `Google'da ${email} ile giriş yapıldı; bu hesap ${t.email}.`);
    const flow = newFlow('google', { target: t, client_id: clientId, exp: now() + GOOGLE_FLOW_MS });
    try { await finish(flow, r.data); } catch (e) {
      app.log(`oauth akış hatası: ${e.code || e.name}`);
      if (flow.state === 'pending') fail(flow, 'internal', 'Giriş tamamlanırken beklenmeyen bir hata oluştu.');
    }
    return flowView(flow);
  }

  return {
    accessToken, googleExchange,
    /** Bağlı Google OAuth hesapları (profil resimleri için People API; avatar.js). */
    googleAccounts: () => app.db.prepare("SELECT id, provider FROM accounts WHERE auth = 'oauth'").all().filter((a) => providerById(a.provider)?.oauth === 'google').map((a) => a.id),
    forget(accountId) { tokens.delete(accountId); dead.delete(accountId); app.db.prepare('DELETE FROM settings WHERE key = ?').run(CLIENT_KEY(accountId)); },
    status: (loopbackBase) => ({ microsoft: availability('microsoft', loopbackBase), google: availability('google', loopbackBase) }),
    microsoftStart, googleStart, googleCallback,
    async flowStatus(id) { const f = getFlow(id); await advance(f); return flowView(f); },
    cancel(id) { const f = getFlow(id); if (f.state === 'pending') end(f, 'cancelled'); return flowView(f); },
  };
}
