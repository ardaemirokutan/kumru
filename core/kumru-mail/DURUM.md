# kumru-mail: durum (devralan için)

Görev: `kumru-rust-posta`. Rust posta katmanı (IMAP + SMTP + MIME), `kumru-core`'dan bağımsız sandık. Her commit'te güncellenir.
Ayrıntı ve kanıtlar: `README.md`.

## Tamam (2026-12-08)
- [x] Genel arayüz: `ImapClient` (bağlan, klasör+rol, eşitleme farkı, indir+ayrıştır, tembel ek, bayrak, taşı/kopyala/sil, APPEND),
      `Watcher` (IDLE + üstel bekleme), `smtp::send` (alıcı bazında ret), `parse_message`, `test_connection`.
- [x] `cargo test`: 18 birim + 6 MIME fixture + 5 taklit sunucu senaryosu geçiyor (rustc 1.100.1, imaj rust:1.100.1).
- [x] `./greenmail-test.sh`: GreenMail 2.1.9 uçtan uca geçiyor; kap test sonunda siliniyor.
- [x] `./docker-clippy.sh` (-D warnings, tüm hedefler ve özellikler) temiz.
- [x] README: kütüphane kanıtları, arayüz, komutlar, yalnız taklitle sınananlar, iOS riskleri, lisanslar, bağlama notları.

## Sıradaki (çekirdeğe bağlayan ajan)
- [ ] `[workspace]` tablosunu silip `core/Cargo.toml` üyelerine ekle (README "Çekirdeğe bağlarken").
- [ ] `ImapBackend` karşılığını kumru-core'da bu tiplerle yaz; Node `test/imap/greenmail.test.js`'i Rust motoruna karşı koştur.
- [ ] Mac'te `cargo build --target aarch64-apple-ios` (ring için Xcode gerekir; burada doğrulanamadı).
- [ ] Gerçek hesapta ilk deneme: yalnız okuma (D-gmail-imap.md 6. bölüm).

## Kararlar
- IMAP: async-imap 0.12 (Delta Chat/chatmail çekirdeği aynı sürümü iOS/Android'de kullanıyor). COPYUID/APPENDUID, X-GM-THRID,
  BODYSTRUCTURE için kendi yanıt okuyucumuz (`collect`): async-imap'in `Fetch`/`uid_mv`/`append` bunları bırakıyor.
- SMTP: lettre 0.11 düşük düzey `AsyncSmtpConnection`; RCPT TO tek tek (üst düzey `send` reddedileni bildirmiyor).
  Hiç alıcı kabul edilmezse `RecipientsRejected` hatası, DATA gönderilmez (nodemailer de hata fırlatıyor).
- MIME: mail-parser 1.0 (RFC 8621 `attachments()` Node'dan farklı: yaprakları kendimiz geziyoruz).
- TLS: rustls + ring + webpki-roots (OpenSSL yok). ring sağlayıcısı rustls 0.23.48'de "deprecated": bilinçli, README'de.
- IDLE ayrı bağlantıda (`Watcher`); eylem/eşitleme tek `ImapClient` bağlantısında. Hesap başına 2 bağlantı.
- Klasör yolları genel arayüzde UTF-8; sunucuya değiştirilmiş UTF-7 ile gider.
- Message-ID/References açılı ayraçlı (Node veritabanı biçimi).
- `fetch_part` tek istek: GreenMail'in kısmi FETCH yanıtı (`BODY[2]<0>{n}`, boşluk eksik) imap-proto'yu bozuyor (ÇIKMAZ: dilimli
  indirmeyi GreenMail'e karşı yeniden deneme).
