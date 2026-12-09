// Rule-based split inbox, used when AI is off (and as the starting point when it is on).
export const CATEGORIES = ['important', 'other', 'newsletter', 'notification', 'invoice', 'school'];
// Okul duyurusu kalıbı (konu): okul alan adı ayarlanmamış olsa da e-Okul, veli bilgilendirmesi, karne gibi postalar.
const SCHOOL = /(^|[^a-zçğıöşü])((e-?okul|veli bilgilendirme|okul duyurusu|karne)([^a-zçğıöşü]|$)|veli toplant)/i;

/** Gönderen alanı (ya da alt alanı) okul alan adlarından biri mi (ayar: school_domains). */
export function schoolDomain(from, domains) {
  const f = String(from || '').toLowerCase();
  return (domains || []).some((d) => f.endsWith('@' + d) || f.endsWith('.' + d));
}

const INVOICE = /\b(fatura|faturanız|invoice|receipt|makbuz|dekont|ekstre|statement|e-arşiv|ödeme alındı|payment received)\b/i;
const NOREPLY = /^(no-?reply|do-?not-?reply|noreply|notifications?|alerts?|bildirim|info|mailer-daemon|postmaster|security|account)[@+.-]/i;
const CODE = /\b(doğrulama kodu|verification code|security code|giriş kodu|one-time|tek kullanımlık|OTP)\b/i;
// "Yanıt bekliyor" yalnız kişiden gelene: rol/kurum adresleri (satış, destek, bilgi, sipariş...) kişi sayılmaz.
const ROLE = /^(satis|satış|sales|marketing|pazarlama|kampanya|campaign|promo|promotions?|offers?|firsat|fırsat|news|newsletter|bulten|bülten|haber|duyuru|anket|survey|hello|merhaba|team|ekip|destek|support|help|yardim|yardım|musteri|müşteri|customer|guvenlik|güvenlik|billing|siparis|sipariş|orders?|shop|store|magaza|mağaza|bilgi|iletisim|iletişim|contact|kargo|shipping|careers|kariyer)[@+.-]/i;
const INVITE = /^(davet|invitation|updated invitation|güncellenmiş davet)\s*:/i;
// Gerçek soru ya da istek (bağlantılardaki "?" sayılmaz, alıntı kısmı atılır).
const ASKS = /\?|lütfen|could you|can you|would you|let me know|haber ver|dönüş yap/i;

/** Yanıt beklenebilecek posta mı: kişiden (otomatik/rol adresi değil), kullanıcıya doğrudan Kime'de, takvim daveti değil. */
export function replyCandidate(m, myEmails) {
  const from = (m.from_email || '').toLowerCase();
  return !NOREPLY.test(from) && !ROLE.test(from) && !myEmails?.has(from) && (m.to || []).some((a) => myEmails?.has((a.email || '').toLowerCase()))
    && !INVITE.test(m.subject || '') && !(m.attachments || []).some((a) => /\.ics$/i.test(a.filename || ''));
}

/** m: {from_email, subject, text, headers(Map-like get), to:[{email}], attachments:[{filename}]}, ctx: {myEmails:Set, isContact(email), schoolDomains:[alan]} */
export function classify(m, ctx = {}) {
  const h = (k) => (m.headers?.get?.(k) ?? '').toString();
  const subject = m.subject || '';
  const from = (m.from_email || '').toLowerCase();
  const body = (m.text || '').slice(0, 4000);
  const bulk = !!(h('list-unsubscribe') || h('list-id')) || /^(bulk|list|junk)$/i.test(h('precedence').trim());
  const auto = /^auto-/i.test(h('auto-submitted').trim()) || NOREPLY.test(from);
  const attNames = (m.attachments || []).map((a) => a.filename || '').join(' ');

  let category;
  if (schoolDomain(from, ctx.schoolDomains) || SCHOOL.test(subject)) category = 'school';
  else if (INVOICE.test(subject) || /fatura|invoice|receipt/i.test(attNames) || (auto && INVOICE.test(body.slice(0, 800)))) category = 'invoice';
  else if (bulk) category = 'newsletter';
  else if (auto || CODE.test(subject) || CODE.test(body.slice(0, 500))) category = 'notification';
  else {
    const toMe = (m.to || []).some((a) => ctx.myEmails?.has((a.email || '').toLowerCase()));
    category = ctx.isContact?.(from) || toMe ? 'important' : 'other';
  }
  const asks = ASKS.test(body.split(/\n>|\nOn .* wrote:|\n.* yazdı:/)[0].replace(/https?:\/\/\S+/g, ''));
  const needs_reply = category === 'important' && asks && replyCandidate(m, ctx.myEmails) ? 1 : 0;
  return { category, needs_reply };
}

// Kullanıcı / AI kuralları: {match:{from?, from_domain?, to?, subject_contains?, body_contains?}, category?, actions?:{archive?, mark_read?, star?}}
// AI yalnız kategori kuralı önerir; arşivle/okundu/yıldız eylemlerini yalnız kullanıcı elle kurar.
export const RULE_ACTIONS = ['archive', 'mark_read', 'star'];
export function ruleMatches(rule, m) {
  const mt = rule.match || {};
  const from = (m.from_email || '').toLowerCase();
  const checks = [];
  if (mt.from) checks.push(from === String(mt.from).toLowerCase());
  if (mt.from_domain) { const d = String(mt.from_domain).toLowerCase().replace(/^@/, ''); checks.push(from.endsWith('@' + d) || from.endsWith('.' + d)); }
  if (mt.subject_contains) checks.push((m.subject || '').toLocaleLowerCase('tr').includes(String(mt.subject_contains).toLocaleLowerCase('tr')));
  if (mt.to) { const t = String(mt.to).toLowerCase(); checks.push((m.to || []).some((a) => (a.email || '').toLowerCase().includes(t))); }
  if (mt.body_contains) checks.push((m.text || '').toLocaleLowerCase('tr').includes(String(mt.body_contains).toLocaleLowerCase('tr')));
  return checks.length > 0 && checks.every(Boolean);
}

export function validateRule(r) {
  if (!r || typeof r !== 'object') return 'kural nesne olmalı';
  const acts = r.actions == null ? {} : r.actions;
  if (typeof acts !== 'object' || Array.isArray(acts)) return 'actions nesne olmalı';
  for (const [k, v] of Object.entries(acts)) if (!RULE_ACTIONS.includes(k) || typeof v !== 'boolean') return `bilinmeyen eylem: ${k}`;
  const hasAction = RULE_ACTIONS.some((k) => acts[k]);
  if (r.category == null ? !hasAction : !CATEGORIES.includes(r.category)) return hasAction || r.category != null ? 'category geçersiz' : 'category ya da en az bir eylem gerekli';
  const mt = r.match;
  if (!mt || typeof mt !== 'object') return 'match gerekli';
  const keys = Object.keys(mt).filter((k) => mt[k] != null && mt[k] !== '');
  if (!keys.length) return 'match en az bir koşul içermeli';
  for (const k of keys) {
    if (!['from', 'from_domain', 'to', 'subject_contains', 'body_contains'].includes(k)) return `bilinmeyen koşul: ${k}`;
    if (typeof mt[k] !== 'string' || mt[k].length > 200) return `${k} metin olmalı`;
  }
  return null;
}
