// Node motoruyla veri uyumu: Node'un oluşturduğu güncel veritabanı + anahtar dosyası (tests/fixtures, core/tools/export.mjs üretir)
// bu motorla açılır; ters yön için bu motorun ürettiği veri target/rust-fixture altına yazılır ve `node core/tools/verify.mjs` ile
// Node tarafında doğrulanır.
use kumru_core::app::{App, AppOptions};
use kumru_core::{db, secret, settings};
use std::path::{Path, PathBuf};

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name)
}
fn schema(c: &rusqlite::Connection) -> Vec<String> {
    db::rows(c, "SELECT type || ' ' || name || ': ' || COALESCE(sql, '') AS s FROM sqlite_master WHERE name NOT LIKE 'messages_fts_%' ORDER BY name", []).expect("şema")
        .iter().map(|r| r["s"].as_str().unwrap_or("").to_string()).collect()
}
fn open(dir: &Path) -> std::sync::Arc<App> {
    App::create(AppOptions { data_dir: Some(dir.to_path_buf()), quiet: true, ..Default::default() }).expect("uygulama")
}

#[test]
fn node_veritabani_ve_sirlari_bu_motorla_acilir() {
    let dir = std::env::temp_dir().join(format!("kumru-compat-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("klasör");
    std::fs::copy(fixture("node.db"), dir.join("kumru.db")).expect("kopya");
    std::fs::copy(fixture("node.key"), dir.join("key")).expect("kopya");
    let app = open(&dir);
    let c = app.db();
    assert_eq!(db::int(&c, "PRAGMA user_version", []).expect("sürüm"), db::SCHEMA_VERSION, "fixture güncel şemada olmalı (export.mjs yeniden çalıştırılmalı)");
    // Şema birebir aynı: Node'un oluşturduğu ile bu motorun sıfırdan oluşturduğu sqlite_master metinleri eşit.
    let fresh = db::open_db(None).expect("bellek içi");
    assert_eq!(schema(&c), schema(&fresh));
    // Ayar, AES-256-GCM ve scrypt biçimleri.
    assert_eq!(settings::get(&app, &c).expect("ayar")["undo_send_seconds"], 25);
    assert_eq!(settings::ai_key(&app, &c).expect("çöz").as_deref(), Some("uydurma-anahtar-çğış"));
    let hash = settings::password_hash(&c).expect("özet");
    assert!(secret::check_password("dogru-parola-123", hash.as_deref()));
    assert!(!secret::check_password("yanlis-parola-123", hash.as_deref()));
    assert!(!secret::check_password("dogru-parola-123", Some("scrypt:bozuk")));
    assert!(!secret::check_password("x", None));
    drop(c);
    app.close();
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn sifreleme_gidis_donus_ve_bozuk_veri() {
    let key = [7u8; 32];
    let blob = secret::encrypt(&key, "çok gizli ğüşiöç");
    assert!(blob.starts_with("v1:") && blob.split(':').count() == 4);
    assert_eq!(secret::decrypt(&key, &blob).as_deref(), Ok("çok gizli ğüşiöç"));
    assert_ne!(blob, secret::encrypt(&key, "çok gizli ğüşiöç"), "IV her seferinde rastgele olmalı");
    assert!(secret::decrypt(&[8u8; 32], &blob).is_err(), "yanlış anahtar");
    let mut tampered = blob.clone();
    tampered.pop();
    tampered.push(if blob.ends_with('A') { 'B' } else { 'A' });
    assert!(secret::decrypt(&key, &tampered).is_err(), "oynanmış veri");
    assert!(secret::decrypt(&key, "v2:a:b:c").is_err());
    let h = secret::hash_password("bir-parola-1234");
    assert!(h.starts_with("scrypt:") && secret::check_password("bir-parola-1234", Some(&h)));
}

/// Ters yön için veri üretir: Node bunu `node core/tools/verify.mjs` ile açar (şema, şifre çözme, parola, oturum çerezi).
#[test]
fn rust_fixture_uretir() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/rust-fixture");
    let _ = std::fs::remove_dir_all(&dir);
    let app = open(&dir);
    let c = app.db();
    let body = serde_json::json!({ "ai_provider": "openai", "ai_base_url": "https://ai.example.com/v1", "ai_api_key": "rust-uydurma-anahtar-çğış", "undo_send_seconds": 33 });
    settings::patch(&app, &c, body.as_object().expect("nesne")).expect("ayar");
    settings::set_password_hash(&c, &secret::hash_password("rust-parola-123"), true).expect("parola");
    drop(c);
    app.close();
    assert!(dir.join("kumru.db").is_file() && dir.join("key").is_file());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(dir.join("key")).expect("key").permissions().mode() & 0o777, 0o600, "anahtar dosyası yalnız sahibine açık olmalı");
    }
}
