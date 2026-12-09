// Hesap ekleme / sınama / silme.
import { PROVIDERS, providerById } from './providers.js';
import { HttpError } from './http-error.js';
import { encrypt } from './secret.js';
import { tx } from './db.js';
import { deleteMessages } from './store.js';
import { testConnection, isLoopbackHost } from './imap.js';

export const EMAIL = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$|^\[[0-9a-f:]+\]$/i;
const DEMO_FOLDERS = [['INBOX', 'inbox'], ['Drafts', 'drafts'], ['Sent', 'sent'], ['Archive', 'archive'], ['Spam', 'spam'], ['Trash', 'trash']];

function server(v, label) {
  if (!v || typeof v !== 'object') throw new HttpError(400, 'bad_request', `${label} sunucu ayarı gerekli`);
  const host = String(v.host || '').trim(), port = Number(v.port), security = v.security;
  if (!HOST.test(host)) throw new HttpError(400, 'bad_request', `${label} sunucu adı geçersiz`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HttpError(400, 'bad_request', `${label} portu geçersiz`);
  if (!['tls', 'starttls', 'none'].includes(security)) throw new HttpError(400, 'bad_request', `${label} güvenlik türü tls, starttls ya da none olmalı`);
  // Şifresiz bağlantı yalnız aynı makinedeki sunucuya (ör. Proton Bridge, test sunucusu).
  if (security === 'none' && !isLoopbackHost(host)) throw new HttpError(400, 'insecure_not_allowed', 'Şifrelemesiz bağlantıya yalnız bu makinedeki sunucular için izin verilir');
  return { host, port, security };
}

export function resolveConfig(body) {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'bad_request', 'JSON nesnesi gerekli');
  const p = providerById(body.provider);
  if (!p) throw new HttpError(400, 'bad_request', `provider şunlardan biri olmalı: ${PROVIDERS.map((x) => x.id).join(', ')}`);
  if (p.oauth_only) throw new HttpError(400, 'oauth_only', `${p.name} şifreyle eklenemez; "Microsoft ile giriş" akışını kullanın (POST /api/oauth/microsoft/start)`);
  const email = String(body.email || '').trim();
  if (!EMAIL.test(email)) throw new HttpError(400, 'bad_request', 'E-posta adresi geçersiz');
  if (typeof body.password !== 'string' || !body.password) throw new HttpError(400, 'bad_request', 'Şifre gerekli');
  const imap = p.imap || server(body.imap, 'IMAP'), smtp = p.smtp || server(body.smtp, 'SMTP');
  return {
    provider: p.id, email, name: String(body.name || email.split('@')[0]).replace(/[\r\n]/g, ' ').slice(0, 100),
    // Google uygulama şifresini dörtlü öbeklerle gösterir; kopyalanan boşluklar şifrenin parçası değildir.
    username: String(body.username || email), password: p.id === 'gmail' ? body.password.replace(/\s+/g, '') : body.password,
    imap_host: imap.host, imap_port: imap.port, imap_security: imap.security,
    smtp_host: smtp.host, smtp_port: smtp.port, smtp_security: smtp.security,
  };
}

// status: hesap satırında gösterilecek bağlantı durumu (bkz. imap.js setStatus); demo ve testte hep "connected".
export const view = (a, app) => ({
  auth: a.auth || 'password', // 'oauth' hesapta auth_error = "yeniden giriş gerekli" (bkz. oauth.js)
  status: (!app || app.demo || app.opts.backend ? null : app.backends.get(a.id)?.status) || { state: 'connected', error: null, last_sync: null },
  id: a.id, name: a.name, email: a.email, provider: a.provider, username: a.username, signature: a.signature, is_gmail: !!a.is_gmail,
  imap: { host: a.imap_host, port: a.imap_port, security: a.imap_security }, smtp: { host: a.smtp_host, port: a.smtp_port, security: a.smtp_security },
  school_suggestion: schoolSuggestion(a),
});
// Okul hesabı olabilir (Microsoft 365 ya da .edu/.k12 alanı): arayüz "Bu alanı Okul'a ekle?" diye sorar (school_domains'te yoksa).
export function schoolSuggestion(a) {
  const d = String(a.email || '').toLowerCase().split('@')[1] || '';
  return d && (a.provider === 'microsoft365' || /(^|\.)(edu|k12)(\.[a-z]{2,3})*$/.test(d)) ? d : null;
}
export const listAccounts = (app) => app.db.prepare('SELECT * FROM accounts ORDER BY id').all().map((a) => view(a, app));

export const probe = (app, c) => (app.opts.testConnection || testConnection)(c); // testler sahte sınama verir

export async function testAccount(app, body) {
  const c = resolveConfig(body);
  if (app.demo) return { ok: true, imap: { ok: true }, smtp: { ok: true }, is_gmail: false, demo: true };
  return probe(app, c);
}

export async function addAccount(app, body) {
  const c = resolveConfig(body);
  if (app.db.prepare('SELECT 1 FROM accounts WHERE lower(email) = lower(?)').get(c.email)) throw new HttpError(409, 'account_exists', 'Bu adres zaten ekli');
  const t = app.demo ? { ok: true, is_gmail: false } : await probe(app, c);
  if (!t.ok) throw new HttpError(422, 'connection_failed', (t.imap.ok ? t.smtp : t.imap).message, { imap: t.imap, smtp: t.smtp });
  const id = insertAccount(app, c, t.is_gmail);
  if (app.demo) for (const [path, role] of DEMO_FOLDERS) app.db.prepare('INSERT INTO folders (account_id, path, name, role) VALUES (?,?,?,?)').run(id, path, path, role);
  else app.backend(id).start();
  app.emit('accounts', {});
  return view(app.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id), app);
}

export function insertAccount(app, c, isGmail = false) {
  return Number(app.db.prepare(`INSERT INTO accounts (name, email, provider, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username, secret_enc, signature, is_gmail, created_at, auth)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(c.name, c.email, c.provider, c.imap_host, c.imap_port, c.imap_security, c.smtp_host, c.smtp_port, c.smtp_security,
    c.username, encrypt(app.key, c.password), c.signature || '', isGmail ? 1 : 0, Date.now(), c.auth || 'password').lastInsertRowid);
}

/**
 * name / signature doğrudan; password, username, imap, smtp (bağlantı bilgisi) önce sınanır, başarılıysa saklanır ve bağlantı
 * yeniden kurulur; başarısızsa hiçbir şey değişmez. Yerel postalar, kurallar, ertelemeler yerinde kalır. Şifre hiçbir yanıtta dönmez.
 */
export async function updateAccount(app, id, body) {
  const a = app.db.prepare('SELECT * FROM accounts WHERE id = ?').get(Number(id));
  if (!a) throw new HttpError(404, 'not_found', 'hesap yok');
  const b = body || {};
  for (const k of Object.keys(b)) if (!['name', 'signature', 'password', 'username', 'imap', 'smtp'].includes(k)) throw new HttpError(400, 'bad_request', `değiştirilemeyen alan: ${k}`);
  for (const k of ['name', 'signature']) {
    if (b[k] != null && (typeof b[k] !== 'string' || b[k].length > 5000 || (k === 'name' && /[\r\n]/.test(b[k])))) throw new HttpError(400, 'bad_request', `${k} geçersiz`);
  }
  if (a.auth === 'oauth' && ['password', 'username', 'imap', 'smtp'].some((k) => b[k] !== undefined)) {
    throw new HttpError(400, 'oauth_account', 'Bu hesap OAuth ile bağlı: şifre ya da sunucu ayarı değiştirilemez; yeniden giriş akışını kullanın');
  }
  const conn = {};
  if (b.password !== undefined) {
    if (typeof b.password !== 'string' || !b.password || b.password.length > 1000) throw new HttpError(400, 'bad_request', 'Şifre gerekli');
    conn.password = a.provider === 'gmail' ? b.password.replace(/\s+/g, '') : b.password;
  }
  if (b.username !== undefined) {
    if (typeof b.username !== 'string' || !b.username.trim() || b.username.length > 320 || /[\r\n]/.test(b.username)) throw new HttpError(400, 'bad_request', 'username geçersiz');
    conn.username = b.username.trim();
  }
  for (const [k, label] of [['imap', 'IMAP'], ['smtp', 'SMTP']]) {
    if (b[k] === undefined) continue;
    if (a.provider !== 'other') throw new HttpError(400, 'bad_request', 'Sunucu ayarı yalnız "Diğer" sağlayıcılı hesapta değiştirilebilir');
    const v = server(b[k], label);
    Object.assign(conn, { [`${k}_host`]: v.host, [`${k}_port`]: v.port, [`${k}_security`]: v.security });
  }
  for (const k of Object.keys(conn)) if (k !== 'password' && conn[k] === a[k]) delete conn[k]; // değişmeyen ayar değişiklik sayılmaz
  // Kayıtlı şifre yalnız kaydedildiği sunucu + kullanıcı adına gider: bunlardan biri değişiyorsa şifre aynı istekte verilmelidir
  // (yoksa kayıtlı şifre istekte yazan başka bir sunucuya gönderilmiş olurdu; AI anahtarındaki kuralın aynısı).
  if (Object.keys(conn).some((k) => k !== 'password') && conn.password === undefined) {
    throw new HttpError(400, 'password_required', 'Sunucu, port, güvenlik türü ya da kullanıcı adı değişirken şifre de yeniden girilmelidir; kayıtlı şifre başka sunucuya gönderilmez');
  }
  let isGmail = a.is_gmail;
  if (Object.keys(conn).length) {
    const next = { ...a, ...conn, password: conn.password };
    if (!app.demo) {
      const t = await probe(app, next);
      if (!t.ok) throw new HttpError(422, 'connection_failed', (t.imap.ok ? t.smtp : t.imap).message, { imap: t.imap, smtp: t.smtp });
      isGmail = t.is_gmail ? 1 : 0;
    }
  }
  tx(app.db, () => {
    const set = (col, v) => app.db.prepare(`UPDATE accounts SET ${col} = ? WHERE id = ?`).run(v, a.id); // sütun adı sabit listeden
    for (const k of ['name', 'signature']) if (b[k] != null) set(k, b[k]);
    for (const [k, v] of Object.entries(conn)) if (k === 'password') set('secret_enc', encrypt(app.key, v)); else set(k, v);
    if (Object.keys(conn).length) set('is_gmail', isGmail);
  });
  // Yeni bilgilerle bağlantı baştan kurulur (kimlik hatasında bekleyen 15 dakikalık yeniden deneme beklenmez).
  if (Object.keys(conn).length) await restartBackend(app, a.id);
  app.emit('accounts', {});
  return view(app.db.prepare('SELECT * FROM accounts WHERE id = ?').get(a.id), app);
}

export async function restartBackend(app, id) {
  if (app.demo || app.opts.backend) return;
  const old = app.backends.get(id);
  if (old) { await old.stop(); app.backends.delete(id); }
  app.backend(id).start();
}

export async function deleteAccount(app, id) {
  const a = app.db.prepare('SELECT id FROM accounts WHERE id = ?').get(Number(id));
  if (!a) throw new HttpError(404, 'not_found', 'hesap yok');
  const b = app.backends.get(a.id);
  if (b) { await b.stop(); app.backends.delete(a.id); }
  app.oauth.forget(a.id);
  tx(app.db, () => {
    deleteMessages(app.db, app.db.prepare('SELECT id FROM messages WHERE account_id = ?').all(a.id).map((r) => r.id));
    app.db.prepare('DELETE FROM threads WHERE account_id = ?').run(a.id);
    app.db.prepare('DELETE FROM drafts WHERE account_id = ?').run(a.id);
    app.db.prepare('DELETE FROM accounts WHERE id = ?').run(a.id);
  });
  app.emit('accounts', {});
  app.emit('mail', {});
  return { ok: true };
}
