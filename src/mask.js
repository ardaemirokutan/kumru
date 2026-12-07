// Masks sensitive numbers before text goes to a cloud model. Order matters: longest patterns first.
const RULES = [
  ['[IBAN]', /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g],
  ['[KART]', /\b(?:\d[ -]?){12,18}\d\b/g],
  ['[TCKN]', /\b[1-9]\d{10}\b/g],
  ['[TELEFON]', /(?:\+\d{1,3}[ .-]?)?\(?0?\d{3}\)?[ .-]?\d{3}[ .-]?\d{2}[ .-]?\d{2}\b/g],
];
const CODE = /((?:kod|code|kodu|şifre|password|pin|otp|token)[^\n\d]{0,40}?)\b([A-Z0-9]{4,8})\b/gi;

export function mask(text) {
  let s = String(text ?? '');
  s = s.replace(CODE, (all, pre, code) => (/\d/.test(code) ? `${pre}[KOD]` : all));
  for (const [label, re] of RULES) s = s.replace(re, label);
  s = s.replace(/\b\d{6}\b/g, '[KOD]'); // bare 6-digit numbers are almost always OTPs in mail
  return s;
}
