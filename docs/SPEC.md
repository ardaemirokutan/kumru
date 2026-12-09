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

---

# v0.2 (2026-12-08): "gerçek hesapta sorunsuz + gündelik kullanışlılık + masaüstü programı"

Öncelik sırası bağlayıcıdır: üstteki bitmeden alttakine geçilmez. v0.1'in ilkeleri ve yasakları aynen geçerli.

## A. Gerçek sağlayıcı uyumu (en öncelikli; kullanıcı ilk denemeyi Gmail ile yapacak)
- Özel klasörler SPECIAL-USE bayraklarıyla bulunur (\All, \Sent, \Trash, \Junk, \Drafts, \Archive), ada göre tahmin yalnız yedek.
- Gmail: aynı posta birden çok klasörde (Tüm Postalar, Gelen Kutusu, etiketler) görünür; birleşik liste, arama ve sayaçlarda TEK kez görünmeli. Arşivle = Gelen Kutusu'ndan çıkar (Tüm Postalar'da kalır); Sil = Çöp'e taşı; Spam = Spam'e taşı. Gmail SMTP gönderilen postayı kendisi Gönderilenler'e koyar: ikinci kopya eklenmez. Konuşma kimliği X-GM-THRID.
- iCloud, Fastmail, Yahoo ön ayarları resmî belgeyle yeniden doğrulanır. Eşzamanlı bağlantı sınırlarına uyulur.
- Bağlantı kopması, kimlik hatası, kota: kullanıcıya anlaşılır durum (hesap satırında) ve kendiliğinden yeniden bağlanma.
- Büyük kutu: ekler belirli boyutun üstündeyse (varsayılan 1 MB) ilk eşitlemede indirilmez, açılınca/indirilince çekilir.
- Şema değişiklikleri GÖÇ (migration) ile: var olan `~/.kumru/kumru.db` veri kaybı olmadan yükselir (PRAGMA user_version), göç testi yazılır.

## B. Gündelik kullanışlılık
1. Çoklu seçim + toplu işlem (arşivle, sil, okundu/okunmadı, taşı, ertele, kategori), "görünenlerin tümünü seç", toplu işlemde Geri al.
2. Doğrulama kodları: postadaki tek kullanımlık kod yerelde (AI'sız) algılanır; listede ve konuşmada "Kodu kopyala".
3. Abonelikler ekranı: liste postası gönderenleri (posta sayısı, son tarih); gönderici başına "çık", "hepsini arşivle", "hep Bülten'e koy".
4. Ekler ekranı: tüm ekler, türe/gönderene göre süzme, arama, konuşmaya git.
5. Güvenlik uyarısı: SPF/DKIM/DMARC başarısız ya da görünen ad ile adres alanı çelişiyor (ör. adı "PayPal", alanı ilgisiz) ise konuşmada açık uyarı şeridi; AI gerektirmez.
6. Elle kurallar: gönderen/konu/alıcı koşulu -> kategori, arşivle, okundu, yıldız; kural yönetim ekranı (düz dille kural da aynı listeye düşer); kurallar yeni gelen postaya uygulanır.
7. Hazır yanıtlar (şablon) ve hesap başına imza.
8. Yanıt gelmezse hatırlat: gönderirken "N gün içinde yanıt gelmezse hatırlat"; süre dolunca konuşma gelen kutusunun başına döner.
9. Gönderen engelle; konuşmayı sessize al.
10. Bildirim: yeni "Önemli" posta için tarayıcı/masaüstü bildirimi (izinle, ayardan kapatılır), sekme başlığında ve uygulama simgesinde okunmamış sayısı.
11. Yazma: sürükle-bırak ek, panodan görsel yapıştırma; masaüstünde tarayıcı geri tuşu pencereyi kapatır.
12. Kayıtlı aramalar (kenar çubuğunda "Görünümler").
13. Takvim daveti (.ics) eki: tarih/saat/yer özeti gösterilir (yanıt gönderme yok). Postayı .eml olarak indir, yazdır.

## C. AI (hepsi isteğe bağlı, tek tek kapatılır, araçsız, çıktı düz metin)
- "Bugün" özeti: istenince; bugünkü önemli postalar, yanıt bekleyenler, yaklaşan tarihler; her madde kaynak konuşmaya bağlanır.
- Yazarken metni dönüştür: kısalt, resmileştir, samimileştir, yazımı düzelt, çevir (dil seçilir). Sonuç önizlenir, kullanıcı "uygula" der.
- Postayı çevir (kullanıcının diline).

## D. Masaüstü programı (`desktop/`)
- Electron: çift tıklanır, kendi penceresi, sunucu program içinde yalnız loopback'te ve rastgele portta çalışır, parola sorulmaz (açılış anahtarı içeriden verilir). Veri `~/.kumru` (Windows'ta kullanıcı klasörü). Sistem tepsisi/okunmamış rozeti, yeni posta bildirimi, tek örnek (ikinci açılış var olan pencereyi öne getirir), bağlantılar varsayılan tarayıcıda açılır.
- GitHub Actions: etiket (v*) itilince Windows (kurulum .exe), macOS (.dmg), Linux (AppImage) derlenir ve sürüme eklenir. İmzasız; README'de SmartScreen uyarısı dürüstçe yazılır.

## Kapsam dışı (v0.2)
OAuth (Outlook/M365), App Store / Play Store mobil uygulaması (Apple geliştirici hesabı kararı kullanıcıda), PGP/S-MIME, JMAP, takvim/kişi eşitleme, çok kullanıcılı sunucu.

## E. Google ile tek tuş giriş ve profil resimleri (v0.4; Arda onayladı, 2026-12-09)
- Google ile giriş uygulama şifresi olmadan: hazır istemci kimliği ortamdan ya da veri klasöründeki `oauth.json`'dan okunur (depoya girmez); mobil uygulama iOS istemcisiyle PKCE kodu alır, motor değiştirir ve hesabı XOAUTH2 ile ekler (`docs/API.md` §3b).
- Gönderen profil resimleri iki kaynaktan, Ayarlar'dan ayrı ayrı kapatılır: (a) Google kişileri, varsayılan açık, yalnız Google OAuth hesabında, zaten bağlı olunan Google'a gider; (b) şirket logosu (BIMI, yoksa site simgesi), varsayılan açık, ilk açılışta tek seferlik bilgilendirme gösterilir.
- **İlke 4 / "seçilen sunucular dışında ağ isteği yok" kuralına bilinçli istisna (kullanıcı onayı: Arda, 2026-12-09, "ikisi birden"):** şirket logosu için gönderenin alan adına (DNS + https) istek atılır; bu, o alana postanın açıldığını sezdirebilir. Sınırlar: kişisel posta alanlarına istek yok, yalnız https, özel/yerel adres yok, boyut/süre/yönlendirme sınırı, sonuç önbellekte (alan başına en çok günde/haftada bir), SVG yalnız güvenli alt küme. Ayarlar'dan kapatılınca hiçbir istek atılmaz. Demo kipinde ağ yok.
