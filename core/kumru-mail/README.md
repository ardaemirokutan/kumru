# kumru-mail

Kumru'nun Rust posta katmanı: IMAP istemcisi, SMTP gönderimi, MIME ayrıştırma. Node motorundaki `src/imap.js`
(`ImapBackend`) ile `src/store.js` `ingest()` içindeki ayrıştırmanın karşılığı. Veritabanı, sınıflandırma, kurallar,
HTML temizleme ve HTTP bu sandıkta yok; çekirdek (`kumru-core`) buradaki tipleri alıp veritabanına yazar.

`#![forbid(unsafe_code)]`, tüm genel `async fn` gelecekleri `Send` (derleme anında sınanıyor), engelleyen çağrı yok,
genel tiplerde üçüncü taraf tip yok.

## Kütüphaneler ve neden

Bilgiler 2026-12-08'de crates.io API'sinden ve GitHub API'sinden alındı; özellik desteği kaynak kodu okunarak doğrulandı
(`~/.cache/kumru-cargo/registry/src/...`). Doğrulanamayan **BULUNAMADI** yazıldı.

| Sandık | Sürüm (yayın) | Lisans | Neden |
|---|---|---|---|
| [async-imap](https://crates.io/crates/async-imap) ([depo](https://github.com/chatmail/async-imap), son push 2026-12-04) | 0.12.0 (2026-09-30) | MIT OR Apache-2.0 | Olgun, bakımlı; [chatmail/Delta Chat çekirdeği](https://github.com/chatmail/core/blob/main/Cargo.toml) aynı sürümü tokio ile iOS/Android'de kullanıyor. Ayrıştırıcısı imap-proto 0.17. |
| [lettre](https://crates.io/crates/lettre) ([depo](https://github.com/lettre/lettre), son push 2026-12-04) | 0.11.25 (2026-12-02) | MIT | TLS + STARTTLS, `Mechanism::Xoauth2`, rustls/ring/webpki-roots özellikleri; düşük düzey `AsyncSmtpConnection` genel. |
| [mail-parser](https://crates.io/crates/mail-parser) ([depo](https://github.com/stalwartlabs/mail-parser), son push 2026-12-03) | 1.0.4 (2026-12-03) | Apache-2.0 OR MIT | RFC 5322/MIME, RFC 2047/2231, 41 karakter kümesi (`full_encoding` ile windows-1254/ISO-8859-9 dahil), iç içe iletiler, bozuk girdide hata fırlatmaz (fuzz + MIRI, Stalwart sunucusunda üretimde). |
| [tokio-rustls](https://crates.io/crates/tokio-rustls) / [rustls](https://crates.io/crates/rustls) | 0.26.6 / 0.23.48 | MIT OR Apache-2.0 / Apache-2.0 OR ISC OR MIT | OpenSSL yok. Kripto: `ring` (aşağıda iOS notu). |
| [webpki-roots](https://crates.io/crates/webpki-roots) | 1.0.12 (2026-11-10) | CDLA-Permissive-2.0 (veri lisansı) | Mozilla kök sertifikaları gömülü: işletim sisteminden bağımsız, iOS'ta ek kurulum yok. |
| tokio | 1.54.1 | MIT | `kumru-core` ile aynı sürüm. |

### IMAP adayları (karşılaştırma)

| | async-imap 0.12.0 | imap-codec + imap-next | imap-client (pimalaya) |
|---|---|---|---|
| Son kararlı | 0.12.0, 2026-09-30 | imap-codec kararlı 1.0.0 (2023-08-22), 2.0 yalnız alfa (2.0.0-alpha.10, 2026-11-02); imap-next 0.3.4 (2026-02-18) | 0.3.1 (2026-05-17); GitHub deposu **arşivlenmiş** |
| Lisans | MIT OR Apache-2.0 | MIT OR Apache-2.0 | MIT |
| IDLE | var (`extensions::idle`) | özellik listesinde yok, ayrıntı BULUNAMADI | BULUNAMADI |
| CONDSTORE/QRESYNC | `select_condstore`, `Mailbox.highest_modseq`, `Fetch.modseq`; CHANGEDSINCE ham komutla; QRESYNC API'si yok (imap-proto `VANISHED` ayrıştırıyor) | `ext_condstore_qresync` özelliği | BULUNAMADI |
| SPECIAL-USE | `NameAttribute::{All, Archive, Drafts, Flagged, Junk, Sent, Trash}` | BULUNAMADI | BULUNAMADI |
| MOVE / UIDPLUS | `uid_mv` var ama COPYUID'i atıyor; imap-proto COPYUID/APPENDUID ayrıştırıyor | BULUNAMADI | BULUNAMADI |
| Gmail X-GM-* | imap-proto: X-GM-MSGID, X-GM-THRID, X-GM-LABELS ayrıştırılıyor; async-imap `Fetch` THRID'i vermiyor | BULUNAMADI | BULUNAMADI |
| XOAUTH2 | `Authenticator` trait ile | BULUNAMADI | BULUNAMADI |
| BODYSTRUCTURE / parça | imap-proto `BodyStructure`, `BODY[n]` bölümleri | var (codec) | BULUNAMADI |

Seçim: async-imap. Kararlı, bakımlı ve aynı yığın (async-imap + tokio + rustls) iOS'ta üretimde kullanılıyor.
imap-codec 2.0 hâlâ alfa; imap-client'ın deposu arşivlenmiş. "BULUNAMADI" hücreleri o sandıkların ayrıntılı
incelenmediği anlamına gelir, eksik oldukları anlamına gelmez.

### Kütüphanenin vermediği, burada yazılanlar

- **Kendi FETCH/yanıt okuyucusu** (`imap.rs` `collect`): async-imap'in `uid_mv`, `uid_copy` ve `append` işlevleri COPYUID/APPENDUID'i atıyor;
  `Fetch` tipi X-GM-THRID vermiyor. Komutlar `Session::run_command` ile gönderilir, yanıtlar imap-proto ile okunur.
- **SMTP alıcı bazında ret**: lettre'nin üst düzey `send`'i `allow_partial_recipients` açıkken reddedilen alıcıyı yalnız günlüğe yazıyor.
  `smtp::send` MAIL/RCPT/DATA'yı `AsyncSmtpConnection::command` ile tek tek yürütür; kabul ve ret ayrı döner.
- **Değiştirilmiş UTF-7** (`mutf7.rs`): async-imap klasör adlarını çözmüyor ("[Gmail]/T&APw-m Postalar"). Genel arayüzde yollar UTF-8.
- **Ek listesi**: mail-parser 1.0'ın `attachments()`'ı RFC 8621 anlamında (her iki gövdede de görünen satır içi görseller ek sayılmaz).
  Node/mailparser ile aynı sonuç için yapraklar kendimiz geziliyor: gövde = `text/plain` ya da `text/html` ve `attachment` değil;
  `text/calendar` ve `message/rfc822` ektir.
- **Tembel ek** (`structure.rs`): Node `lazyParts` / `lazyFetchKeys` / `assembleLazy` birebir.

## Genel arayüz (özet)

```rust
// Ayarlar
AccountConfig { imap: ServerConfig, smtp: ServerConfig, credentials: Credentials { username, auth: Auth::Password(..) | Auth::XOAuth2(token) }, timeouts }
Security::{Tls, StartTls, None}           // None yalnız loopback (Node kuralı); değilse InvalidInput, ağa çıkılmaz

// IMAP (hesap başına bir eylem bağlantısı; &mut self: komutlar sıraya girer)
ImapClient::connect(&cfg) -> Result<ImapClient>
c.capabilities() / c.is_gmail() / c.is_usable()
c.list_folders() -> Vec<Folder { path, name, delimiter, special_use, role: Option<Role>, synced }>
c.sync_folder(path, &LocalFolder { uidvalidity, highest_modseq, messages: [(uid, Flags)] }, limit) -> FolderDelta
    // { uidvalidity, reset, exists, highest_modseq, removed, changed_flags, new_uids, gm_msgids }
c.fetch_messages(path, &uids, lazy_threshold) -> Vec<FetchedMessage { uid, flags, size, gm_msgid, gm_thrid, lazy, structure, parsed }>
c.fetch_part(path, uid, "2", |bayt| ..) -> Vec<u8>        // çözülmüş ek içeriği, BODY.PEEK
c.fetch_source(path, uid) -> Option<Vec<u8>>              // .eml
c.uids_below(path, uid, count) -> Vec<u32>                // "daha eski postalar"
c.set_flags(path, &uids, seen: Option<bool>, flagged: Option<bool>)   // UID STORE +/-FLAGS.SILENT
c.move_messages(path, &uids, dest) / c.copy_messages(..) -> HashMap<eski uid, yeni uid>
c.delete_permanently(path, &uids)
c.create_folder(name) -> path
c.append(path, raw, &["\\Seen"]) -> Option<yeni uid>
transfer_for(gmail, kaynak_rol, hedef_rol) -> Transfer::{Move, Copy}   // Gmail "Tüm Postalar" kuralı
test_connection(&cfg) -> TestResult { imap, smtp, is_gmail }

// IDLE (ayrı bağlantı)
let mut w = Watcher::start(cfg, "INBOX".into());
w.next().await -> Option<WatchEvent::{Connected, Changed, Disconnected { error, retry_in }}>

// SMTP
smtp::send(&cfg, &Envelope { from, to }, raw) -> Result<SendReport { accepted, rejected: [Rejection { address, code, message }] }>
smtp::verify(&cfg)

// MIME
parse_message(raw, lazy) -> ParsedMessage { msgid, in_reply_to, refs, subject, from, to, cc, reply_to, date_ms, text, html,
                                            attachments: [Attachment { filename, mime, size, cid, inline, content, part }],
                                            has_attachments, list_unsubscribe, list_unsubscribe_post, auth_results, headers }
```

Hatalar: `MailError { kind, detail }`; `kind.code()` Node `explainError` kodlarıyla aynı (`auth_failed`, `host_not_found`,
`connect_failed`, `tls_error`, `timeout`, `too_many_connections`, `over_quota`, `unknown`) + `recipients_rejected`,
`not_found`, `invalid_input`. `kind.message()` Node'daki Türkçe metin. Şifre/anahtar hata metnine ve `Debug` çıktısına girmez.

## Derleme ve test (konakta Rust yok, Docker)

```sh
cd core/kumru-mail
./docker-cargo.sh cargo build                 # rust:1.100.1, kayıt önbelleği ~/.cache/kumru-cargo, target/ burada
./docker-cargo.sh cargo test                  # ağsız: birim + MIME fixture + taklit IMAP/SMTP (yalnız 127.0.0.1)
./docker-clippy.sh                            # cargo clippy --all-targets --all-features -D warnings (atılan kapta)
./greenmail-test.sh                           # GreenMail 2.1.9 kabı rastgele portla açılır, test biter, kap silinir
```

Test katmanları:
- `src/*` birim testleri: rol eşleme (yerelleştirilmiş Gmail adları dahil), tembel ek yapısı, mUTF-7, hata sınıfları, bekleme, UID kümesi, tırnaklama.
- `tests/parse.rs` + `tests/fixtures/*.eml`: çok parçalı, ekli, satır içi görselli, iç içe iletili, bozuk başlıklı, Türkçe (UTF-8, ISO-8859-9, windows-1254),
  List-Unsubscribe, iki Authentication-Results (yalnız en üstteki), tembel kurulmuş posta, sahte X-Kumru-Part.
  Node'da fixture dosyası yok (postalar testte nodemailer ile kuruluyor); bunlar aynı senaryolardan uyduruldu (example.* adresleri).
- `tests/imap_fake.rs`: taklit sunucuyla Gmail XOAUTH2 + klasörler + ilk/CONDSTORE/UIDVALIDITY eşitlemesi + tembel ek + MOVE/COPYUID + APPENDUID,
  MOVE/UIDPLUS'sız geri düşüş, hata sınıfları, IDLE + kopma + yeniden bağlanma, SMTP kısmi ret / hepsi ret / XOAUTH2 / yanlış şifre.
- `tests/greenmail.rs` (`--features greenmail`): sınama, teslim + eşitleme, iki yönlü bayrak, IDLE ile yeni posta, arşiv/geri al/Çöp,
  tembel ek (PEEK, \Seen konmuyor), .eml, APPEND, eski postalar, kalıcı silme.

### Yalnız taklitle sınananlar (gerçek Gmail/iCloud'a erişim YOK)

Gerçek bir sağlayıcıya hiç bağlanılmadı. Şunlar yalnız taklit sunucunun senaryo yanıtlarıyla sınandı:
Gmail X-GM-MSGID/X-GM-THRID ayrıştırması, Gmail yerelleştirilmiş SPECIAL-USE klasörleri, XOAUTH2 (IMAP ve SMTP),
CONDSTORE/CHANGEDSINCE yolu (GreenMail CONDSTORE ilan etmiyor), COPYUID'in MOVE'da etiketsiz OK ile gelmesi,
MOVE/UIDPLUS olmayan sunucuda COPY+STORE+EXPUNGE geri düşüşü, "Too many simultaneous connections", SMTP kısmi alıcı reddi
(GreenMail her alıcıyı kabul ediyor).

Hiç sınanmayanlar: TLS'in **başarılı** yolu (yalnız TLS hatası sınandı: düz metin sunucuya TLS), IMAP ve SMTP STARTTLS,
OVERQUOTA, iCloud/Fastmail/Yahoo davranışları, gerçek Gmail'de arşiv/sil anlamları.

## Bilinen eksikler

- QRESYNC (VANISHED) kullanılmıyor; CONDSTORE'da silinenler `UID SEARCH` ile bulunuyor.
- X-GM-LABELS ve X-GM-RAW aramaları genel arayüzde yok (Node da kullanmıyor).
- `fetch_part` parçayı tek istekte indiriyor, ilerleme bir kez bildiriliyor (kodda `shortcut:` notu): dilimli `BODY.PEEK[2]<0.n>`
  GreenMail 2.1.9'un `BODY[2]<0>{n}` yanıtındaki eksik boşluk yüzünden ayrıştırılamıyor.
- IDLE'sız sunucuda `Watcher` 120 sn'de bir NOOP + `Changed` üretir (yoklama).
- `Watcher` bağlantıyı yapılandırmadaki kimlikle kurar: XOAUTH2 anahtarı süresi dolunca `Disconnected { Auth }` verir ve 15 dk bekler;
  çekirdek bu durumda Watcher'ı taze anahtarla yeniden başlatmalı.

## iOS (`aarch64-apple-ios`) riskleri

- `cargo tree -e normal,build`: C kodu derleyen tek bağımlılık **ring** (cc ile C + assembly). OpenSSL, aws-lc, cmake, bindgen yok.
  Linux'ta `cargo check --target aarch64-apple-ios` denendi: saf Rust sandıklar derlendi, ring'in build betiği `xcrun`/`clang`
  bulamadığı için durdu (beklenen; Mac + Xcode gerekir). ring iOS'u destekliyor ve Delta Chat aynı yığını iOS'ta derliyor,
  ama bu makinede iOS derlemesi **doğrulanmadı**.
- rustls 0.23.48 `crypto::ring::default_provider`'ı "post-quantum desteği yok" diye `deprecated` işaretledi. Önerilen aws-lc-rs C/CMake
  ister ve iOS'ta daha zahmetli. Şimdilik ring (bilinçli `#[allow(deprecated)]`); rustls'in sonraki ana sürümünde yeniden bakılmalı.
- webpki-roots gömülü kök listesi: iOS'ta kullanıcının cihaza eklediği kurumsal kök sertifikaları tanınmaz. Gerekirse
  rustls-platform-verifier (Android'de JNI başlatma ister) eklenir.
- mail-parser 1.0 yeni bir ana sürüm (1.0.0: 2026-10-24); MSRV 1.98. API değişikliğine karşı fixture testleri var.
- iOS'ta arka planda uzun süren IDLE bağlantısı işletim sistemince askıya alınır; `Watcher` kopmayı yakalayıp yeniden bağlanır,
  ama bildirim için APNs/arka plan görevi gerekir (bu sandığın dışında).

## Lisanslar (çalışma zamanı bağımlılıkları, `cargo tree --format {l}`)

MIT, Apache-2.0, MIT OR Apache-2.0, ISC (rustls-webpki, untrusted), Apache-2.0 AND ISC (ring), BSD-3-Clause (subtle,
encoding_rs'in bir kısmı), Unicode-3.0 (icu_*), Unlicense OR MIT (memchr), Apache-2.0 OR GPL-2.0-only (self_cell: Apache seçilir),
CDLA-Permissive-2.0 (webpki-roots: kök sertifika verisi). Hepsi MIT projesiyle uyumlu izinli lisanslar; copyleft zorunluluğu yok.

## Çekirdeğe bağlarken

1. **Çalışma alanı**: `Cargo.toml`'daki `[workspace]` tablosunu silin, `core/Cargo.toml` `members`'a `"kumru-mail"` ekleyin;
   `Cargo.lock`'lar birleşir (tokio 1.54.1 ortak). İsterseniz `edition`/`version`/`license` `workspace = true` yapılır.
2. **Bağlantı düzeni**: hesap başına bir `ImapClient` (eşitleme + eylemler; `tokio::sync::Mutex` arkasında, kilit `await` boyunca tutulur)
   ve bir `Watcher` (IDLE). `Connected`/`Changed` gelince `sync_folder` + `fetch_messages`; `is_usable()` false ise yeni `connect`.
   Node'un tek bağlantılı düzeninden farkı bilinçli: 2 bağlantı, Gmail'in 15 sınırının altında.
3. **Veritabanı eşlemesi**: `FolderDelta.reset` -> o klasörün yerel postalarını sil (RFC 4549); `uidvalidity` veritabanında TEXT;
   `gm_msgid`/`gm_thrid` u64 -> TEXT (JS Number'a sığmaz). `ParsedMessage` alanları `messages`/`attachments`/`msg_refs` sütunlarına
   birebir; `text` yoksa HTML'den metin, `snippet`, sınıflandırma, OTP, screener çekirdekte. `date_ms` yoksa şimdi. Tembel ekte
   `content=None, part=Some("2")` -> istenince `fetch_part`.
4. **Gmail kuralları çağıranda**: arşivden geri alma/etikete taşıma için `transfer_for` (COPY); Gmail'de Gönderilenler'e `append` YOK
   (SMTP kendisi kaydeder; gönderimden sonra Sent klasörünü eşitleyin); "Tüm Postalar" tekilleştirmesi ve "kendi taşıdığımız posta"
   eşlemesi `FolderDelta.gm_msgids` ile `fetch_messages`'tan ÖNCE yapılır (Node `syncFolder`'daki `elsewhere`/`pending`).
