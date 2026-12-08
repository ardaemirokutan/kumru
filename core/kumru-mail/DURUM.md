# kumru-mail: durum (devralan için)

Görev: `kumru-rust-posta`. Rust posta katmanı (IMAP + SMTP + MIME), `kumru-core`'dan bağımsız sandık. Her commit'te güncellenir.

## Tamam
- [x] Sandık iskeleti, Docker derleme betikleri (`docker-cargo.sh`, `docker-clippy.sh`).
- [x] Genel arayüz: `ImapClient` (bağlan, klasör+rol, eşitleme farkı, indir+ayrıştır, tembel ek, bayrak, taşı/kopyala/sil, APPEND), `Watcher` (IDLE + üstel bekleme), `smtp::send` (alıcı bazında ret), `parse_message`.
- [x] Birim testleri (rol eşleme, tembel ek yapısı, mUTF-7, hata sınıfları, bekleme), clippy temiz.

## Sıradaki
- [ ] MIME fixture testleri (`tests/parse.rs`).
- [ ] Taklit IMAP sunucusuyla senaryolar (Gmail X-GM-*, CONDSTORE, COPYUID, XOAUTH2).
- [ ] GreenMail bütünleşme testi (`--features greenmail`).
- [ ] README.

## Kararlar
- IMAP: async-imap 0.12 (Delta Chat/chatmail çekirdeği aynı sürümü iOS/Android'de kullanıyor). COPYUID/APPENDUID, X-GM-THRID, BODYSTRUCTURE için kendi FETCH okuyucumuz (`collect`): async-imap'in `Fetch`/`uid_mv`/`append` bunları bırakıyor.
- SMTP: lettre 0.11 düşük düzey `AsyncSmtpConnection`; RCPT TO tek tek (üst düzey `send` reddedileni bildirmiyor).
- MIME: mail-parser 1.0 (RFC 8621 `attachments()` Node'dan farklı: yaprakları kendimiz geziyoruz).
- TLS: rustls + ring + webpki-roots (OpenSSL yok). ring sağlayıcısı rustls 0.23.48'de "deprecated": bilinçli, README'de.
- IDLE ayrı bağlantıda (`Watcher`); eylem/eşitleme tek `ImapClient` bağlantısında. Hesap başına 2 bağlantı.
- Klasör yolları genel arayüzde UTF-8; sunucuya değiştirilmiş UTF-7 ile gider.
- Message-ID/References açılı ayraçlı (Node veritabanı biçimi).
