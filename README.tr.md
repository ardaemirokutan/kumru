# Kumru

Kumru, kendi bilgisayarınızda çalışan bir e-posta istemcisidir: tek bir Node.js süreci, tarayıcı arayüzü ya da masaüstü programı, her IMAP/SMTP hesabı ve yalnız öneride bulunan, isteğe bağlı yapay zekâ.

[English](README.md)

Durum: v0.3, erken sürüm. Önem verdiğiniz bir hesabı bağlamadan önce [Bilinen sınırlar](#bilinen-sınırlar) bölümünü okuyun.

<p>
  <img src="docs/assets/konusma-1440-light.png" alt="Masaüstünde Kumru: klasörler, araçlar, bölünmüş gelen kutusu ve özetiyle açık bir konuşma" width="62%">
  <img src="docs/assets/gelen-kutusu-390-light.png" alt="Telefonda Kumru: tek sütunda gelen kutusu" width="17%">
  <img src="docs/assets/konusma-390-light.png" alt="Telefonda bir konuşma: üstte özet kartı, altında iletiler, en altta eylem çubuğu" width="17%">
</p>

## Neler yapar

- Birden çok hesap tek bir birleşik gelen kutusunda; yazışmalar konuşma olarak gruplanır.
- Bölünmüş gelen kutusu: Önemli, Diğer, Bülten, Bildirim, Fatura. Yapay zekâ yokken kurallarla ayrılır; açarsanız model düzeltir.
- Screener: size ilk kez yazanlar kabul ya da reddetmenizi bekler (varsayılan kapalı, kurulumda sorulur).
- Erteleme, sonra gönderme, gönderimi geri alma; her arşivleme, silme, taşıma ve spam işleminde "Geri al".
- `from:`, `has:attachment`, `is:unread`, `after:2026-12-01` gibi süzgeçlerle arama.
- Listelerden çıkma (RFC 8058 tek tık, mailto ya da bağlantı); her zaman onayınızdan sonra.
- Uzak görseller varsayılan kapalıdır; açtığınızda yerel bir vekil üzerinden yüklenir, izleme pikselleri sayılır.
- Çoklu seçim ve toplu işlem: onay kutusu, Shift ile aralık, `x` tuşu, telefonda uzun basış; arşivle, sil, okundu/okunmadı, taşı, ertele, sekme değiştir; hepsi tek "Geri al" ile.
- Doğrulama kodları yerelde algılanır; listede ve konuşmada "Kodu kopyala".
- Sahtecilik uyarısı: SPF/DKIM/DMARC başarısızsa ya da görünen ad ile adres çelişiyorsa konuşmanın üstünde nedeni yazan bir şerit ve "bu göndericiyi engelle".
- Abonelikler ekranı (çık, hepsini arşivle, hep Bülten'e koy) ve Ekler ekranı (türe göre süzme, arama, konuşmaya gitme).
- Elle kurallar: gönderen, alıcı, konu ya da metin koşulu; sekmeye koy, arşivle, okundu yap, yıldızla. Önizleme kaç postayı etkilediğini gösterir.
- Hazır yanıtlar, hesap başına imza, kayıtlı aramalar ("Görünümler"), konuşmayı sessize alma, gönderen engelleme.
- "Yanıt gelmezse hatırlat": gönderirken seçilir; süre dolunca konuşma gelen kutusunun başına döner.
- Takvim daveti (.ics) özeti, postayı .eml olarak indirme, yazdırma (düz metin).
- Yeni "Önemli" posta için bildirim (izinle; yalnız gönderen ve konu görünür), sekme başlığında ve uygulama simgesinde okunmamış sayısı.
- Yazarken sürükle-bırak ek ve panodan görsel yapıştırma.
- Büyük ekler ilk eşitlemede indirilmez; eke dokununca posta sunucusundan çekilir.
- Hesap durumu (bağlı, eşitleniyor, şifre kabul edilmedi, bağlantı yok) ve ne yapılacağı arayüzde yazar; şifre hesabı silmeden güncellenir.
- Komut paleti (Ctrl/Cmd+K) ve Gmail benzeri kısayollar; her şey fareyle ve dokunarak da yapılır.
- Masaüstünde üç bölme, telefonda tek sütun, açık ve koyu tema, PWA olarak kurulabilir.
- Ayarlar > Görünüm altında üç stil: Sade (varsayılan: beyaz zemin, tek mavi vurgu, yuvarlak hatlar), Canlı (fuşya ve nane, kalın başlıklar) ve Keskin (soğuk gri ve kobalt, küçük köşeler, sıkı satırlar). Seçim sunucuda değil tarayıcıda saklanır.
- Arayüz Türkçe ve İngilizce.

## Hızlı başlangıç

Node.js 22.13 ya da daha yenisi gerekir. Kumru henüz npm'de yayınlanmadı; depodan kurulur:

```sh
git clone https://github.com/ardaemirokutan/kumru.git kumru
cd kumru
npm install
npm start
```

`npm start`, `127.0.0.1:7878` adresini dinler, tek kullanımlık bir giriş bağlantısı yazar ve tarayıcıda açar. Postalar ve ayarlar `~/.kumru` klasöründe durur (`npm start -- --data <klasör>` ile değişir; tüm seçenekler için `npm start -- --help`).

Hesap bağlamadan göz atmak için:

```sh
npm run demo
```

Demo, uydurma yaklaşık 60 postalık bir kutu ve sahte bir yapay zekâ kullanır. Ağa istek atmaz, diske yazmaz.

## Masaüstü programı

`desktop/` klasöründe Kumru'nun Electron ile paketlenmiş hâli vardır: çift tıklanır, kendi penceresinde açılır, sunucu programın içinde yalnız `127.0.0.1` üzerinde çalışır, adres ya da parola yazılmaz. Veri yine `~/.kumru` klasöründedir. Geliştirme, derleme ve güvenlik modeli: [desktop/README.md](desktop/README.md).

- Kurulum dosyaları (Windows `.exe`, macOS `.dmg`, Linux `.AppImage`) bir sürüm etiketi itildiğinde derlenir ve [GitHub Releases](https://github.com/ardaemirokutan/kumru/releases) sayfasına eklenir. Orada henüz sürüm yoksa `cd desktop && npm install && npm run dist` ile kendiniz derleyebilirsiniz.
- Paketler imzasızdır. Windows'ta SmartScreen uyarı gösterir ("Ek bilgi" > "Yine de çalıştır"); macOS'ta Gatekeeper engeller (Sistem Ayarları > Gizlilik ve Güvenlik > "Yine de Aç").
- Otomatik güncelleme yoktur; yeni sürüm elle indirilip kurulur.

## Hesap ekleme

Kumru IMAP ve SMTP ile bağlanır. İki giriş yöntemi vardır.

### Giriş yöntemleri

**Uygulama şifresi (varsayılan).** Aşağıdaki tablodaki her sağlayıcıyla çalışır. Sağlayıcınızda Kumru için ayrı bir şifre oluşturursunuz; normal şifreniz hiç girilmez. Kurulum ekranı seçtiğiniz sağlayıcı için adımları gösterir ve sunucu ayarlarını kendisi doldurur.

| Sağlayıcı | Uygulama şifresi nereden alınır |
|---|---|
| Gmail | 2 adımlı doğrulamayı açın, sonra `myaccount.google.com/apppasswords` sayfasında uygulama şifresi oluşturun. Workspace ve Gelişmiş Koruma hesaplarında bu seçenek olmayabilir. |
| iCloud | `account.apple.com` adresinde oturum açıp "Uygulamaya özel parolalar" bölümünden oluşturun. Kullanıcı adı `@icloud.com` adresinizdir. |
| Fastmail | Ayarlar > Gizlilik ve Güvenlik > Uygulama parolaları: IMAP/SMTP erişimli yeni bir parola oluşturun. Ana parola çalışmaz. |
| Yahoo | Ön ayarı vardır; adımlar kurulum ekranında yazar. |
| Diğer | IMAP ve SMTP sunucusunu, portu ve güvenlik türünü kendiniz yazarsınız. |

**OAuth (Microsoft ve Google).** Outlook.com, Hotmail ve Microsoft 365 yalnız OAuth kabul eder; bunlar için tek yol budur. Gmail iki yöntemle de bağlanabilir. Kumru kendi istemci kimliğiyle gelmez: Microsoft'ta ya da Google'da kendi uygulamanızı kaydedip kimliğini Ayarlar > Giriş kimlikleri bölümüne yapıştırırsınız. Nedeni: ortak bir Gmail istemcisi, kısıtlı `https://mail.google.com/` kapsamı için Google doğrulamasından geçmek zorunda; bu doğrulama ücretli bir dış güvenlik denetimi içerir. Bu yüzden ortak bir kimlik gömülmedi.

- Microsoft (cihaz koduyla giriş): Microsoft Entra'da yeni bir uygulama kaydı açın, hesap türü "Herhangi bir kuruluş dizinindeki hesaplar ve kişisel Microsoft hesapları" olsun. Yönlendirme adresi gerekmez. Kimlik doğrulama bölümünde "Genel istemci akışlarına izin ver" seçeneğini Evet yapın. Kumru kısa bir kod gösterir; bu kodu herhangi bir tarayıcıda Microsoft'un sayfasına girersiniz.
- Google (PKCE ile tarayıcıdan giriş): Google Cloud'da Gmail API'yi etkinleştirin, izin ekranına `https://mail.google.com/` kapsamını ekleyin, uygulamayı yayınlayın (Test durumunda kalırsa giriş 7 günde bir düşer) ve uygulama türü "Masaüstü uygulaması" olan bir OAuth istemcisi oluşturun. İstemci kimliğini ve istemci sırrını Kumru'ya yapıştırın. Google girişi yalnız Kumru aynı bilgisayarda (`127.0.0.1`) açıkken çalışır.
- Anahtarlar şifreler gibi şifreli saklanır ve kendiliğinden yenilenir. Yenileme reddedilirse (izni geri aldınız ya da süresi doldu) hesapta "yeniden giriş yapın" yazar; yerel postalarınız yerinde kalır.
- **Gerçek bir Google ya da Microsoft hesabıyla henüz sınanmadı.** Akışlar yalnız taklit yanıtlarla sınandı.

Bağlantı kurulamazsa Kumru hangi tarafın (gelen ya da giden) neden başarısız olduğunu ve ne deneyebileceğinizi söyler. Uygulama şifresi sonradan değişirse Ayarlar > Hesaplar > "Şifreyi güncelle" ile yenisini yazarsınız; yeni şifre kaydedilmeden önce sunucuda sınanır, postalarınız ve ayarlarınız yerinde kalır.

## Yapay zekâ (isteğe bağlı)

Ayarlardan bir sağlayıcı seçene kadar yapay zekâ kapalıdır. Kapalıyken hiçbir yapay zekâ düğmesi görünmez ve hiçbir modele bir şey gitmez. Her özelliğin kendi anahtarı vardır.

| Sağlayıcı | Ne girilir |
|---|---|
| Anthropic | API anahtarı (model isteğe bağlı) |
| OpenAI uyumlu sunucu | Sunucu adresi, model, API anahtarı |
| Ollama | Model (bilgisayarınızda çalışır; posta makineden çıkmaz) |

Modele ne, ne zaman gider:

- **Özetle**: baktığınız konuşma; yalnız "Özetle"ye bastığınızda.
- **Taslak yanıt**: o konuşma ve yazdığınız yönerge. Taslak düzenleme kutusuna düşer; gönderip göndermemek sizin elinizdedir.
- **Gelen kutuna sor**: Kumru önce yerelde arar, modele en çok 8 eşleşen posta verir.
- **Düz dille kural**: model cümlenizi kurala çevirir. Kaç postayı etkilediğini görür, onaylarsınız; onaysız hiçbir şey kaydedilmez.
- **Bugün**: bugün gelen Önemli postalar ve son 14 günün yanıt bekleyenleri (en çok 20 konuşma); yalnız "Bugün" ekranını açtığınızda. Her madde kaynak konuşmaya gider.
- **Metni dönüştür** (kısalt, resmileştir, samimileştir, yazımı düzelt, çevir): yazdığınız metin ya da seçtiğiniz bölüm. Sonucu önizlersiniz; "Uygula" demeden metniniz değişmez.
- **Postayı çevir**: o posta; yalnız siz istediğinizde.
- Yeni postaların **kendiliğinden sınıflandırılması** varsayılan kapalıdır. Açıkken yeni postalar modele gider; model yalnız sekmeyi ve "yanıt bekliyor" işaretini değiştirebilir.

Posta bulut modele gitmeden önce doğrulama kodları ile kart, IBAN, telefon ve kimlik numarası benzeri sayılar maskelenir (varsayılan açık; Ollama'da uygulanmaz). Posta metni sınırları belli bir veri bloğu olarak verilir, çağrılar araçsız yapılır, model çıktısı düz metin olarak gösterilir. Model hiçbir zaman posta göndermez, silmez, taşımaz; bu işlemlerin her biri sizin ayrı bir tıklamanızdır.

## Gizlilik ve güvenlik modeli

- Postalar bilgisayarınızdaki bir SQLite veritabanında durur. Hesap şifreleri diskte şifrelidir (AES-256-GCM), anahtar ayrı bir dosyadadır.
- Telemetri yoktur. Kumru yalnız sizin ayarladığınız posta sunucularına ve yapay zekâ sunucusuna bağlanır.
- Sunucu `127.0.0.1` adresini dinler. Giriş, beş dakika geçerli tek kullanımlık bir anahtarla (URL parçasında taşınır), sonrasında HttpOnly ve SameSite=Strict bir çerezle yapılır. Oturumu kapatmak ya da yeni parola belirlemek, tüm cihazlardaki oturumları sonlandırır. İsteklerde Origin ve Host denetlenir. Başka bir adresi dinlemek için önce parola belirlemek gerekir (`npm start -- --set-password`).
- E-posta HTML'i sunucuda yeniden yazılır ve yalnız betik çalıştıramayan, aynı kökene erişemeyen sandbox'lı bir iframe içinde, kendi Content-Security-Policy'siyle gösterilir.
- Uzak görseller siz isteyene kadar engellidir. İstediğinizde, özel ağ adreslerine gitmeyi reddeden yerel bir vekil tarafından çekilir; gönderen tarayıcınızı görmez. Okundu bilgisi gönderilmez.
- Ekler her zaman indirilir, tarayıcıda açılmaz.

## Klavye kısayolları

| Tuş | Eylem |
|---|---|
| `Ctrl/Cmd+K` | Komut paleti |
| `j` / `k` | Sonraki / önceki konuşma |
| `u` ya da `Esc` | Listeye dön |
| `/` | Ara |
| `c` | Yeni posta |
| `r` / `a` / `f` | Yanıtla / tümünü yanıtla / ilet |
| `Ctrl/Cmd+Enter` | Gönder |
| `e` | Arşivle |
| `#` | Sil (çöpe taşı) |
| `b` | Ertele |
| `s` | Yıldız |
| `Shift+U` | Okunmadı yap |
| `!` | Spam bildir |
| `m` | Konuşmayı sessize al / sesi aç |
| `x` | Konuşmayı seç / bırak (seçim varken `e` ve `#` seçililere uygulanır) |
| `z` | Geri al |
| `g` sonra `i` / `s` / `d` / `t` / `a` / `b` | Gelen Kutusu / Yıldızlı / Taslaklar / Gönderilenler / Tüm postalar / Bugün |
| `?` | Kısayol listesi |

## Bilinen sınırlar

- Gerçek Gmail ya da iCloud hesabıyla henüz sınanmadı. Gmail'e özgü davranışlar (aynı postanın birden çok klasörde görünmesi, arşivleme, Gönderilenler kopyası) ve IMAP/SMTP kodu yalnız taklit sunucuyla ve GreenMail adlı sınama posta sunucusuyla sınandı.
- Gerçek Anthropic, OpenAI uyumlu ya da Ollama API'leriyle henüz sınanmadı; yalnız sahte sağlayıcıyla sınandı.
- Masaüstü programı yalnız Linux'ta sınandı. Windows ve macOS paketleri sürüm iş akışında (CI) derlenir; bu paketler gerçek makinede henüz denenmedi. Komut satırı sürümü de Windows'ta sınanmadı.
- Kural eylemleri (arşivle, okundu yap, yıldızla) yalnız Kumru çalışırken gelen postaya uygulanır; Kumru kapalıyken gelenlere kendiliğinden işlemez.
- Bildirimler tarayıcı izni ister. iPhone ve iPad'de yalnız Kumru "Ana Ekrana Ekle" ile kurulduktan sonra çalışır; gerçek telefonda denenmedi.
- Yazdırma postanın düz metnini basar; HTML görünümü basılmaz.
- Takvim davetinin yalnız özeti gösterilir; davete yanıt gönderilmez.
- Arayüz kendiliğinden yalnız Chromium'da sınanıyor; Safari, Firefox ve gerçek telefonlar denetlenmedi.
- OAuth girişi (Microsoft ve Google) gerçek hesapla denenmedi ve kendi uygulama kaydınızı ister (bkz. [Giriş yöntemleri](#giriş-yöntemleri)).
- Google girişi yalnız Kumru aynı bilgisayarda açıkken çalışır; ağdan ya da alan adıyla açılan Kumru'da Gmail için uygulama şifresi kullanılır.
- HTML temizleyici regex tabanlıdır. Asıl güvence sandbox'lı iframe ile Content-Security-Policy'dir; temizleyici ek katmandır.
- HTML postanın yüksekliği kestirilir, çünkü sandbox'lı çerçeve ölçülemez. Her postanın yanında "büyüt" denetimi vardır.
- Tek kullanıcılıdır; ayrı kullanıcı hesapları yoktur.
- Yalnız düz metin yazılır.

## Yol haritası

v0.3 kapsamı dışında, sonrası için düşünülenler: JMAP, PGP ve S/MIME, takvim ve kişi eşitleme, çok kullanıcılı sunucu, App Store / Play Store mobil uygulaması, eklenti sistemi.

## Geliştirme

Sunucuda da arayüzde de derleme adımı yoktur. Klasörler: `src/` sunucu, `web/` arayüz, `desktop/` masaüstü programı, `test/` testler, `docs/SPEC.md` ürün tanımı, `docs/API.md` ikisi arasındaki HTTP sözleşmesi.

```sh
npm test            # birim testleri (node:test)
npm run test:web    # demo sunucuya karşı arayüz duman testi
npm run test:imap   # IMAP/SMTP bütünleşme testi, Docker ister (GreenMail)
npm run shots       # docs/assets içindeki ekran görüntülerini yeniden üretir
```

`test:web` ve `shots`, makinenizde kurulu Playwright'ı kullanır (`npm i -g playwright && npx playwright install chromium`); Playwright bu projenin bağımlılığı değildir. Çalışma zamanı bağımlılıkları `imapflow`, `nodemailer` ve `mailparser`'dır.

## Teşekkür

Kumru'daki fikirler başka posta istemcilerinden geliyor:

- [Inbox Zero](https://github.com/elie222/inbox-zero): düz dille yazılan kurallar, taslak yazan ama göndermeyen yapay zekâ, yanıt bekleyenlerin izlenmesi.
- [Godwit](https://github.com/godwit-email/godwit): hassas verinin bulut modele gitmeden önce yerelde maskelenmesi, tek tıkla abonelikten çıkma.
- HEY: ilk kez yazanlar için Screener.
- Superhuman: klavye öncelikli kullanım, komut paleti ve bölünmüş gelen kutusu.
- Mailbox ve Google Inbox: erteleme ve kaydırma hareketleri.
- Mimestream: postanın aracı sunucu olmadan sağlayıcıdan doğrudan makinenize gelmesi.

## Lisans

[MIT](LICENSE)
