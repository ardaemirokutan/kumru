// Metin bulut modele gitmeden önce duyarlı sayıları maskeler. Sıra önemli: en uzun kalıplar önce.
use crate::re;
use regex::{Captures, Regex};

fn rules() -> [(&'static str, &'static Regex); 4] {
    [
        ("[IBAN]", re!(r"(?-u:\b)[A-Z]{2}[0-9]{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?(?-u:\b)")),
        ("[KART]", re!(r"(?-u:\b)(?:[0-9][ -]?){12,18}[0-9](?-u:\b)")),
        ("[TCKN]", re!(r"(?-u:\b)[1-9][0-9]{10}(?-u:\b)")),
        ("[TELEFON]", re!(r"(?:\+[0-9]{1,3}[ .-]?)?\(?0?[0-9]{3}\)?[ .-]?[0-9]{3}[ .-]?[0-9]{2}[ .-]?[0-9]{2}(?-u:\b)")),
    ]
}

fn apply(text: &str, label: &mut dyn FnMut(&str, &str) -> String) -> String {
    let code = re!(r"(?i)((?:kod|code|kodu|şifre|password|pin|otp|token)[^\n0-9]{0,40}?)(?-u:\b)([A-Z0-9]{4,8})(?-u:\b)");
    let mut s = code.replace_all(text, |c: &Captures| if c[2].bytes().any(|b| b.is_ascii_digit()) { format!("{}{}", &c[1], label("[KOD]", &c[2])) } else { c[0].to_string() }).into_owned();
    for (name, re) in rules() {
        s = re.replace_all(&s, |c: &Captures| label(name, &c[0])).into_owned();
    }
    // Yalın 6 haneli sayılar postada neredeyse hep tek kullanımlık koddur.
    re!(r"(?-u:\b)[0-9]{6}(?-u:\b)").replace_all(&s, |c: &Captures| label("[KOD]", &c[0])).into_owned()
}

pub fn mask(text: &str) -> String {
    apply(text, &mut |name, _| name.to_string())
}

/// Geri açılabilir maskeleme: model yalnız "[KOD#1]" gibi yer tutucuyu görür; asıl değer makineden çıkmaz.
pub struct Reversible {
    pub text: String,
    vals: Vec<String>,
}
pub fn mask_reversible(text: &str) -> Reversible {
    let mut vals = Vec::new();
    let text = apply(text, &mut |name, v| {
        vals.push(v.to_string());
        format!("{}#{}]", &name[..name.len() - 1], vals.len())
    });
    Reversible { text, vals }
}
impl Reversible {
    pub fn restore(&self, s: &str) -> String {
        re!(r"\[(?:KOD|IBAN|KART|TCKN|TELEFON)#([0-9]+)\]").replace_all(s, |c: &Captures| {
            c[1].parse::<usize>().ok().and_then(|n| self.vals.get(n.wrapping_sub(1))).cloned().unwrap_or_else(|| c[0].to_string())
        }).into_owned()
    }
}
