// Ortak durum, komut kaydı ve biçimlendirme yardımcıları.
import { lang, t } from './i18n.js';

export const S = {
  session: null, settings: null, ai: { configured: false, features: {} },
  accounts: [], folders: [], counts: { inbox: {} },
  route: { box: 'inbox', tab: 'important' }, threads: [], cursor: null, loading: false, listError: null,
  drafts: [], outbox: [], screener: { senders: [], blocked: [] },
  thread: null, lastUndo: null, narrow: false, sse: 'off', sync: {},
  sel: new Set(), selTouch: false, searches: [], templates: [],
};
// Modüller birbirini içe aktarmadan çağırabilsin diye: cmd.openCompose(...) vb.
export const cmd = { tools: {} };   // tools: liste sütununda açılan araç ekranları (tools.js kaydeder)
export const CATS = ['important', 'other', 'newsletter', 'notification', 'invoice', 'school'];
// Okul sekmesi (yerel uygulamayla aynı kural): okul alan adı tanımlıysa, okunmamış okul postası varsa ya da gelen kutusunda hiç okul postası varsa (S.schoolSeen) görünür.
export const tabCats = () => CATS.filter((c) => c !== 'school' || S.settings?.school_domains?.length || S.counts.inbox?.school || S.schoolSeen || S.route.tab === 'school');
export const aiOn = (f) => !!(S.ai.configured && S.ai.features[f]);
export const account = (id) => S.accounts.find((a) => a.id === id);
// Hesap durumu (API.md §4): düzey + ne oldu + ne yapmalı.
const ST_LEVEL = { connecting: 'sync', syncing: 'sync', connected: 'ok', auth_error: 'err', offline: 'warn', error: 'err' };
export function accStatus(a) {
  const st = a?.status || {}, state = st.state || 'connected', code = st.error?.code;
  const fixKey = state === 'auth_error' ? 'auth_error' : state === 'offline' ? 'offline' : code === 'over_quota' || code === 'too_many_connections' ? code : state === 'error' ? 'error' : null;
  // OAuth hesabında sorun şifre değil, süresi dolmuş/geri alınmış izindir: çözüm "Yeniden giriş yap".
  if (state === 'auth_error' && a?.auth === 'oauth') return { state, level: ST_LEVEL[state] || 'ok', text: t('acc.st.reauth'), fix: t('acc.fix.reauth'), short: t('acc.short.reauth'), detail: '', last: st.last_sync || null };
  return { state, level: ST_LEVEL[state] || 'ok', text: t(`acc.st.${state}`, null, state), fix: fixKey ? t(`acc.fix.${fixKey}`) : '', short: fixKey ? t(`acc.short.${fixKey}`) : '', detail: state === 'error' && !fixKey?.includes('_') ? st.error?.message || '' : '', last: st.last_sync || null };
}
// İlk eşitleme sürüyor mu (liste boşken "postalar getiriliyor" göstermek için)?
export const firstSync = (accId) => S.accounts.some((a) => (!accId || a.id === accId) && ['connecting', 'syncing'].includes(a.status?.state) && !a.status.last_sync);
export const myEmails = () => new Set(S.accounts.map((a) => a.email.toLowerCase()));

const fmt = (o) => new Intl.DateTimeFormat(lang(), o);
export function fmtShort(ms) {
  const d = new Date(ms), n = new Date();
  if (d.toDateString() === n.toDateString()) return fmt({ hour: '2-digit', minute: '2-digit' }).format(d);
  if (d.getFullYear() === n.getFullYear()) return fmt({ day: 'numeric', month: 'short' }).format(d);
  return fmt({ day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}
export const fmtFull = (ms) => fmt({ weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
export const fmtDay = (ymd) => { const [y, m, d] = String(ymd).split('-').map(Number); return fmt({ weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(y, m - 1, d)); };
export const fmtTime = (ms) => fmt({ hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
export const fmtWhen = (ms) => fmt({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
export function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}
export const nameOf = (a) => a?.name || a?.email || '';
export const addrText = (a) => (a.name ? `${a.name} <${a.email}>` : a.email);

// Erteleme ve "sonra gönder" için hazır zamanlar.
export function timeOptions() {
  const n = new Date(), out = [];
  const at = (days, hh) => { const d = new Date(n); d.setDate(d.getDate() + days); d.setHours(hh, 0, 0, 0); return d.getTime(); };
  if (n.getHours() < 17) out.push({ label: t('time.tonight'), at: at(0, 18) });
  else out.push({ label: t('time.in3h'), at: Date.now() + 3 * 3600e3 });
  out.push({ label: t('time.tomorrow'), at: at(1, 8) });
  const dow = n.getDay();
  if (dow >= 1 && dow <= 4) out.push({ label: t('time.weekend'), at: at(6 - dow, 9) });
  out.push({ label: t('time.nextweek'), at: at(((8 - dow) % 7) || 7, 8) });
  return out;
}
// datetime-local için yerel "YYYY-MM-DDTHH:MM"
export const localInput = (ms) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };

const HUES = ['#0064e6', '#c2410c', '#15803d', '#be185d', '#0e7490', '#b45309', '#4f46e5', '#b91c1c', '#0f766e', '#6d28d9'];
export function avatarColor(email) {
  let x = 0; for (const c of String(email).toLowerCase()) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[x % HUES.length];
}
export function initials(a) {
  const s = (a?.name || a?.email || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/);
  return ((s[0]?.[0] || '?') + (s.length > 1 ? s[s.length - 1][0] : '')).toLocaleUpperCase(lang());
}
