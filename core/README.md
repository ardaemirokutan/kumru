# Kumru çekirdeği (Rust motoru)

Node sunucusunun (`src/`) birebir yerine geçmek üzere yazılan motor: aynı `docs/API.md` sözleşmesini (HTTP + SSE) 127.0.0.1'de sunar,
aynı `web/` dosyalarını servis eder, aynı veritabanı şemasını ve sır biçimlerini kullanır. Bu klasör **aşama 1**'dir: iskelet + demo
kipinde tam sözleşme. Gerçek IMAP/SMTP/OAuth (aşama 2), iOS kabuğu (aşama 3) ve masaüstünün bu motora geçmesi (aşama 4) henüz yok.

## Mimari karar

- **Tek motor her yerde.** `kumru-core` bir kitaplık sandığıdır; `kumru` onu saran ince ikilidir (yalnız seçenek ayrıştırma, sinyal,
  tarayıcı açma). Linux/Windows/macOS'ta tek ikili; iOS/Android'de aynı kitaplık statik olarak yerel kabuğa bağlanır, kabuk
  `kumru_core::server::serve` ile motoru loopback'te başlatır ve web görünümünü ona açar (bugünkü Electron deseni).
- **Sözleşme değişmez.** Arayüz hangi motorla konuştuğunu bilmez. Belirsizlikte doğruluk kaynağı Node kodunun davranışıdır.
- **Uyum sınanır, varsayılmaz.** `tools/export.mjs` Node'dan (Node'a dokunmadan) demo tohumunu, saf işlev vektörlerini ve Node'un
  oluşturduğu veritabanını üretir; `cargo test` bunlarla karşılaştırır. `tools/verify.mjs` ters yönü Node ile doğrular.
- `#![forbid(unsafe_code)]` iki sandıkta da açık. FFI sınırı aşama 3'te ayrı, küçük bir sandıkta açılacak.

| Modül | Node karşılığı | İş |
|---|---|---|
| `server.rs` | `server.js` | Host/Origin denetimi, oturum, SSE, statik sunum, görsel vekili |
| `routes.rs` | `routes.js`, `extras.js` yolları | Yol tablosu ve uçlar |
| `store.rs`, `mail.rs`, `outbox.rs` | aynı adlar | Depo, işlemler + geri alma, gönderim kuyruğu |
| `search.rs`, `html.rs`, `classify.rs`, `authcheck.rs`, `otp.rs`, `ics.rs`, `mask.rs`, `unsubscribe.rs`, `netguard.rs` | aynı adlar | Saf işlevler (Node vektörleriyle sınanır) |
| `ai.rs` | `ai/` | AI uçları; yalnız sahte sağlayıcı |
| `accounts.rs`, `extras.rs`, `settings.rs`, `secret.rs`, `db.rs`, `demo.rs`, `app.rs` | aynı adlar | Hesaplar, ek uçlar, ayarlar, sırlar, şema, demo, bağlam |

## Derleme ve test (Docker; konağa Rust kurmak gerekmez)

Depo kökünden. Kayıt önbelleği `~/.cache/kumru-cargo` altında kalıcıdır; `core/target/` depoya girmez.

```sh
C='docker run --rm --network host -u '"$(id -u):$(id -g)"' -e HOME=/tmp
   -v '"$HOME"'/.cache/kumru-cargo/registry:/usr/local/cargo/registry -v '"$HOME"'/.cache/kumru-cargo/git:/usr/local/cargo/git
   -v '"$PWD"':/w -w /w/core rust:1.100.1'
$C cargo build --release                      # core/target/release/kumru (glibc; Debian tabanlı imajda derlenir)
$C cargo test                                 # vektörler, şema/şifre uyumu, HTTP güvenlik sınamaları
# clippy imajda yok: geçici kapta eklenir (root), depo salt okunur bağlanır
docker run --rm -v "$HOME"/.cache/kumru-cargo/registry:/usr/local/cargo/registry -v "$PWD":/w:ro -w /w/core rust:1.100.1 \
  sh -c 'rustup component add clippy >/dev/null 2>&1 && cargo clippy --locked --all-targets --target-dir /tmp/t -- -D warnings'

KUMRU_SERVER_CMD=$PWD/core/target/release/kumru node test/web/smoke.mjs   # kabul: arayüz duman testi Rust motoruna karşı
node core/tools/verify.mjs                    # ters yön: Rust verisini Node açar; çerez uyumu (cargo test + build sonrası)
node core/tools/export.mjs                    # src/demo.js ya da saf işlevler değişince tohum ve vektörleri yeniden üretir
```

Çalıştırma: `core/target/release/kumru --demo --no-open --port 7900 [--web web]`. Seçenekler `bin/kumru.js` ile aynıdır
(`--data`, `--host`, `--allowed-host`, `--set-password`, `--help`); ek olarak `--web <klasör>` (verilmezse ikilinin üst
klasörlerinde `web/index.html` aranır).

## Sözleşme kapsamı (aşama 1)

"Demo" sütunu `--demo` kipini, "Gerçek" sütunu veri klasörüyle açılışı anlatır. 501 = sözleşmedeki hata biçimiyle `not_implemented`.

| Bölüm | Demo | Gerçek | Not |
|---|---|---|---|
| Oturum: `/api/session`, `login`, `logout`, açılış anahtarı, çerez, Host/Origin | tamam | tamam | |
| Statik sunum, CSP ve güvenlik başlıkları | tamam | tamam | |
| SSE `/api/events` | tamam | tamam | |
| Ayarlar, sağlayıcı listesi | tamam | tamam | |
| Hesap listesi, ad/imza güncelleme, silme | tamam | tamam | |
| Hesap sınama/ekleme, bağlantı bilgisi değiştirme, eşitleme, eski postaları yükleme | tamam (yerel) | 501 | IMAP/SMTP ister |
| Klasörler, konuşma listesi (sekme, birleşik, sayfalama), konuşma ayrıntısı (`html_view`), arama | tamam | tamam | yerel veriden |
| Bayrak/arşiv/sil/taşı/spam/toplu + geri alma, erteleme, kategori, sessize alma | tamam | 501 (uid'li posta) | sunucuya yansıtma aşama 2 |
| Screener, engelle, gönderici görselleri | tamam | tamam | |
| Yazma: ön doldurma, taslak, yükleme, gönder (geri al, zamanla), kuyruk, kişi önerisi, şablon, imza | tamam (yerel Gönderilenler) | taslak, yükleme, öneri, şablon tamam; gönder 501 | SMTP ister |
| Kurallar (önizleme, kaydet, sırala), abonelikler, kayıtlı aramalar, hatırlatmalar | tamam | tamam | tek tık çıkış demo dışında 501 |
| Ekler listesi, ek indirme, uzak ek (ilerleme olayı) | tamam | yerel ek tamam, uzak ek 501 | |
| `.eml` | tamam (yeniden kurulur) | uid'li postada 501 | özgün kaynak IMAP ister |
| Doğrulama kodu, sahtecilik uyarısı, `.ics` kartı | tamam | tamam | |
| Görsel vekili `/img` | tamam (1x1 PNG) | imza denetimi tamam, indirme 501 | SSRF korumalı indirme aşama 2 |
| AI uçları (özet, taslak, sınıflandır, sor, bugün, dönüştür, çevir, kural, durum, sınama) | tamam (sahte sağlayıcı) | `mock` tamam, diğerleri 501 | istem metinleri ve şema doğrulayıcı aşama 2 |
| OAuth: `/api/oauth/status`, istemci kimliği ayarları | tamam | tamam | |
| OAuth akışları (`start`, `flows`, Google geri çağırma) | 409 `oauth_unavailable` (Node ile aynı) | 501 / 404 | |
| `/api/demo/event` | tamam | 404 (Node ile aynı) | |

## Bağımlılıklar (hepsi MIT / Apache-2.0 uyumlu; `Cargo.lock` depodadır)

| Sandık | Sürüm | Lisans | Neden |
|---|---|---|---|
| tokio | 1.54.1 | MIT | zaman uyumsuz çalışma zamanı (ağ, zamanlayıcı, sinyal) |
| hyper, hyper-util, http-body-util | 1.13.1, 0.1.21, 0.1.5 | MIT | HTTP/1.1 sunucusu; axum gerekmedi (tek yol tablosu) |
| rusqlite (`bundled` özelliği isteğe bağlı) | 0.43.0 | MIT | SQLite + FTS5 |
| serde_json (`preserve_order`) | 1.0.157 | MIT OR Apache-2.0 | dinamik JSON; alan sırası Node ile aynı |
| aes-gcm, scrypt, hmac, sha2, subtle | 0.11.1, 0.12.0, 0.13.0, 0.11.3, 2.6.1 | MIT OR Apache-2.0 (subtle: BSD-3-Clause) | `src/secret.js` biçimleri, imzalar, sabit zamanlı karşılaştırma |
| getrandom | 0.4.4 | MIT OR Apache-2.0 | işletim sisteminden rastgele bayt |
| base64 | 0.23.1 | MIT OR Apache-2.0 | anahtar/imza kodlaması |
| regex, fancy-regex | 1.13.2, 0.21.0 | MIT OR Apache-2.0, MIT | Node'daki düzenli ifadeler; ileri bakış gerekenler fancy-regex |
| chrono (yalnız `clock`) | 0.4.45 | MIT OR Apache-2.0 | ISO/RFC 2822 tarih biçimi |
| unicode-normalization | 0.1.26 | MIT OR Apache-2.0 | sahtecilik denetiminde ad katlama (NFKD) |

Geçişli bağımlılıklarla toplam 100 sandık; lisanslar: MIT, Apache-2.0, Unlicense OR MIT, Zlib, BSD-3-Clause, Unicode-3.0
(`cargo tree -e normal --format "{p} | {l}"`). TLS sandığı henüz yok (aşama 1 dışarı bağlanmaz); aşama 2'de **rustls** seçilecek,
sistem OpenSSL'i kullanılmayacak.

## Aşama 2 için kütüphaneler (crates.io ve docs.rs'ten 2026-12-08'de doğrulandı)

| Sandık | Kararlı sürüm | Son yayın | Lisans | Doğrulanan | Doğrulanamayan |
|---|---|---|---|---|---|
| async-imap | 0.12.0 | 2026-09-30 | MIT OR Apache-2.0 | tokio çalışma zamanı (`runtime-tokio`), IDLE (RFC 2177), ID, QUOTA, COMPRESS; `Session` üzerinde `authenticate`, `select_condstore`, `uid_fetch`, `uid_mv` | XOAUTH2 için hazır kimlik doğrulayıcı: BULUNAMADI (`authenticate` + kendi `Authenticator` yazılır); Gmail uzantıları (X-GM-THRID/X-GM-MSGID/X-GM-LABELS) ayrıştırması: BULUNAMADI; QRESYNC: BULUNAMADI |
| imap-codec / imap-types | 1.0.0 (2.0.0-alpha.10 önsürüm) | kararlı 2023-08-22; önsürüm 2026-11-02 | MIT OR Apache-2.0 | yalnız kodlayıcı/çözücü (ağ yok); `ext_condstore_qresync`, `starttls` özellik bayrakları | IDLE, XOAUTH2, Gmail uzantıları için kararlı sürümdeki destek düzeyi: BULUNAMADI (belgeye bakılmadı) |
| imap-next | 0.3.4 | 2026-02-18 | MIT OR Apache-2.0 | imap-codec üstünde akış katmanı (aynı yazar) | özellik listesi: BULUNAMADI |
| imap (eşzamanlı) | 2.4.1 (3.0.0-alpha.15) | kararlı 2021-01-13 | Apache-2.0/MIT | | kararlı sürüm eski; önerilmez |
| lettre | 0.11.25 | 2026-12-02 | MIT | `tokio1-rustls`, `rustls`, `ring`/`aws-lc-rs`, `rustls-platform-verifier`, `webpki-roots` bayrakları; `Mechanism::Xoauth2` | varsayılan özellikte `native-tls` var: `default-features = false` şart |
| mail-parser | 1.0.4 | 2026-12-03 | Apache-2.0 OR MIT | MIME ayrıştırma | karakter kümesi kapsamı: BULUNAMADI (belgeye bakılmadı) |
| mail-builder | 2.0.1 | 2026-11-02 | Apache-2.0 OR MIT | MIME kurma | |
| mail-send | 0.7.0 | 2026-11-01 | Apache-2.0 OR MIT | SMTP istemcisi (lettre alternatifi) | XOAUTH2: BULUNAMADI |
| rustls / tokio-rustls | 0.23.48 / 0.26.6 | 2026-12-03 / 2026-09-28 | Apache-2.0 OR ISC OR MIT / MIT OR Apache-2.0 | | |
| reqwest | 0.13.5 | 2026-09-08 | MIT OR Apache-2.0 | (AI sağlayıcıları, OAuth uçları, görsel vekili için aday) | rustls ile iOS derlemesi: denenmedi |

**Öneri:** IMAP için **async-imap 0.12** (tokio + rustls akışı elle verilir) ile başlamak; XOAUTH2 `Authenticator` ile, Gmail
uzantıları (X-GM-*) ve CONDSTORE değerleri gerekirse ham `FETCH` yanıtından ayrı ayrıştırılarak. Bu ikisi async-imap'te çözülemezse
yedek yol imap-codec 2.x (şu an önsürüm) + kendi bağlantı katmanımız. SMTP için **lettre** (`default-features = false`,
`tokio1-rustls` + `smtp-transport` + `builder`), MIME için **mail-parser** (gelen) ve **mail-builder** ya da lettre'nin kurucusu
(giden; `.eml` için buradaki küçük kurucu onunla değiştirilir). İlk iş olarak GreenMail'e karşı (mevcut `npm run test:imap`
düzeneği) bir IDLE + UID FETCH + XOAUTH2 denemesi yazılmalı; kütüphane kararı o denemeden sonra kesinleşir.

## Aşama 3 (iOS) riskleri

- **Hedef katmanı:** `aarch64-apple-ios` ve `aarch64-apple-ios-sim` resmî belgede "Tier 2 without Host Tools" (std var, derlenmesi
  güvence altında, testleri CI'da koşturulmaz); `aarch64-linux-android` da aynı katmanda
  (doc.rust-lang.org/stable/rustc/platform-support.html, 2026-12-08). Bu makinede Mac yok: iOS için **hiçbir derleme denenmedi**.
- **SQLite + FTS5:** iOS'un sistem SQLite'ında FTS5'in açık olduğu doğrulanmadı. `bundled-sqlite` özelliği varsayılan olarak SQLite'ı
  kaynaktan derler (C derleyicisi ister; iOS'ta Xcode araç zinciri); kapatılırsa sistem kitaplığına bağlanır ve açılıştaki FTS5
  sınaması anlaşılır hata verir.
- **Arka plan:** iOS askıya alınan uygulamada soketleri kapatır; loopback sunucusu ve saniyelik zamanlayıcı (erteleme, gönderim
  kuyruğu, hatırlatma) ön plana dönüşte yeniden kurulmalı. IMAP IDLE arka planda yaşamaz; bildirim için ayrı çözüm gerekir.
- **Loopback + web görünümü:** WKWebView'in `http://127.0.0.1` kaynağına izni (ATS istisnası), `SameSite=Strict` çerezin ve SSE'nin
  orada çalıştığı denenmedi. Açılış anahtarı kabuktan web görünümüne URL parçasıyla verilir (bugünkü tasarım buna uygun).
- **Port:** sabit port yerine `port: 0` + `Server::addr` kullanılmalı (kitaplık bunu destekler).
- **Statik dosyalar:** `web/` uygulama paketinden okunur (`ServerOptions::web_dir`); yol denetimi `canonicalize` kullanır, paket içi
  yollar için sınanmalı.
- **Çalışma zamanı:** kitaplık çok iş parçacıklı tokio varsayar; kabukta çalışma zamanını kimin kuracağı (FFI'da `start`/`stop`)
  ve panik sınırı (`catch_unwind`, `unsafe` yalnız orada) aşama 3'ün ilk tasarım kararıdır.
- **Demo dışı kutu:** gerçek kullanım aşama 2'ye bağlı; iOS kabuğu ondan önce yalnız demo kutusuyla denenebilir.
