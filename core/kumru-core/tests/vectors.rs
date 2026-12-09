// Saf işlevlerin Node çıktılarıyla karşılaştırması. Vektörler core/tools/export.mjs ile Node'dan üretilir (beklenen değer Node'un
// verdiği değerdir); Node test/unit örnekleri (HTML güvenliği, kimlik avı, doğrulama kodu, SSRF adresleri, arama süzgeçleri) buradadır.
use kumru_core::util::{Obj, J};
use kumru_core::*;
use serde_json::json;
use std::collections::HashMap;

fn vectors() -> J {
    serde_json::from_str(include_str!("fixtures/vectors.json")).expect("vectors.json")
}
/// Her vektörü çalıştırır; uyuşmayanların hepsini tek hatada listeler.
fn check(group: &str, f: impl Fn(&J) -> J) {
    let v = vectors();
    let list = v[group].as_array().unwrap_or_else(|| panic!("{group} yok"));
    assert!(!list.is_empty(), "{group} boş");
    let bad: Vec<String> = list.iter().filter_map(|c| {
        let got = f(&c["in"]);
        (got != c["out"]).then(|| format!("girdi: {}\n  beklenen: {}\n  bulunan:  {}", c["in"], c["out"], got))
    }).collect();
    assert!(bad.is_empty(), "{group}: {}/{} uyuşmuyor\n{}", bad.len(), list.len(), bad.join("\n"));
}
fn s(v: &J) -> &str {
    v.as_str().unwrap_or("")
}
fn strs(v: &J) -> Vec<String> {
    v.as_array().map(|a| a.iter().map(|x| s(&x["email"]).to_string()).collect()).unwrap_or_default()
}

#[test]
fn html_yeniden_yazimi_ve_duz_metin() {
    let cid = |c: &str| (c == "logo@x").then(|| "data:image/png;base64,AAAA".to_string());
    let proxy = |u: &str| html::test_proxy(u);
    let v = vectors();
    for c in v["html"].as_array().expect("html") {
        let h = s(&c["in"]);
        let (remote, trackers) = html::analyze_html(Some(h));
        assert_eq!(json!({ "remote_images": remote, "trackers": trackers }), c["analyze"], "analyze: {h}");
        assert_eq!(html::render_html(h, &html::RenderOpts { cid: &cid, proxy: None, img_src: "" }), s(&c["blocked"]), "uzak görseller kapalı: {h}");
        assert_eq!(html::render_html(h, &html::RenderOpts { cid: &cid, proxy: Some(&proxy), img_src: "http://127.0.0.1:7878/img" }), s(&c["shown"]), "uzak görseller açık: {h}");
        assert_eq!(html::html_to_text(h), s(&c["text"]), "düz metin: {h}");
    }
    // Güvenlik değişmezleri (Node test/unit/security.test.js ile aynı beklentiler): betik, olay özniteliği, dış kaynak kalmaz.
    let hostile = s(&v["html"][0]["in"]);
    let out = html::render_html(hostile, &html::RenderOpts { cid: &cid, proxy: None, img_src: "" });
    for banned in ["<script", "onload=", "javascript:", "<iframe", "<link", "http-equiv=\"refresh\"", "onbegin", "src=\"https://", "url('https://"] {
        assert!(!out.to_lowercase().contains(banned), "çıktıda yasak parça: {banned}");
    }
    assert!(out.contains("form-action 'none'"), "form gönderimi CSP ile kapalı olmalı");
    for h in [r#"<meta a"b http-equiv="refresh" content="0;url=https://kotu.example.net/">"#, r#"<me<meta>ta http-equiv="refresh" content="0;url=https://kotu.example.net/">"#, r#"<ifr<iframe>ame src="https://kotu.example.net/f"></iframe>"#] {
        let o = html::render_html(h, &html::RenderOpts { cid: &cid, proxy: None, img_src: "" });
        assert!(!o.contains("http-equiv=\"refresh\"") && !o.contains("<iframe") && !o.contains("kotu.example.net"), "dengesiz tırnak / birleşen etiket atlatmamalı: {o}");
    }
    let sly = html::render_html(r#"<meta content="0;url=https://kotu.example.net/>" http-equiv="refresh"><iframe title="a>b" src="https://kotu.example.net/f"></iframe>"#, &html::RenderOpts { cid: &cid, proxy: None, img_src: "" });
    assert!(!sly.contains("http-equiv=\"refresh\"") && !sly.contains("<iframe") && !sly.contains("kotu.example.net"), "tırnak içi '>' temizleyiciyi atlatmamalı: {sly}");
    assert!(out.contains("Content-Security-Policy"), "iframe belgesi kendi CSP'sini taşımalı");
}

#[test]
fn arama_suzgecleri() {
    check("query", |i| {
        let p = search::parse_query(s(i));
        let params: Vec<J> = p.params.iter().map(|x| match x {
            rusqlite::types::Value::Integer(n) => json!(n),
            rusqlite::types::Value::Text(t) => json!(t),
            _ => J::Null,
        }).collect();
        json!({ "fts": p.fts, "where": p.where_, "params": params })
    });
    check("question", |i| json!(search::question_to_fts(s(i))));
    check("page", |i| json!(search::page_size(i[0].as_str(), i[1].as_i64().unwrap_or(0), i[2].as_i64().unwrap_or(0))));
}

#[test]
fn dogrulama_kodu() {
    check("otp", |i| json!(otp::detect_code(s(&i[0]), s(&i[1]))));
}

#[test]
fn kimlik_dogrulama_ve_sahtecilik_uyarisi() {
    check("auth", |i| {
        let a = authcheck::parse_auth_results(i[0].as_str(), i[1].as_str());
        json!({ "spf": a.spf, "dkim": a.dkim, "dmarc": a.dmarc })
    });
    check("warn", |i| authcheck::sender_warning(s(&i[0]), s(&i[1]), i[2].as_str(), i[3].as_bool().unwrap_or(false)));
}

#[test]
fn takvim_daveti() {
    check("ics", |i| ics::parse_ics(s(i)));
}

#[test]
fn maskeleme() {
    check("mask", |i| json!(mask::mask(s(i))));
    let v = vectors();
    let m = mask::mask_reversible(s(&v["mask_rev"]["in"]));
    assert_eq!(m.text, s(&v["mask_rev"]["text"]));
    assert_eq!(m.restore(&format!("{} [KOD#9] [TELEFON#2]", m.text)), s(&v["mask_rev"]["restored"]));
}

#[test]
fn gorsel_vekili_ssrf_adresleri() {
    check("ip", |i| json!(netguard::is_public_address(s(i))));
}

#[test]
fn abonelikten_cikma_basligi() {
    check("unsub", |i| unsubscribe::parse_list_unsubscribe(i[0].as_str(), s(&i[1])).unwrap_or(J::Null));
}

#[test]
fn kurallar_ve_siniflandirma() {
    check("rule_valid", |i| json!(classify::validate_rule(i)));
    check("rule_match", |i| {
        let (m, to) = (&i[1], strs(&i[1]["to"]));
        json!(classify::rule_matches(i[0].as_object().unwrap_or(&Obj::new()), &classify::RuleView { from_email: s(&m["from_email"]), subject: s(&m["subject"]), text: s(&m["text"]), to: &to }))
    });
    check("classify_cases", |i| {
        let headers: HashMap<String, String> = i["headers"].as_object().map(|h| h.iter().map(|(k, v)| (k.clone(), s(v).to_string())).collect()).unwrap_or_default();
        let (to, names) = (strs(&i["to"]), i["attachments"].as_array().map(|a| a.iter().map(|x| s(&x["filename"]).to_string()).collect::<Vec<_>>()).unwrap_or_default());
        let (cat, nr) = classify::classify(&classify::ClassifyIn { from_email: s(&i["from_email"]), subject: s(&i["subject"]), text: s(&i["text"]), headers: &headers, to: &to, attachment_names: &names },
            &|e| e == "deniz@example.com", &|e| e == "elif@example.net");
        json!({ "category": cat, "needs_reply": nr as i64 })
    });
}

#[test]
fn sahte_ai_saglayicisi() {
    // Yapılandırılmış çıktılar JSON olarak, metin çıktılar birebir karşılaştırılır.
    let parse = |t: &str| serde_json::from_str::<J>(t).unwrap_or_else(|_| json!(t));
    let v = vectors();
    for c in v["mock"].as_array().expect("mock") {
        let got = ai::mock_complete(s(&c["in"]["task"]), &c["in"]["input"]).expect("mock");
        assert_eq!(parse(&got), parse(s(&c["out"])), "girdi: {}", c["in"]);
    }
    check("plain", |i| json!(ai::plain(s(i), 40)));
}

#[test]
fn ek_turu_ve_adres_listesi() {
    check("kind", |i| json!(extras::kind_of(s(&i[0]), s(&i[1]))));
    check("addr", |i| match outbox::parse_address_list(i) {
        Ok(a) => json!({ "ok": a.iter().map(|x| json!({ "name": x.name, "email": x.email })).collect::<Vec<_>>() }),
        Err(e) => json!({ "err": e.code }),
    });
}
