// Çeviri: web/js/i18n.js ile aynı davranış (sözlük strings.ts'te, birebir kopya).
import { D as WEB } from './strings';

// Yalnız yerel uygulamada olan metinler (web'de karşılığı yok).
const D: Record<string, [string, string]> = {
  ...WEB,
  // Telefonda adımlar şifre kutusunun yanında değil üstünde durur (web yan yana gösterir).
  'wiz.password.h': ['Normal şifreniz değil; yukarıdaki adımlarla aldığınız özel şifre.', 'Not your normal password; the special one from the steps above.'],
};

export type Lang = 'tr' | 'en';
let cur: Lang = 'tr';
export const lang = (): Lang => cur;

// pref: 'tr' | 'en' | başka (cihaz dili). Cihaz dili Intl'den okunur; RN'de navigator yok.
export function setLang(pref?: string | null): Lang {
  if (pref === 'tr' || pref === 'en') cur = pref;
  else {
    let loc = 'en';
    try { loc = Intl.DateTimeFormat().resolvedOptions().locale || 'en'; } catch { /* Intl yok */ }
    cur = loc.toLowerCase().startsWith('tr') ? 'tr' : 'en';
  }
  return cur;
}

export function t(key: string, vars?: Record<string, string | number> | null, fallback?: string): string {
  const e = D[key];
  let s = e ? e[cur === 'tr' ? 0 : 1] : (fallback ?? key);
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

export const errText = (e: { code?: string; message?: string }): string =>
  (e.code && D[`err.${e.code}`] ? t(`err.${e.code}`) : (e.message || t('err.internal')));
