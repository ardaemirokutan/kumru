// Parses "from:ali has:attachment is:unread fatura" into SQL pieces (always parameterized).
// Columns assume aliases m = messages, f = folders.
const ROLES = ['inbox', 'sent', 'drafts', 'trash', 'spam', 'archive'];

function ftsTerm(word) {
  const w = word.replace(/"/g, '').trim();
  return w ? `"${w}"*` : null;
}

function day(s) {
  const t = Date.parse(s + 'T00:00:00');
  return Number.isFinite(t) ? t : null;
}

/** Sayfa boyu: tam sayı, 1..max (kesirli değer aşağı yuvarlanır, 1'in altı 1 olur; sayı değilse varsayılan). */
export function pageSize(v, def = 50, max = 200) {
  const n = Number(v);
  return Number.isFinite(n) && n !== 0 ? Math.min(Math.max(Math.trunc(n), 1), max) : def;
}

export function parseQuery(q) {
  const where = [], params = [], terms = [];
  const tokens = String(q || '').match(/(\w+:"[^"]*"|"[^"]*"|\S+)/g) || [];
  for (const tok of tokens) {
    const m = /^(from|to|subject|has|is|in|after|before|category):(.+)$/i.exec(tok);
    if (!m) { const t = ftsTerm(tok); if (t) terms.push(t); continue; }
    const key = m[1].toLowerCase(), val = m[2].replace(/^"|"$/g, '');
    const v = val.toLowerCase();
    if (key === 'from') { where.push('(lower(m.from_email) LIKE ? OR lower(m.from_name) LIKE ?)'); params.push(`%${v}%`, `%${v}%`); }
    else if (key === 'to') { where.push('(lower(m.to_json) LIKE ? OR lower(m.cc_json) LIKE ?)'); params.push(`%${v}%`, `%${v}%`); }
    else if (key === 'subject') { where.push('lower(m.subject) LIKE ?'); params.push(`%${v}%`); }
    else if (key === 'has' && /^(attachment|ek)$/.test(v)) where.push('m.has_attachments = 1');
    else if (key === 'is' && /^(unread|okunmamış|okunmamis)$/.test(v)) where.push('m.seen = 0');
    else if (key === 'is' && /^(read|okunmuş|okunmus)$/.test(v)) where.push('m.seen = 1');
    else if (key === 'is' && /^(starred|yıldızlı|yildizli)$/.test(v)) where.push('m.flagged = 1');
    else if (key === 'in' && ROLES.includes(v)) { where.push('f.role = ?'); params.push(v); }
    else if (key === 'category') { where.push('m.category = ?'); params.push(v); }
    else if (key === 'after' && day(val) != null) { where.push('m.date >= ?'); params.push(day(val)); }
    else if (key === 'before' && day(val) != null) { where.push('m.date < ?'); params.push(day(val)); }
    else { const t = ftsTerm(tok); if (t) terms.push(t); }
  }
  return { fts: terms.length ? terms.join(' AND ') : null, where, params };
}

// For "ask your inbox": OR of meaningful words, so partial matches still rank.
const STOP = new Set('ve veya ile bir bu şu ne mi mı mu mü için gibi kadar daha en çok the a an and or of to in on for is are was what when who which how did does do from my me i ne zaman kim hangi nasıl'.split(' '));
export function questionToFts(question) {
  const words = (String(question).toLocaleLowerCase('tr').match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !STOP.has(w));
  return [...new Set(words)].slice(0, 12).map((w) => `"${w}"*`).join(' OR ') || null;
}
