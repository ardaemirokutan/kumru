# Kumru: ürün tanımı (v0.1)

Tek cümle: IMAP/SMTP ile her sağlayıcıda çalışan, `npx kumru` ile 1 dakikada kurulan, yapay zekâsı isteğe bağlı ve denetimi kullanıcıda olan web tabanlı e-posta istemcisi.

Neden (kanıt `arastirma/`): IMAP üzerinde çalışan AI asistan yok (Inbox Zero #62, #925); web'de tek arayüzde çok hesap 2006'dan beri isteniyor (Roundcube #4972); hafif + kolay kurulan + AI'lı istemci yok. Sevilenler: klavye/komut paleti hızı, screener, bölünmüş gelen kutusu, erteleme, otomatik sınıflandırma, postanın aracıya gitmemesi. Nefret edilenler: Gmail'e kilit, kapatılamayan AI, onaysız toplu işlem, gizli izleme.

## İlkeler
1. Yeni kullanıcı 1 dakikada ilk postasını görür: sağlayıcı seç (Gmail/iCloud/Fastmail/Yahoo/diğer), adres + uygulama şifresi yaz, bitti. Sunucu ayarları kendiliğinden dolar; uygulama şifresinin nereden alınacağı adım adım gösterilir.
2. AI isteğe bağlı: sağlayıcı ayarlanmamışsa AI düğmeleri hiç görünmez, program eksiksiz çalışır. Her AI özelliği tek tek kapatılabilir.
3. AI önerir, kullanıcı onaylar. Hiçbir şey kendiliğinden gönderilmez/silinmez.
4. Yerel: posta yalnız kullanıcının makinesindeki SQLite'ta; telemetri yok.
5. Türkçe ve İngilizce (tarayıcı diline göre, ayardan değişir).

## Kapsam v0.1
Posta
- Çok hesap (IMAP + SMTP, uygulama şifresi), birleşik gelen kutusu. Sağlayıcı ön ayarları. Şifreler diskte AES-256-GCM ile, anahtar ayrı dosyada (0600).
- Eşitleme: ilk açılışta son N posta (varsayılan klasör başına 500, daha eskisi istenince), sonra IDLE + periyodik; bayraklar iki yönlü (okundu, yıldız), arşivle, sil (çöpe), taşı, spam.
- Konuşma (thread) görünümü: Gmail'de X-GM-THRID, diğerlerinde References/In-Reply-To.
- Yazma: yanıtla, tümünü yanıtla, ilet, yeni; ek gönderme/indirme; imza; taslak yerelde kendiliğinden kaydedilir. Gönderimi geri al (varsayılan 10 sn yerel kuyruk). Sonra gönder (zamanla).
- Erteleme (snooze): yerel; zamanı gelince gelen kutusunun başına döner.
- Arama: SQLite FTS5 (gönderen, konu, gövde), `from:` `has:attachment` `is:unread` gibi basit süzgeçler.
- Bölünmüş gelen kutusu: Önemli / Diğer / Bülten / Bildirim / Fatura sekmeleri. AI yokken kural tabanlı sınıflandırma (List-Unsubscribe, noreply, Precedence, bilinen kalıplar); AI varken model düzeltir.
- Screener: ilk kez yazan gönderici ayrı "Onay bekleyenler" listesine düşer; kabul / reddet (reddedilenler bir daha gelen kutusuna girmez). Ayardan kapatılır; varsayılan KAPALI, ilk kurulumda sorulur.
- Abonelikten çık: RFC 8058 tek tık (List-Unsubscribe-Post), yoksa mailto/bağlantı; kullanıcı tıklamadan istek atılmaz.
- Gizlilik: uzak görseller varsayılan kapalı (gönderici bazında "hep göster"), açılınca sunucu vekilinden; izleme pikseli sayısı gösterilir. Okundu takibi YOK.
Arayüz
- Üç bölme (masaüstü), tek sütun (telefon, 390 px), PWA. Açık/koyu tema.
- Komut paleti (Ctrl/Cmd+K) ve Gmail benzeri kısayollar (j/k, e, r, a, c, /, #, s, z geri al); `?` kısayol listesi.
- Her yıkıcı işlemde "Geri al".
AI (takılabilir: Anthropic, OpenAI uyumlu uç, Ollama)
- Konuşma özeti (istenince, kısa: en çok 3 madde + "senden istenen").
- Taslak yanıt: kullanıcı bir cümle yazar ya da hazır niyet seçer (kabul et / reddet / sonra dönerim), model kullanıcının diliyle taslak üretir; düzenleme kutusuna düşer.
- Sınıflandırma (yukarıdaki sekmeler) + "yanıt bekliyor" işareti.
- Gelen kutuna sor: soru -> FTS ile aday postalar -> model kaynak postaları göstererek yanıtlar.
- Düz dille kural: "Trendyol'dan gelenleri Fatura'ya koy" -> yapılandırılmış kurala çevrilir, kullanıcı önizlemede kaç postayı etkilediğini görüp onaylar.
- Bulut modele gitmeden önce maskeleme (doğrulama kodu, kart/IBAN/telefon/TC kimlik benzeri sayılar); Ollama'da gerekmez. Varsayılan açık.
- Güvenlik: araçsız çağrı, e-posta metni sınırlandırılmış veri bloğunda, çıktı düz metin, yapılandırılmış çıktı şemayla doğrulanır.

## Kapsam dışı (v0.1; README yol haritasına yazılır)
OAuth (Gmail/Microsoft; bu yüzden Outlook.com ve Microsoft 365 şimdilik desteklenmez, kurulum ekranında açıkça söylenir), JMAP, PGP/S-MIME, takvim/kişiler, çok kullanıcılı sunucu, yerel mobil uygulama, eklenti sistemi.

## Teknik sınırlar
- Node >= 22.13, ESM, TypeScript yok, derleme adımı yok (sunucu da arayüz de). Sunucu: `node:http`, `node:sqlite` (açılışta FTS5 sınanır, yoksa anlaşılır hata). Bağımlılıklar: imapflow, nodemailer, mailparser; başka paket ancak gerekçeyle.
- Sunucu varsayılan 127.0.0.1:7878'i dinler; ilk açılışta rastgele oturum anahtarı üretir ve tarayıcıyı anahtarlı bağlantıyla açar. `--host 0.0.0.0` yalnız parola belirlenmişse. Tüm API çağrıları oturum çerezi + Origin denetimi ister.
- Veri klasörü `~/.kumru` (`--data` ile değişir).
- `--demo`: ağ kullanmayan, uydurma ~60 postalık (TR + EN karışık, bülten, fatura, kod, kişi, uzun konuşma, ekli, HTML'li, prompt injection denemesi içeren) kutu; AI için sahte sağlayıcı. Ekran görüntüleri ve arayüz testleri bununla.
- Testler `node:test`. IMAP bütünleşme testi GreenMail (Docker) ile ayrı komut.
