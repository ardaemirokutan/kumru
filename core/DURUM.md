# Rust motoru: durum (devralan için)

Görev: `kumru-rust-1b`, aşama 1 (iskelet + demo kipinde tam sözleşme). Bu dosya her commit'te güncellenir.

## Derleme (konakta Rust yok; resmî imaj)
```
docker run --rm --network host -u "$(id -u):$(id -g)" -e HOME=/tmp \
  -v ~/.cache/kumru-cargo/registry:/usr/local/cargo/registry -v ~/.cache/kumru-cargo/git:/usr/local/cargo/git \
  -v "$PWD":/w -w /w/core rust:1.100.1 cargo build --release
KUMRU_SERVER_CMD=core/target/release/kumru node test/web/smoke.mjs
```

## Kararlar
- `kumru-core` kitaplık + `kumru` ince ikili. hyper 1 (http1) + tokio; istek gövdesi dinamik JSON (`serde_json::Value`), Node'daki kabul/ret kurallarıyla aynı.
- Veritabanı: tek `rusqlite::Connection`, `Mutex` arkasında; kilit `await` boyunca tutulmaz. Şema ve göçler `src/db.js` ile aynı SQL.
- Demo tohumu: `node core/tools/export.mjs` -> `kumru-core/data/seed.json` (tablo dökümü, göreli zamanlar `{"$t": ms}`); sandığa gömülür. `src/demo.js` değişirse betik yeniden çalıştırılır.
- Aynı betik `tests/fixtures/` altına Node çıktılarından karşılaştırma vektörleri ve Node'un oluşturduğu veritabanını yazar.
- `ingest()` ayrıştırılmış posta alır; RFC 822/MIME ayrıştırıcı aşama 2'de önüne eklenir.
- Posta sunucusu ya da dış ağ isteyen her iş demo dışında 501 `not_implemented` döner (`App::remote`).

## Durum
- [x] Derleniyor, demo sunucu açılıyor, giriş + konuşma listesi + statik sunum çalışıyor (elle curl).
- [ ] `test/web/smoke.mjs` Rust motoruna karşı: henüz çalıştırılmadı.
- [ ] `cargo test` (vektörler, şema/şifre uyumu, oturum/Origin, yol geçişi), `cargo clippy`.
- [ ] `core/README.md`.
