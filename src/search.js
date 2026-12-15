// Parses "from:ali has:attachment is:unread fatura" into SQL pieces (always parameterized).
// Columns assume aliases m = messages, f = folders.
const ROLES = ['inbox', 'sent', 'drafts', 'trash', 'spam', 'archive'];

/** Türkçe ı/İ eşdeğerliği: FTS5 (unicode61) ı'yı i'ye katlamaz; dizine ve sorguya aynı katlama uygulanır. */
export const foldTr = (s) => String(s).replace(/[ıİ]/g, 'i');
/** SQL tarafı: Türkçe büyük harfler de küçülür (SQLite lower() yalnız ASCII küçültür). Göç 4 ve FTS eklemesi FTS_FOLD'u kullanır. */
export const FTS_FOLD = (x) => `replace(replace(${x}, 'ı', 'i'), 'İ', 'i')`;
const trLowerSql = (x) => `replace(replace(replace(replace(replace(replace(replace(lower(${x}), 'İ', 'i'), 'ı', 'i'), 'Ç', 'ç'), 'Ğ', 'ğ'), 'Ö', 'ö'), 'Ş', 'ş'), 'Ü', 'ü')`;
const trLower = (s) => foldTr(s).toLowerCase();

// Tırnaklı parça tam ifadedir (önek yok); düz sözcük önek olarak aranır.
function ftsTerm(word) {
  const quoted = /^".*"$/.test(word) && word.length > 1;
  const w = foldTr(word.replace(/"/g, '')).trim();
  return w ? (quoted ? `"${w}"` : `"${w}"*`) : null;
}

// Göreli günler: n takvim günü önceki yerel gece yarısı (sunucu saati). Yaz saati geçişinde gün 23/25 saattir: ms çıkarılmaz.
const RELATIVE = { 'bugün': 0, bugun: 0, today: 0, 'dün': 1, dun: 1, yesterday: 1, hafta: 7, week: 7 };
function day(s, now = Date.now()) {
  const k = s.toLocaleLowerCase('tr');
  if (k in RELATIVE) { const d = new Date(now); d.setDate(d.getDate() - RELATIVE[k]); d.setHours(0, 0, 0, 0); return d.getTime(); }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(s + 'T00:00:00');
  return Number.isFinite(t) ? t : null;
}

/** Önemli göndericiler (ayar vip_senders) SQL alt sorgusu olarak: parametresiz, iki motorda aynı metin. */
export const VIP_SQL = "(SELECT value FROM json_each(COALESCE((SELECT value FROM settings WHERE key = 'vip_senders'), '[]')))";

/** Sayfa boyu: tam sayı, 1..max (kesirli değer aşağı yuvarlanır, 1'in altı 1 olur; sayı değilse varsayılan). */
export function pageSize(v, def = 50, max = 200) {
  const n = Number(v);
  return Number.isFinite(n) && n !== 0 ? Math.min(Math.max(Math.trunc(n), 1), max) : def;
}

/** -> {fts, where, params, filters: [{key, value}] (uygulanan süzgeçler), terms: [metin parçaları]} */
export function parseQuery(q, now = Date.now()) {
  const where = [], params = [], terms = [], filters = [], words = [];
  const tokens = String(q || '').match(/(\w+:"[^"]*"|"[^"]*"|\S+)/g) || [];
  const word = (tok) => { const t = ftsTerm(tok); if (t) { terms.push(t); words.push(tok.replace(/"/g, '')); } };
  for (const tok of tokens) {
    const m = /^(from|to|subject|has|is|in|after|before|category):(.+)$/i.exec(tok);
    if (!m) { word(tok); continue; }
    const key = m[1].toLowerCase(), val = m[2].replace(/^"|"$/g, '');
    const v = trLower(val), lv = val.toLowerCase();
    const t = key === 'after' || key === 'before' ? day(val, now) : null;
    if (key === 'from') { where.push(`(${trLowerSql('m.from_email')} LIKE ? OR ${trLowerSql('m.from_name')} LIKE ?)`); params.push(`%${v}%`, `%${v}%`); }
    else if (key === 'to') { where.push(`(${trLowerSql('m.to_json')} LIKE ? OR ${trLowerSql('m.cc_json')} LIKE ?)`); params.push(`%${v}%`, `%${v}%`); }
    else if (key === 'subject') { where.push(`${trLowerSql('m.subject')} LIKE ?`); params.push(`%${v}%`); }
    else if (key === 'has' && /^(attachment|ek)$/.test(lv)) where.push('m.has_attachments = 1');
    else if (key === 'is' && /^(unread|okunmamış|okunmamis)$/.test(lv)) where.push('m.seen = 0');
    else if (key === 'is' && /^(read|okunmuş|okunmus)$/.test(lv)) where.push('m.seen = 1');
    else if (key === 'is' && /^(starred|yıldızlı|yildizli)$/.test(lv)) where.push('m.flagged = 1');
    else if (key === 'is' && /^(vip|önemli|onemli)$/.test(lv)) where.push(`m.from_email IN ${VIP_SQL}`);
    else if (key === 'in' && ROLES.includes(lv)) { where.push('f.role = ?'); params.push(lv); }
    // Rol değilse klasör adı ya da yolu (ör. in:"Okul/Duyurular").
    else if (key === 'in') { where.push(`(${trLowerSql('f.name')} = ? OR ${trLowerSql('f.path')} = ?)`); params.push(v, v); }
    else if (key === 'category') { where.push('m.category = ?'); params.push(lv); }
    else if (key === 'after' && t != null) { where.push('m.date >= ?'); params.push(t); }
    else if (key === 'before' && t != null) { where.push('m.date < ?'); params.push(t); }
    else { word(tok); continue; }
    filters.push({ key, value: val });
  }
  return { fts: terms.length ? terms.join(' AND ') : null, where, params, filters, terms: words };
}

// For "ask your inbox": OR of meaningful words, so partial matches still rank.
const STOP = new Set('ve veya ile bir bu şu ne mi mı mu mü için gibi kadar daha en çok the a an and or of to in on for is are was what when who which how did does do from my me i ne zaman kim hangi nasıl'.split(' '));
export function questionToFts(question) {
  const words = (foldTr(String(question).toLocaleLowerCase('tr')).match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !STOP.has(w));
  return [...new Set(words)].slice(0, 12).map((w) => `"${w}"*`).join(' OR ') || null;
}
