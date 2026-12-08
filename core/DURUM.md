# Rust motoru: durum (devralan için)

Görev: `kumru-rust-1b`, aşama 1 (iskelet + demo kipinde tam sözleşme). Bu dosya her commit'te güncellenir.
Komutlar, mimari, kapsam tablosu, aşama 2/3 notları: `core/README.md`.

## Kararlar
- `kumru-core` kitaplık + `kumru` ince ikili. hyper 1 (http1) + tokio; istek gövdesi dinamik JSON (`serde_json::Value`), kabul/ret
  kuralları Node ile aynı. `#![forbid(unsafe_code)]`.
- Veritabanı: tek `rusqlite::Connection`, `Mutex` arkasında; kilit `await` boyunca tutulmaz. Şema ve göçler `src/db.js` ile aynı SQL
  metni (testte `sqlite_master` karşılaştırılır).
- Demo tohumu: `node core/tools/export.mjs` -> `kumru-core/data/seed.json` (tablo dökümü; zamanlar `{"$t": ms}` olarak göreli,
  açılışta hesaplanır) sandığa gömülür. `src/demo.js` ya da saf işlevler değişirse betik yeniden çalıştırılır (vektörler de oradan).
  `seed.json` ve `tests/fixtures/node.db` kök `.gitignore` kalıplarına (`data/`, `*.db*`) takıldığı için `git add -f` ile eklendi.
- `ingest()` ayrıştırılmış posta alır; RFC 822/MIME ayrıştırıcı aşama 2'de önüne eklenir.
- Posta sunucusu ya da dış ağ isteyen her iş demo dışında 501 `not_implemented` döner (`App::remote`); uydurma başarı yok.
- Oturum çerezi: imza `session:<exp>:<session_epoch>`; çıkış (oturumlu) ve `--set-password` dönemi artırır. Node ile ortak şema
  (Node tarafı ce8befd ile aynı şemaya geçti; `tools/verify.mjs` iki yönde yeşil).
- Giriş deneme sınırı: deneme parola doğrulamasından önce kilit altında sayılır.
- Statik sunum: yalnız `Component::Normal`, `:` / `\` / NUL reddi, `canonicalize` + web klasörü içinde kalma.
- AI: yalnız sahte sağlayıcı; istem metinleri ve JSON şema doğrulayıcı taşınmadı (gerçek sağlayıcıyla birlikte, `ai.rs` başındaki not).
- `prepare_cached` yerine `prepare` (rusqlite'ta `cache` özelliği ek bağımlılık ister); ölçüm gerekirse açılır.

## Güvenlik incelemesi bulguları (2026-12-08, hepsi önce kırmızı testle doğrulandı)
1. Statik yol geçişi: web klasöründeki sembolik bağ dışarıdaki dosyayı veriyordu; Windows sürücü öneki (`C:`) süzülmüyordu. Düzeltildi.
2. Giriş deneme sınırı yarışı: 20 eşzamanlı yanlış paroladan 8'i sınanıyordu (sınır 5). Düzeltildi.
3. Çıkış eski çerezi geçersiz kılmıyordu. `session_epoch` ile düzeltildi.
Testler: `kumru-core/tests/http.rs`. Dosya adı alan diğer yollar (ek, .eml, yükleme) dosya sistemine dokunmaz; ad yalnız
`Content-Disposition` içinde (ASCII süzülmüş + yüzde kodlu) geçer.

## Durum
- [x] `cargo build --release`, `cargo test` (21 test), `cargo clippy --all-targets -- -D warnings` temiz.
- [x] İki motor yan yana 243 istek (GET'ler, hata yolları, AI uçları): durum kodu ve JSON gövdesi 243/243 aynı.
- [x] `node core/tools/verify.mjs`: 5/5 (Rust verisini Node açar; çerez iki yönde).
- [x] `test/web/smoke.mjs` Rust motoruna karşı (`KUMRU_SERVER_CMD`, test dosyası değişmeden): en iyi koşu 77/77.
  Tek TİTREK adım var ve motordan bağımsız: "doğrulama kodu: listede ve konuşmada tek dokunuşla panoya" bazı koşularda panoyu boş
  okuyor (`'' !== '482913'`); ardından gelen "güvenlik uyarısı" adımı yalnız onun yan etkisiyle düşüyor (sekme "Bildirim"de kalıyor).
  Son kodla değişmemiş testin koşuları: Rust 7 koşuda 3 kez 77/77, 4 kez 75/77; Node 4 koşuda 3 kez 77/77, 1 kez 75/77
  (aynı iki adım). Adıma `page.evaluate` ile günlük eklenen kopyada 4/4 geçti; ayrı betikte 12/12 geçti: zamanlama yarışı.
  Kök neden bulunmadı (test ve `web/` bu görevin sınırı dışında); sahibine bildirildi.
- [x] Node motoru: `npm test` 134/134.

## Sıradaki iş (aşama 2'nin ilk adımı)
1. GreenMail'e karşı (mevcut `npm run test:imap` düzeneği) async-imap ile IDLE + UID FETCH + XOAUTH2 denemesi; kütüphane kararını kesinleştir.
2. `mail-parser` ile RFC 822 -> `store::NewMessage` (Node `ingest` ile aynı alanlar; karşılaştırma vektörü `export.mjs`'e eklenir).
3. `App::remote` çağrı yerlerini (grep `remote(`) arka uç arayüzüne bağla: bayrak/taşıma, gönderim, eşitleme, uzak ek, .eml kaynağı.
4. `/img` için SSRF korumalı indirme (her bağlantı adresinde `netguard::is_public_address`, yönlendirme izlemeden), AI sağlayıcıları
   (istemler + şema doğrulayıcı `src/ai/index.js`'ten), OAuth akışları.

## Bilinen eksikler / kestirmeler
- AI istem metinleri ve JSON şema doğrulayıcı yok (yalnız sahte sağlayıcı).
- `.eml` yeniden kurucusu küçük ve yerel (nodemailer çıktısıyla bayt bayt aynı değil; başlıklar ve ekler eşdeğer).
- İşleyici içinde panik bağlantıyı kapatır (yanıt 500 yerine boş); panik yakalama katmanı yok. Bir kez yaşandı (derlenmeyen düzenli
  ifade), düzeltildi; tüm düzenli ifadeleri açılışta derleyen bir sınama yok.
- Karakter sayımı: Node UTF-16 birimi sayar, burada bazı yerlerde kod noktası sayılır (BMP dışı karakterli uç durumlarda sınır farkı).
- API.md satır satır denetlenmedi; uç listesi (yöntem + yol) API.md ile birebir, 243 isteklik karşılaştırma Node ile aynı.
- iOS/Android/Windows/macOS için hiçbir derleme denenmedi (yalnız Linux x86_64).
