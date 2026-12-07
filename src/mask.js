// Masks sensitive numbers before text goes to a cloud model. Order matters: longest patterns first.
const RULES = [
  ['[IBAN]', /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g],
  ['[KART]', /\b(?:\d[ -]?){12,18}\d\b/g],
  ['[TCKN]', /\b[1-9]\d{10}\b/g],
  ['[TELEFON]', /(?:\+\d{1,3}[ .-]?)?\(?0?\d{3}\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2}\b/g],
];
const CODE = /((?:kod|code|kodu|şifre|password|pin|otp|token)[^\n\d]{0,40}?)\b([A-Z0-9]{4,8})\b/gi;

function apply(text, label) {
  let s = String(text ?? '');
  s = s.replace(CODE, (all, pre, code) => (/\d/.test(code) ? `${pre}${label('[KOD]', code)}` : all));
  for (const [name, re] of RULES) s = s.replace(re, (v) => label(name, v));
  s = s.replace(/\b\d{6}\b/g, (v) => label('[KOD]', v)); // bare 6-digit numbers are almost always OTPs in mail
  return s;
}

export function mask(text) { return apply(text, (name) => name); }

/**
 * Geri açılabilir maskeleme (metin dönüştürme / çeviri): model yalnız "[KOD#1]" gibi yer tutucuyu görür,
 * çıktıda yer tutucu asıl değerle değiştirilir. Asıl değer makineden çıkmaz.
 */
export function maskReversible(text) {
  const vals = [];
  const out = apply(text, (name, v) => { vals.push(v); return `${name.slice(0, -1)}#${vals.length}]`; });
  return { text: out, restore: (s) => String(s).replace(/\[(?:KOD|IBAN|KART|TCKN|TELEFON)#(\d+)\]/g, (all, n) => vals[n - 1] ?? all) };
}
