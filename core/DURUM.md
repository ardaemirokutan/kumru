# Rust motoru: durum (devralan için)

## AŞAMA 2 (görev `kumru-rust-2`, 2026-12-08) — her commit'te güncellenir
Öncelik sırası görevdeki 7 madde. Durum:
- [x] 1. Çalışma alanı: `kumru-mail` üye, tek `Cargo.lock`.
- [x] Codex incelemesi (6 bulgu, hepsi `kumru-mail`, hepsi gerçek): önce kırmızı test (`kumru-mail/tests/review.rs`), sonra düzeltme.
- [x] 2. Hesaplar + eşitleme (`backend.rs`, `mail.rs`, `accounts.rs`, `extras.rs`): GreenMail'de uçtan uca yeşil.
- [x] 3. Gönderim (`outbox.rs` + `mime.rs`): gerçek SMTP, kısmi ret, Gönderilenler (Gmail'de APPEND yok), kapanışta bekleme.
- [x] 4. Kabul: `core/greenmail-test.sh` (HTTP API üzerinden 12 senaryo) ve `node core/tools/cross.mjs` (Node->Rust->Node, Rust->Node->Rust) yeşil.
- [x] 5. OAuth akışları + XOAUTH2 (`oauth.rs`, `http.rs`): Microsoft cihaz kodu, Google loopback + PKCE, tek uçuş yenileme,
  bayat yenileme koruması, terk edilen akışlar, `no-store` geri çağırma. Testler `tests/oauth.rs` (9; Node `oauth.test.js` karşılığı,
  ağ yok: `AppOptions.fetch` / `probe` / `no_backends`). Devralınan yarım işte bulunan hata: `/api/oauth/status`, Google `start` ve
  akış iptali, veritabanı kilidini tutan `sync_route` içinde yeniden kilit alıyordu (kilitlenme); kilitsiz bölüme taşındı.
  Sınanmayan: arka ucun XOAUTH2 ile gerçek IMAP'e bağlanması (taklit IMAP sunucusu yok; kumru-mail birim testi + kod incelemesi).
- [x] 6. Gerçek AI sağlayıcıları (`ai.rs`): Anthropic Messages API, OpenAI uyumlu uç, Ollama; Node istem metinleri, `dataBlock`,
  maskeleme (bulutta açık, Ollama'da yok, dönüştür/çeviride geri açılabilir), şema doğrulayıcı + çit içinden JSON çıkarma, kayıtlı
  anahtar yalnız kayıtlı sağlayıcı + adresle. AI işlevleri eşzamansız: veritabanı kilidi ağ çağrısı boyunca tutulmaz. Testler
  `tests/ai.rs` (8; yalnız taklit HTTP ile, gerçek API'ye istek yok). Fark: 3xx yanıt izlenmez (Node fetch izler) -> ai_provider_error.
- [x] 7. Görsel vekili (`server.rs` + `http::safe_request`): her bağlantı adresinde özel/loopback/link-local reddi, yönlendirmenin
  her adımı yeniden denetlenir (en çok 3), yalnız izinli image/* (SVG yok), 10 MB sınır. Tek tık çıkış (`mail::unsubscribe`):
  RFC 8058 sabit gövdeli POST, yönlendirme izlenmez, yalnız genel adres, yalnız kullanıcı isteğiyle. Testler `tests/net.rs` (3;
  127.0.0.1 test sunucusu + taklit). Artık hiçbir uç 501 dönmüyor (`App::remote` ve `not_implemented` kaldırıldı).

- [x] 8. Geçiş HAZIRLIĞI: `README.md` "Node ile kalan davranış farkları" ve "geçiş: kalan adımlar"; panik yakalama katmanı.
  Geçişin kendisi yapılmadı.

### Aşama 2 doğrulama (görev `kumru-rust-2b`, 2026-12-08, son commit sonrası)
- `cargo build --release` temiz (ikili 12,5 MB, glibc), `cargo test` 79/79, `cargo clippy --all-targets -D warnings` temiz.
- `greenmail-test.sh` yeşil; `node tools/cross.mjs` 6/6; `npm test` 134/134.
- Duman testi Rust'a karşı 4 koşu: 75, 77, 76, 77 / 77. İlk koşunun 2 hatası kaydedilmedi; üçüncüdeki tek hata yeni bir titrek
  adım ("yükleme sürerken kapatınca": aynı ek arayüzde iki kez, strict mode). Not: o sırada `web/js/tools.js` ve
  `test/web/smoke.mjs` başka bir ajanın commit edilmemiş değişikliğini taşıyordu; motora bağlanamadı.
- C derleyen bağımlılıklar (Cargo.lock'ta `cc` kullananlar): `ring`, `libsqlite3-sys` (bundled), `iana-time-zone-haiku` (yalnız Haiku).

### Codex (Astra) incelemesi, 2026-12-08: 6 bulgu + kilit zehirlenmesi, HEPSİ GERÇEK (önce kırmızı test, sonra düzeltme)
- P1 `fetch_into`: sonraki parti hata verince önceki partilerin varış işleri atlanıyordu -> hata dönse de `after_arrival` çalışır.
- P2 kimlik hatasında yoklama 15 dk beklemeyi deliyordu (1,4 sn'de 14 giriş) -> yeniden deneme beklenirken yoklama yok.
- P2 IDLE kimlik reddi: gözcü aynı OAuth anahtarını tekrar deniyordu -> sonraki gözcü zorla yenilenmiş anahtarla.
- P2 Gmail Tüm Postalar "daha eskileri getir" kopya ekliyordu -> `fetch_into` Gmail kimliği denetimi; yalnız eklenenler sayılır,
  kopyaların ardındaki sayfaya inilir (en çok 10 sayfa). Kalan: kopyalar indirildikten sonra atlanır (önce X-GM-MSGID sorulmaz).
- P2 MIME uzun ASCII konu/ad 998 bayt sınırını aşıyordu -> boşluktan katlama, gerekirse kodlu sözcük. Kalan: çok uzun ASCII ek adı.
- P2 MIME görünen addaki `"` ve `\` siliniyordu -> quoted-pair (nodemailer ile aynı; Node mailparser aynen okuyor).
- Kilit zehirlenmesi: `util::Lock::guard` (into_inner); veritabanında ayrıca panikte yarım kalan işlem geri alınır (yoksa sonraki
  yazımlar açık işleme katılıp kayboluyordu: testte gösterildi). Testler `tests/backend.rs` (4), `tests/poison.rs` (2), mime (2).
- `no_backends`: artık yalnız döngüyü kurmaz; `start` durdurulmuş işaretini kaldırır (testler eşitlemeyi elle çağırır).

### Aşama 2 kararları
- Kilit kuralı: veritabanı kilidi (std Mutex) hiçbir `await` boyunca tutulmaz (derleyici zorlar: koruyucu `Send` değil). Hesap başına
  eylem/eşitleme bağlantısı tokio kilidi arkasında; eylem, sunucu komutu + yerel yazım bitene dek bu kilidi tutar. Kural eylemleri
  (`on_new_inbox_message`) eşitleme bağlantı kilidini BIRAKTIKTAN sonra çalışır (Node'daki kilitlenme hatasının karşılığı; testte).
- Hesap başına 2 bağlantı: eylem/eşitleme + IDLE gözcüsü (`kumru_mail::Watcher`). Gözcü klasörü seçtikten sonra `Connected` bildirir.
- Giden posta her zaman yedi bit (RFC 2047 + quoted-printable + base64): SMTPUTF8/8BITMIME gerekmez.
- CONDSTORE kullanılmıyor: şemada `highest_modseq` sütunu yok (şema Node ile birebir kalmalı); her eşitleme `UID FETCH min:* (UID FLAGS)`.
- UIDPLUS'sız sunucuda kutuda başka `\\Deleted` posta varsa taşıma/kalıcı silme kutuya dokunmadan hata verir (500); kullanıcıya özel ileti yok.
- Demo yolu değişmedi (arka uç yok, her şey yerel); aynı eşzamansız işlevler arka uç `None` iken yalnız yerel çalışır.

### Node ile bilinen davranış farkları
- Node hesap başına tek IMAP bağlantısı kullanır; burada iki (README kumru-mail).
- GreenMail bayrak değişikliğini IDLE sürerken değil yalnız IDLE yenilenirken (DONE yanıtıyla) bildiriyor; Node testi bunu
  `autoIdleDelay` zamanlamasıyla yakalıyor. Burada DONE ile gelen bildirim değişiklik sayılıyor ve testte IDLE 3 sn'de yenileniyor
  (`AppOptions.idle_ms`); gerçek sunucular (Dovecot, Gmail) anında bildirir. Varsayılan 9 dk.
- IMAP eylemi başarısız olursa 500 `internal` döner (Node'da da yakalanmamış istisna 500'dür); ayrıntı günlüğe yazılır (şifre yok).
- Gönderim hatasında kuyruk kaydının `error` metni Türkçe sınıf iletisi + sunucu yanıtıdır (Node'da nodemailer'ın İngilizce iletisi).
- `tick` aynı anda tek gönderim turu yürütür (tokio kilidi); Node'daki `ticking` ile aynı anlam.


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
- AI: aşama 2'de gerçek sağlayıcılar eklendi (yukarıda madde 6).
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
- `.eml` yeniden kurucusu küçük ve yerel (nodemailer çıktısıyla bayt bayt aynı değil; başlıklar ve ekler eşdeğer).
- (Kapandı, aşama 2 madde 8) İşleyicide panik artık 500 döner, süreç ayakta kalır (`server.rs` `handle`, test `tests/net.rs`).
  Tüm düzenli ifadeleri açılışta derleyen bir sınama hâlâ yok.
- Karakter sayımı: Node UTF-16 birimi sayar, burada bazı yerlerde kod noktası sayılır (BMP dışı karakterli uç durumlarda sınır farkı).
- API.md satır satır denetlenmedi; uç listesi (yöntem + yol) API.md ile birebir, 243 isteklik karşılaştırma Node ile aynı.
- iOS/Android/Windows/macOS için hiçbir derleme denenmedi (yalnız Linux x86_64).
