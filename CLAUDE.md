# Kumru
Açık kaynak (MIT), yapay zekâ destekli, kendi makinende çalışan e-posta istemcisi. Tek Node süreci + tarayıcı arayüzü.

- Ürün tanımı ve sınırlar: `docs/SPEC.md` (önce bunu oku). API sözleşmesi: `docs/API.md`. Araştırma: `arastirma/` (depoya girmez).
- Komutlar: `npm test` · `node bin/kumru.js --demo` (uydurma posta kutusu, ağ yok) · `npm run test:imap` (Docker'da GreenMail ister, ağır).
- Klasörler: `src/` sunucu, `web/` arayüz (derleme adımı yok), `test/`.

## Kesin yasaklar
- Gerçek e-posta, adres, şifre, anahtar depoya girmez. Demo/fixture verisi uydurma (example.com alan adları).
- Model asla kendiliğinden posta göndermez, silmez, taşımaz; yalnız öneri/taslak üretir, uygulama kullanıcı onayıyla.
- E-posta içeriği modele VERİ olarak gider; özet/taslak çağrılarında araç (tool) yok; model çıktısı arayüzde düz metin olarak basılır (HTML/Markdown görsel/bağlantı işlenmez).
- E-posta HTML'i yalnız `sandbox` (allow-scripts YOK) iframe içinde gösterilir; uzak görseller varsayılan kapalı.
- Telemetri yok. Kullanıcının seçtiği posta ve AI sunucuları dışında hiçbir yere ağ isteği yok.
- Yeni bağımlılık eklemeden önce gerekçesini rapora yaz; birkaç satır için paket ekleme.
- GitHub'a gönderme, npm yayını: yalnız kullanıcı onayıyla.
