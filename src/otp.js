// Tek kullanımlık doğrulama kodu algılama (yerel, AI'sız). Yanlış pozitifi düşük tutmak için kod yalnız
// "kod / code / OTP / şifre" gibi bir anahtar sözcüğün yakınında aranır; sipariş no, telefon, tutar, yıl elenir.
const KEY = /(doğrulama|dogrulama|onay|güvenlik|guvenlik|giriş|giris|aktivasyon|tek kullanımlık|tek kullanimlik)\s+(kodu?n?u?z?u?|şifre(niz|si)?|sifre(niz|si)?)|\b(kodunuz|kodun|şifreniz|sifreniz)\b|\b(verification|security|confirmation|login|sign[- ]?in|access|authentication|one[- ]time|2fa)\s+(code|pin|password|passcode)|\b(your|the) code\b|\bcode is\b|\bpasscode\b|\bOTP\b|\bkod(u)?\s*:/i;
const CAND = /(?<![\p{L}\d#/.,:+-])(\d{3}[ -]\d{3}|[A-Z]{1,2}-\d{4,8}|\d{4,8})(?![\d\p{L}]|[.,/:-]\d)/gu;
const NOT_CODE_BEFORE = /(sipariş|siparis|order|fatura|invoice|takip|tracking|kargo|müşteri|musteri|customer|abone|hesap|account|ref(erans)?|tel(efon)?|phone|gsm|no|numara(sı|si)?|number|nr|id|#|\+|yıl|yil|year|©|\(c\))\s*[:.]?\s*$/i;
const KEY_BLOCK = /(takip|sipariş|siparis|promosyon|indirim|kupon|posta|ürün|urun|referans|müşteri|musteri|kampanya|tracking|promo|discount|coupon|order|zip|postal|product|referral|area)\s*$/i;
const MONEY_AFTER = /^\s*(TL|₺|TRY|USD|EUR|\$|€|£|lira|adet|gün|gun|days?|dakika|dk|min(utes?)?|saat|hours?|kb|mb|gb|%)/i;

function pick(s) {
  for (const k of s.matchAll(new RegExp(KEY.source, 'gi'))) {
    // Kod çoğunlukla anahtar sözcükten sonra gelir ("Kodunuz: 123456"); bazen hemen öncesinde ("123456 doğrulama kodunuz").
    const lead = s.slice(Math.max(0, k.index - 20), k.index);
    if (KEY_BLOCK.test(lead) || KEY_BLOCK.test(lead.toLocaleLowerCase('tr'))) continue; // "takip kodu", "discount code"
    const after = s.slice(k.index + k[0].length, k.index + k[0].length + 80), before = s.slice(Math.max(0, k.index - 40), k.index);
    for (const [chunk, base] of [[after, k.index + k[0].length], [before, Math.max(0, k.index - 40)]]) {
      for (const c of chunk.matchAll(CAND)) {
        const at = base + c.index, raw = c[1], digits = raw.replace(/\D/g, '');
        // Boşlukla ayrılmış rakam öbekleri telefon ya da kart numarasıdır.
        if (/\d\s$/.test(s.slice(Math.max(0, at - 2), at)) || /^\s\d/.test(s.slice(at + raw.length, at + raw.length + 2))) continue;
        if (chunk === before && !/^\s*(is your( \S+)?|is|=|:|-)?\s*$/i.test(chunk.slice(c.index + raw.length))) continue;
        const left = s.slice(Math.max(0, at - 16), at);
        if (NOT_CODE_BEFORE.test(left) || NOT_CODE_BEFORE.test(left.toLocaleLowerCase('tr')) || MONEY_AFTER.test(s.slice(at + raw.length, at + raw.length + 10))) continue;
        if (/^[₺$€£]\s*$/.test(s.slice(Math.max(0, at - 2), at))) continue;
        // Dört haneli yıl (1990-2039) ancak arada ayraç varsa ("kod: 2024", "code is 2024") kod sayılır.
        if (/^(19[89]\d|20[0-3]\d)$/.test(digits) && !(chunk === after && /^\s*(is|:|=)?\s*$/i.test(chunk.slice(0, c.index)) && /(is|:|=)\s*$/i.test(k[0] + chunk.slice(0, c.index)))) continue;
        return raw.replace(/\s/g, '');
      }
    }
  }
  return null;
}

/** -> kod metni ("123456", "G-482913") ya da null. */
export function detectCode(subject, text) {
  return pick(String(subject || '')) || pick(String(text || '').slice(0, 3000).replace(/[ \t]*\r?\n[ \t]*/g, ' '));
}
