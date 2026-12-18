// Biçimlendirme yardımcıları: web/js/store.js ile aynı kurallar.
import { lang, t } from './i18n';
import { HUES } from './theme';
import type { Addr, Thread } from './api';

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(lang(), o);
// Motordan null / bozuk tarih gelebilir: Intl.format geçersiz tarihte RangeError ("Invalid time value") atar, ekranı düşürür.
const dateOf = (ms: number | null | undefined) => { const d = new Date(typeof ms === 'number' ? ms : NaN); return isNaN(d.getTime()) ? null : d; };
export function fmtShort(ms: number | null | undefined, now = new Date()): string {
  const d = dateOf(ms);
  if (!d) return '';
  if (d.toDateString() === now.toDateString()) return fmt({ hour: '2-digit', minute: '2-digit' }).format(d);
  if (d.getFullYear() === now.getFullYear()) return fmt({ day: 'numeric', month: 'short' }).format(d);
  return fmt({ day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}
/** Göreli zaman ("2 dk önce"); bir günden eskiyse kısa tarih. Eşitleme durumu satırları için. */
export function ago(ms: number, now = Date.now()): string {
  const m = Math.floor((now - ms) / 60000);
  if (m < 1) return t('ago.now');
  if (m < 60) return t('ago.m', { n: m });
  if (m < 24 * 60) return t('ago.h', { n: Math.floor(m / 60) });
  return fmtShort(ms, new Date(now));
}
export const fmtFull = (ms: number | null | undefined) => { const d = dateOf(ms); return d ? fmt({ weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d) : ''; };
export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
export const nameOf = (a?: Addr | null) => a?.name || a?.email || '';
export const addrText = (a: Addr) => (a.name ? `${a.name} <${a.email}>` : a.email);

export function avatarColor(email: string): string {
  let x = 0; for (const c of String(email).toLowerCase()) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[x % HUES.length];
}
export function initials(a?: Addr | null): string {
  const s = (a?.name || a?.email || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/);
  return ((s[0]?.[0] || '?') + (s.length > 1 ? s[s.length - 1][0] : '')).toLocaleUpperCase(lang());
}
// Satırda gösterilecek kişiler: kullanıcının kendi adresleri dışındakiler (web/js/app.js people()).
export function people(th: Thread, mine: Set<string>) {
  const others = th.participants.filter((p) => !mine.has(p.email.toLowerCase()));
  const list = others.length ? others : th.participants;
  const names = list.map((p) => (list.length > 1 ? nameOf(p).split(' ')[0] : nameOf(p)));
  return { first: list[0], text: names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '') };
}
// Doğrulama kodu bir günden eskiyse satırda gösterilmez (web ile aynı karar).
export const freshOtp = (th: Thread, now = Date.now()) => (th.otp && now - th.otp.date < 86400e3 ? th.otp : null);
// OpenRouter dönüş adresi. app.config'te scheme dizi olabilir (Google istemci şeması eklenince); birincil şema ilk öğedir, varsayılan 'kumru'.
export const openRouterCallback = (scheme: unknown) => `${[scheme].flat()[0] || 'kumru'}://openrouter`;

/** "Paylaş" metni: konu, gönderen, tarih ve düz metin gövde (RN Share; dosya/.eml paylaşımı yerel modül ister). */
export const shareText = (m: { from: Addr; date: number; text: string }) => `${nameOf(m.from)} <${m.from.email}> · ${fmtFull(m.date)}\n\n${m.text.trim()}`;
