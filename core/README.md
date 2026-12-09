# Kumru çekirdeği (Rust motoru)

Node sunucusunun (`src/`) birebir yerine geçmek üzere yazılan motor: aynı `docs/API.md` sözleşmesini (HTTP + SSE) 127.0.0.1'de sunar,
aynı `web/` dosyalarını servis eder, aynı veritabanı şemasını ve sır biçimlerini kullanır. Aşama 1 (demo kipinde tam sözleşme) ve
aşama 2 (gerçek IMAP/SMTP, OAuth + XOAUTH2, gerçek AI sağlayıcıları, görsel vekili, tek tık çıkış) tamam: hiçbir uç 501 dönmez.
iOS kabuğu (aşama 3) ve masaüstü/sunucunun bu motora geçmesi (aşama 4) henüz yok; geçiş için kalanlar aşağıda.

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
(`--data`, `--host`, `--allowed-host`, `--set-password`, `--help`); ek olarak `--print-ready`, `--exit-on-stdin-close` (kabuk için, aşağıda) ve `--web <klasör>` (verilmezse ikilinin üst
klasörlerinde `web/index.html` aranır).

## Kabuktan başlatma sözleşmesi (masaüstü uygulaması motoru alt süreç olarak açar)

```sh
kumru --no-open --port 0 --print-ready --exit-on-stdin-close --web <web klasörü> (--data <veri klasörü> | --demo)
```

- `--port 0`: işletim sistemi boş port seçer. `--data` verilmezse `~/.kumru` (Windows'ta `%USERPROFILE%\.kumru`).
- `--print-ready`: motor dinlemeye başlayınca stdout'a **yalnız tek satır JSON** yazar (başka stdout satırı yok; günlükler stderr'e):
  `{"origin":"http://127.0.0.1:53124","port":53124,"key":"<32 karakter>"}`. `key` tek kullanımlık açılış anahtarıdır,
  5 dakika geçerlidir; `--host` 127.0.0.1 dışındaysa `null` (giriş parolayla). Satır gelmeden süreç biterse açılış başarısızdır
  (ör. port dolu: çıkış kodu 1, ileti stderr'de).
- Oturum: `POST {origin}/api/login`, gövde `{"key":"<key>"}`, başlıklar `content-type: application/json` ve `origin: {origin}`;
  yanıttaki `kumru_session` çerezi sonraki her istekte gönderilir (docs/API.md). Web görünümü kullanan kabuk anahtarı
  `{origin}/#key=<key>` ile de verebilir.
- `--exit-on-stdin-close`: kabuk stdin'i kapatınca motor düzgün kapanır (süren gönderim biter, veritabanı kapanır), çıkış kodu 0.
  Windows'ta SIGTERM olmadığı için kapatma yolu budur; kabuk çökerse de motor sahipsiz kalmaz. Kabuk 15 sn içinde kapanmazsa öldürebilir.
- `--web` göreli verilirse sürecin çalışma klasörüne göredir: kabuk mutlak yol vermeli.

### Windows x64 ikilisi (bu sunucuda, Docker ile çapraz derleme)

```sh
docker run --rm --network host -v "$HOME"/.cache/kumru-cargo/registry:/usr/local/cargo/registry -v "$PWD":/w -w /w/core rust:1.100.1 sh -c \
  'apt-get update -qq && apt-get install -y -qq gcc-mingw-w64-x86-64 && rustup target add x86_64-pc-windows-gnu &&
   cargo build --release --locked --target x86_64-pc-windows-gnu -p kumru && chown -R '"$(id -u):$(id -g)"' target'
# çıktı: core/target/x86_64-pc-windows-gnu/release/kumru.exe (yalnız sistem DLL'leri: kernel32, ws2_32, bcrypt, msvcrt...)
```

Hedef `x86_64-pc-windows-gnu` (MinGW; ring ve gömülü SQLite derlendi). 2026-12-09'da Windows 11 (10.0.26200) üzerinde
`--demo --print-ready` ile açıldı: giriş 200, `/api/session` 200, `/api/threads` 37 konuşma, FTS5 araması, `/` 200;
stdin kapatılınca çıkış kodu 0. `cargo test` Windows'ta koşturulmadı. MSVC hedefi ve macOS ikilileri derlenmedi.

## Sözleşme kapsamı

"Demo" sütunu `--demo` kipini, "Gerçek" sütunu veri klasörüyle açılışı anlatır. Sınama sütunu: GM = GreenMail uçtan uca
(`greenmail-test.sh`), T = taklitle (`cargo test`; dış ağ yok), Ç = Node<->Rust çapraz uyum (`tools/cross.mjs`), D = arayüz duman testi.

| Bölüm | Demo | Gerçek | Sınama |
|---|---|---|---|
| Oturum: `/api/session`, `login`, `logout`, açılış anahtarı, çerez, Host/Origin | tamam | tamam | T, D |
| Statik sunum, CSP ve güvenlik başlıkları | tamam | tamam | T, D |
| SSE `/api/events` | tamam | tamam | GM, D |
| Ayarlar, sağlayıcı listesi | tamam | tamam | T, D |
| Hesaplar: sınama/ekleme, bağlantı değiştirme, silme, eşitleme, IDLE, eski postaları yükleme | tamam (yerel) | tamam | GM, Ç |
| Klasörler, konuşma listesi, konuşma ayrıntısı (`html_view`), arama | tamam | tamam | GM, D |
| Bayrak/arşiv/sil/taşı/spam/toplu + geri alma, erteleme, kategori, sessize alma | tamam | tamam (sunucuya yansır) | GM, D |
| Yazma ve gönderim (geri al, zamanla, kuyruk, kısmi ret, Gönderilenler) | tamam (yerel Gönderilenler) | tamam | GM |
| Kurallar, abonelikler, kayıtlı aramalar, hatırlatmalar | tamam | tamam | D |
| Tek tık abonelikten çıkma (RFC 8058) / mailto | tamam (taklit) | tamam (yalnız genel adres, yönlendirme izlenmez) | T |
| Ekler, uzak ek (ilerleme olayı), `.eml` | tamam | tamam | GM |
| Doğrulama kodu, sahtecilik uyarısı, `.ics` kartı | tamam | tamam | T, D |
| Görsel vekili `/img` | tamam (1x1 PNG) | tamam (SSRF süzgeci, yönlendirme denetimi, yalnız image/*, SVG yok, 10 MB) | T |
| AI uçları | tamam (sahte sağlayıcı) | tamam: Anthropic, OpenAI uyumlu, Ollama, mock | T (gerçek API'ye hiç istek atılmadı) |
| OAuth: durum, istemci kimliği, Microsoft cihaz kodu, Google loopback + PKCE, yenileme, yeniden giriş | 409 `oauth_unavailable` (Node ile aynı) | tamam | T (gerçek Google/Microsoft ile hiç denenmedi) |
| XOAUTH2 ile IMAP/SMTP | | tamam | kumru-mail birim testi; arka uçla uçtan uca sınanmadı |
| v0.6: `/api/search` (süzgeç yanıtı, alaka sırası), `/api/storage`, Okul sekmesi, özet dayanakları, `ai_enabled` | tamam | tamam | T (`tests/v06.rs`), Node `test/unit/v06.test.js` |
| `/api/demo/event` | tamam | 404 (Node ile aynı) | D |
| İşleyicide panik | 500 `internal`, süreç ayakta | aynı | T |

## Node ile kalan davranış farkları

Doğruluk kaynağı Node'dur; aşağıdakiler bilinçli ya da bilinen farklardır (hepsi sözleşme içinde, arayüz etkilenmez).

- **IMAP bağlantısı:** hesap başına iki bağlantı (eylem/eşitleme + IDLE gözcüsü); Node tek bağlantı kullanır.
- **IDLE bildirimi:** GreenMail bayrak değişikliğini yalnız IDLE yenilenirken bildirir; testte yenileme 3 sn'ye kısaltılır (`AppOptions.idle_ms`).
- **CONDSTORE:** kullanılmıyor (şemada `highest_modseq` yok); her eşitleme `UID FETCH min:* (UID FLAGS)`.
- **UIDPLUS'sız sunucu:** kutuda başka `\Deleted` posta varsa taşıma/kalıcı silme 500 döner, kutuya dokunulmaz.
- **Hata iletileri:** gönderim kuyruğu `error` metni Türkçe sınıf iletisi + sunucu yanıtı (Node: nodemailer'ın İngilizce iletisi);
  AI `ai_unreachable` iletisindeki kod ağ katmanının sınıfıdır (`connect_failed`, `timeout`; Node: `ECONNREFUSED` gibi).
- **`.eml` yeniden kurucusu** (demo ve yerel taslak): küçük ve yerel; nodemailer çıktısıyla bayt bayt aynı değil (başlıklar ve ekler eşdeğer).
  Sunucudaki postanın `.eml`'i özgün kaynaktan gelir.
- **Karakter sayımı:** Node UTF-16 birimi sayar; burada bazı kesmelerde kod noktası sayılır (BMP dışı karakterli uç durumlarda sınır farkı).
- **Dışa giden HTTP:** yalnız HTTP/1.1, sıkıştırma yok, sistem vekil (proxy) ayarı okunmaz; zaman aşımı adım başına toplam süredir
  (Node: soket boşta kalma süresi). AI ve OAuth uçlarında 3xx izlenmez (anahtar başka adrese taşınmaz; Node fetch AI'da izler) ->
  `ai_provider_error`. Kök sertifikalar sandığa gömülü (webpki-roots); işletim sisteminin sertifika deposu kullanılmaz.
- **OAuth:** aynı akışa eşzamanlı iki yoklamadan ikincisi, ilkinin süren hesap sınamasını beklemez, o an `pending` görür (Node ikisinde de `done`).
- **Ollama:** boş `ai_base_url` varsayılan adrese (127.0.0.1:11434) düşer.
- **Panik yakalama:** her istek ayrı görevde koşar; panik 500 olur, süreç ayakta kalır. Bedeli: istemci bağlantıyı koparsa işleyici
  yine sonuna dek koşar (Node'da da süren işlem iptal edilmez). `expect("kilit")` kullanan kısa kilitler panikte zehirlenirse ilgili
  özellik kalıcı 500 verir; veritabanı kilidi zehirlenmeden geri alınır.

## Masaüstü ve sunucunun Rust motoruna geçişi: kalan adımlar (yapılmadı)

1. **Gerçek hesaplarla elle deneme** (bu ortamda yapılamaz): Gmail uygulama şifresi, Google OAuth (kendi istemci kimliği), Microsoft
   cihaz kodu, en az bir gerçek AI sağlayıcısı; önce tek postada arşivle + geri al.
2. **CI:** `cargo build --release`, `cargo test`, clippy, `greenmail-test.sh`, `tools/cross.mjs` ve `KUMRU_SERVER_CMD` ile duman testi
   iş akışına; Windows/macOS/Linux matrisi (Windows ve macOS'ta hiç derlenmedi; `bundled-sqlite` C derleyicisi ister).
3. **Masaüstü (`desktop/`):** Electron `bin/kumru.js` yerine platformun `kumru` ikilisini başlatır (seçenekler aynı); ikili paket
   kaynaklarına eklenir, `--web` paket içindeki `web/` klasörünü gösterir. Kurulum dosyası boyutu ve imzalama yeniden denetlenir.
4. **Sunucu kurulumu:** hizmetin başlatma komutu ikiliye çevrilir; veri klasörü ve anahtar dosyası aynen kullanılır (çapraz uyum testi
   iki yönde yeşil). Geri dönüş: Node motoru aynı veri klasörüyle açılabilir.
5. **Belgeler:** kök README ve `docs/` motor seçimini anlatacak şekilde güncellenir (bu görevin sınırı dışında).
6. **Uzun süreli koşu:** bellek/bağlantı sızıntısı için birkaç günlük IDLE koşusu (yapılmadı).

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
(`cargo tree -e normal --format "{p} | {l}"`).

Aşama 2 eklemeleri: `kumru-mail` (async-imap, lettre, mail-parser, tokio-rustls + ring + webpki-roots; ayrıntı `kumru-mail/README.md`).
Dışa giden HTTP (OAuth, AI, görsel vekili, tek tık çıkış) yeni sandık getirmez: hyper'ın `client` özelliği + kumru-mail'in rustls
yapılandırması (`src/http.rs`); bu özellik ağaca yalnız `want` ve `try-lock` ekledi (saf Rust). C derleyen tek bağımlılıklar `ring`
(TLS) ve `bundled-sqlite` açıkken `libsqlite3-sys`; OpenSSL, aws-lc ve cmake yok.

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
