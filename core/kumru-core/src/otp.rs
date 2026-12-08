// Tek kullanımlık doğrulama kodu algılama (yerel, AI'sız; Node karşılığı src/otp.js). Kod yalnız "kod / code / OTP / şifre" gibi
// bir anahtar sözcüğün yakınında aranır; sipariş no, telefon, tutar, yıl elenir.
use crate::util::{cut, tr_lower};
use crate::{fre, re};

const KEY: &str = r"(?i)(doğrulama|dogrulama|onay|güvenlik|guvenlik|giriş|giris|aktivasyon|tek kullanımlık|tek kullanimlik)\s+(kodu?n?u?z?u?|şifre(niz|si)?|sifre(niz|si)?)|(?-u:\b)(kodunuz|kodun|şifreniz|sifreniz)(?-u:\b)|(?-u:\b)(verification|security|confirmation|login|sign[- ]?in|access|authentication|one[- ]time|2fa)\s+(code|pin|password|passcode)|(?-u:\b)(your|the) code(?-u:\b)|(?-u:\b)code is(?-u:\b)|(?-u:\b)passcode(?-u:\b)|(?-u:\b)OTP(?-u:\b)|(?-u:\b)kod(u)?\s*:";
const NOT_CODE_BEFORE: &str = r"(?i)(sipariş|siparis|order|fatura|invoice|takip|tracking|kargo|müşteri|musteri|customer|abone|hesap|account|ref(erans)?|tel(efon)?|phone|gsm|no|numara(sı|si)?|number|nr|id|#|\+|yıl|yil|year|©|\(c\))\s*[:.]?\s*$";
const KEY_BLOCK: &str = r"(?i)(takip|sipariş|siparis|promosyon|indirim|kupon|posta|ürün|urun|referans|müşteri|musteri|kampanya|tracking|promo|discount|coupon|order|zip|postal|product|referral|area)\s*$";

/// idx'ten n karakter geri / ileri (bayt konumu; karakter sınırında).
fn back(s: &str, idx: usize, n: usize) -> usize {
    s[..idx].char_indices().rev().take(n).last().map(|(i, _)| i).unwrap_or(idx)
}
fn fwd(s: &str, idx: usize, n: usize) -> usize {
    s[idx..].char_indices().nth(n).map(|(i, _)| idx + i).unwrap_or(s.len())
}

fn pick(s: &str) -> Option<String> {
    let cand = fre!(r"(?<![\p{L}0-9#/.,:+-])([0-9]{3}[ -][0-9]{3}|[A-Z]{1,2}-[0-9]{4,8}|[0-9]{4,8})(?![0-9\p{L}]|[.,/:-][0-9])");
    for k in re!(KEY).find_iter(s) {
        // Kod çoğunlukla anahtar sözcükten sonra gelir ("Kodunuz: 123456"); bazen hemen öncesinde ("123456 doğrulama kodunuz").
        let lead = &s[back(s, k.start(), 20)..k.start()];
        if re!(KEY_BLOCK).is_match(lead) || re!(KEY_BLOCK).is_match(&tr_lower(lead)) {
            continue; // "takip kodu", "discount code"
        }
        let (a0, b0) = (k.end(), back(s, k.start(), 40));
        let (after, before) = (&s[a0..fwd(s, a0, 80)], &s[b0..k.start()]);
        for (chunk, base, is_before) in [(after, a0, false), (before, b0, true)] {
            for c in cand.captures_iter(chunk).flatten() {
                let g = c.get(1).expect("1");
                let (at, raw) = (base + g.start(), g.as_str());
                let end = at + raw.len();
                let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
                // Boşlukla ayrılmış rakam öbekleri telefon ya da kart numarasıdır.
                if re!(r"[0-9]\s$").is_match(&s[back(s, at, 2)..at]) || re!(r"^\s[0-9]").is_match(&s[end..fwd(s, end, 2)]) {
                    continue;
                }
                if is_before && !re!(r"(?i)^\s*(is your( \S+)?|is|=|:|-)?\s*$").is_match(&chunk[g.end()..]) {
                    continue;
                }
                let left = &s[back(s, at, 16)..at];
                if re!(NOT_CODE_BEFORE).is_match(left) || re!(NOT_CODE_BEFORE).is_match(&tr_lower(left))
                    || re!(r"(?i)^\s*(TL|₺|TRY|USD|EUR|\$|€|£|lira|adet|gün|gun|days?|dakika|dk|min(utes?)?|saat|hours?|kb|mb|gb|%)").is_match(&s[end..fwd(s, end, 10)])
                {
                    continue;
                }
                if re!(r"^[₺$€£]\s*$").is_match(&s[back(s, at, 2)..at]) {
                    continue;
                }
                // Dört haneli yıl (1990-2039) ancak arada ayraç varsa ("kod: 2024", "code is 2024") kod sayılır.
                let gap = &chunk[..g.start()];
                if re!(r"^(19[89][0-9]|20[0-3][0-9])$").is_match(&digits)
                    && !(!is_before && re!(r"(?i)^\s*(is|:|=)?\s*$").is_match(gap) && re!(r"(?i)(is|:|=)\s*$").is_match(&format!("{}{gap}", k.as_str())))
                {
                    continue;
                }
                return Some(raw.chars().filter(|c| !c.is_whitespace()).collect());
            }
        }
    }
    None
}

/// -> kod metni ("123456", "G-482913") ya da None.
pub fn detect_code(subject: &str, text: &str) -> Option<String> {
    pick(subject).or_else(|| pick(&re!(r"[ \t]*\r?\n[ \t]*").replace_all(cut(text, 3000), " ")))
}
