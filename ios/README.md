# Kumru iOS kabuğu

iPhone uygulaması: Rust motoru (`core/kumru-core`) statik kitaplık olarak uygulamaya gömülür, uygulama açılınca
motoru 127.0.0.1'de başlatır ve tam ekran WKWebView'u ona açar. Arayüz masaüstüyle aynı `web/` dosyalarıdır.

Bugünkü durum: tam motor (posta katmanı `kumru-mail`, rustls + ring dahil) iOS için derleniyor; simülatörde **demo
kipinde** (uydurma posta kutusu, bellekte) uçtan uca sınanıyor, **gerçek kipte** (Release, demo yok) ilk açılış ve hesap
sihirbazı sınanıyor. Gerçek bir posta hesabına bağlanma iOS'ta denenmedi. Hiçbir gerçek cihazda çalıştırılmadı,
TestFlight'a hiçbir şey yüklenmedi.

## Mimari

```
Kumru.app
├─ Swift kabuğu (ios/Kumru)         UIKit yaşam döngüsü + tam ekran WKWebView
├─ libkumru_ffi.a (ios/kumru-ffi)   C arayüzü (include/kumru.h) + kumru-core + gömülü SQLite
└─ web/                             depo kökündeki web/ klasörünün kopyası (derlemede alınır)
```

`ios/kumru-ffi` ince bir sarmalayıcıdır; `core/` içinde hiçbir dosya değişmedi.

- `src/lib.rs`: C sınırı. `unsafe` yalnız burada. Dört işlev: `kumru_start(data_dir, web_dir) -> port`,
  `kumru_launch_key()`, `kumru_string_free()`, `kumru_stop()`.
- `src/engine.rs`: `core/kumru/src/main.rs` ile aynı çağrılar (`App::create`, `server::serve`, `App::start`), kendi
  tokio çalışma zamanında (2 iş parçacığı). Farklar:
  - Port: son port veri klasöründeki `port` dosyasından okunur, boşsa yine o kullanılır, doluysa rastgele port.
    Aynı port = aynı köken: arayüzün yerel depolaması (tema, stil, dil) açılışlar arasında korunur (simülatörde görüldü).
  - Açılış anahtarı: `kumru-core` sunucu başına tek anahtar üretir. Kabuk arayüzü her yeniden yüklediğinde yeni anahtar
    ister; ikinci istekte sarmalayıcı sunucuyu aynı portta, aynı `App` üzerinde yeniden açar (posta durumu ve oturum
    çerezleri korunur).
  - Durdurma: çalışma zamanı kapatılır; dinleyici, açık bağlantılar ve zamanlayıcı düşer, port boşalır.
- Demo kipi: `KUMRU_DEMO=1` ortam değişkeni varsa `AppOptions.demo = true`.

Açılışta `Shell.swift`:

1. `KUMRU_DEMO` derleme koşulu varsa `setenv("KUMRU_DEMO", "1")`. `project.yml` bu koşulu **yalnız Debug**
   yapılandırmasında tanımlar; Release derlemesi gerçek kutuyla (`Application Support/Kumru`) açılır.
2. `kumru_start(Application Support/Kumru, <paket>/web)`; ardından `kumru_launch_key()` ile
   `http://127.0.0.1:<port>/?y=<n>#key=<anahtar>` yüklenir. Sayfa anahtarı `POST /api/login`'e gönderir, oturum çerezini
   alır; kullanıcı parola görmez. (`?y=<n>` her yüklemede değişir: yalnız `#...` değişirse WKWebView sayfayı yeniden
   yüklemez.)
3. Gezinme: yalnız kendi kökeni ve `about:blank`/`about:srcdoc` yüklenir. Dış `http/https/mailto` bağlantıları
   (yeni pencere istekleri ve `window.open` dahil) sistemde açılır; e-posta iframe'i kendi içinde başka yere gidemez.
4. İndirme: `download` öznitelikli bağlantılar, `Content-Disposition: attachment` yanıtları ve gösterilemeyen türler
   `WKDownload` ile indirme başına ayrı bir geçici klasöre iner, sonra sistem paylaşım sayfası açılır (Dosyalar'a
   kaydet, başka uygulamada aç). Dosya adı sunucudan gelir: yalnız son parçası kullanılır; boş, `.`, `..` ya da nokta
   ile başlayan ad `ek` olur; yol klasörün dışına çıkıyorsa indirme iptal edilir; sayfa kapanınca yalnız o klasör silinir.
5. Öne gelince `GET /api/session` ile motor yoklanır (2 sn); yanıt yoksa motor yeniden başlatılır ve arayüz yeni
   anahtarla yüklenir. Web içerik süreci ölürse arayüz yeniden yüklenir.

`Info.plist`: görünen ad "Kumru", ATS istisnası yalnız `NSAllowsLocalNetworking` (keyfi yüklemelere izin yok), yalnız
iPhone. Paket kimliği `dev.ardaemiro.kumru` (`project.yml`). Simge derlemede `web/icons/kumru-maskable-512.png`
dosyasından üretilir. Telemetri, çökme raporu, üçüncü taraf SDK yok.

Yaşam döngüsü ve klavye (`AppDelegate.swift`): UIKit sahne temsilcisi, tek pencere, kökü `WebViewController`.

- Web görünümü ekranı kaplar; klavye açılınca alt kenarı klavyenin üstüne çekilir (`keyboardLayoutGuide`), sayfa
  (100dvh) küçülür, odaklanan alan ve alt çubuklar görünür kalır. Görünüm küçülmezken WKWebView sayfayı yukarı
  kaydırıyor, yazma penceresinin üstü ekrandan çıkıyordu.
- **SwiftUI bilerek kullanılmıyor.** Web görünümü SwiftUI içinde barındırılırken, klavye açıkken odağı değiştiren her
  dokunuş (başka metin alanı, liste satırı) uygulamayı çökertiyordu: SIGABRT, `-[UIGestureRecognizer
  _delayTouchesForEvent:inPhase:]` içinde nil nesne (iOS 26.5 simülatörü; 10 çökme raporu, hepsi aynı yığın).
  Tek değişkenli ölçümlerle elenenler: kabuğun görünüm ayarları, klavye dili, dokunuş türü, küçültme yöntemi.
  SwiftUI kaldırılınca aynı dokunuşlar (Konu alanı, liste satırı, posta gövdesi) çökmedi. Gerçek cihazda bu çökmenin
  olup olmadığı bilinmiyor; mekanizma (hangi tanıyıcının dokunuşu geciktirdiği) Apple kodunun içinde, doğrulanmadı.

## SQLite ve FTS5

Karar: **gömülü SQLite** (`kumru-core`'un varsayılan `bundled-sqlite` özelliği; rusqlite SQLite'ı kaynaktan, FTS5 açık
derler). Gerekçe: masaüstüyle aynı SQLite sürümü ve aynı FTS5 davranışı; iOS'un sistem SQLite'ının sürümüne ve derleme
seçeneklerine bağımlılık yok. Sistem SQLite'ı denenmedi (gerek kalmadı).

Kanıt (CI): `libsqlite3-sys` C kaynağı `aarch64-apple-ios-sim` ve `aarch64-apple-ios` için Xcode araç zinciriyle
derlendi (hedef başına yaklaşık 50 sn); `kumru-core` açılışta FTS5 sınaması yapar ve geçmezse başlamaz; simülatörde
uygulama açıldı ve arama sınaması (`test3Arama`: "kapadokya" araması yalnız ilgili konuşmayı bırakır) geçti.
`hazirla.sh`, C derlemesi uygulamayla aynı en düşük iOS sürümünü hedeflesin diye `IPHONEOS_DEPLOYMENT_TARGET=16.0` verir.

Rust kitaplığının bağlanırken istediği sistem kitaplıklarını tahmin etmiyoruz: `hazirla.sh` bunları rustc'nin
`native-static-libs` notundan okuyup `build/Rust.xcconfig`'e yazar (bugün: `-framework CoreFoundation -liconv -lSystem
-lc -lm`).

Diğer bağımlılıklar: `getrandom` iOS'ta sistem kaynağını kullanır (ek ayar gerekmedi); tarih/saat biçimi arayüzde
tarayıcının yerel ayarından gelir (simülatörde `tr_TR` ile Türkçe tarih ve arayüz görüldü).

## Hat nasıl çalışır

Bu depo Mac'siz geliştirilir; derleme ve simülatör GitHub Actions'ta: `.github/workflows/ios.yml`. `ios-kabuk` dalına
itince ya da elle (`workflow_dispatch`) çalışır. Simülatör işi gizli değer ve imzalama istemez.

| Adım | Ne yapar |
|---|---|
| Motor sınamaları | `ios/kumru-ffi` içinde `cargo test --locked` (macOS): C arayüzü üzerinden giriş, demo postası, FTS5 araması, yeni anahtar, durdur/yeniden başlat |
| `ios/hazirla.sh` | iki hedef için `libkumru_ffi.a`, `build/Rust.xcconfig`, `web/` kopyası (`build/web`), 1024 px simge |
| `ios/proje-uret.sh` | XcodeGen ile `project.yml` -> `Kumru.xcodeproj` (depoya girmez); XcodeGen sürümü ve SHA-256 özeti betikte sabit |
| Simülatör | en yeni iOS çalışma zamanındaki ilk iPhone |
| XCUITest | `ios/KumruUITests`: aşağıdaki 8 sınama, Türkçe arayüzle |
| Bağımsız doğrulama | `simctl launch` + `simctl io screenshot` |
| Cihaz denetimi | `xcodebuild build -sdk iphoneos CODE_SIGNING_ALLOWED=NO` (yalnız derleme) |
| Çıktılar | `kumru-ios` artifact'ı: ekran görüntüleri, derleme ve sınama günlükleri |

Proje üreteci XcodeGen: koşucu imajında XcodeGen de Tuist de kurulu gelmiyor; XcodeGen tek arşivden iner ve tanımı
elle yazılabilen tek YAML dosyası.

Mac'te elle:

```sh
rustup target add aarch64-apple-ios-sim
ios/hazirla.sh
ios/proje-uret.sh
open ios/Kumru.xcodeproj
```

Mac'siz (Linux, Docker) yalnız sarmalayıcı sınanabilir: `ios/kumru-ffi` içinde `cargo test --locked`.

`kumru-ffi/Cargo.lock`, `core/Cargo.lock`'un kopyasıdır (aynı sürümler; ring 0.17.14, rustls 0.23.48 dahil). `kumru-core`'un bağımlılıkları
değişince yenilenmeli; yoksa `--locked` derleme durur.

## Doğrulananlar (simülatör, demo kipi)

Son çalışma, sürümler ve deneme sayısı: `ios/DURUM.md`. XCUITest'in doğruladıkları:

| Sınama | Doğrulanan |
|---|---|
| `test1GelenKutusuKonusmaOzet` | Demo gelen kutusu ("Kapadokya gezisi planı" dahil); konuşma açılır, gövde ve "Özetle" görünür; özet kartı gelir |
| `test2YazmaPenceresi` | "Yeni posta": klavye açıkken başlık ve Gönder ekranda ve klavyenin üstünde; gövdeye dokunup (odak değişir) yazılan metin gövdede, gövde ekranda |
| `test3Arama` | Arama motorda çalışır (FTS5): ilgisiz konuşma listeden çıkar |
| `test4AyarlarGorunumStili` | Ayarlar > Görünüm > stil seçimi (Sade / Canlı / Keskin) |
| `test5KoduKopyala` | "Kodu kopyala" düğmesi "Kopyalandı" der (pano yazımı WKWebView'da çalışıyor) |
| `test6EkIndirme` | Eke dokununca dosya iner ve paylaşım sayfası açılır |
| `test7DisBaglantiSafariyiAcar` | Postadaki dış bağlantıya dokununca Safari öne gelir. Kumru'nun kendi kökeninde kaldığını KANITLAMAZ (aşağıda "Doğrulanmayanlar") |
| `KumruGercekKipUITests` (Release) | Demo yok: boş veri klasörüyle ilk açılışta hesap sihirbazı ve sağlayıcı listesi; demo postası yok; `Application Support/Kumru` içinde veritabanı dosyası |
| `test8ArkaPlandanDonus` | Arka planda motor durdurulur (sınama bayrağı); öne gelince kabuk motoru yeniden başlatır, arayüz yeniden yüklenir |

Ayrıca görülenler: güvenli alan (içerik saat/çentik altına girmiyor), giriş akışı (anahtar -> `HttpOnly;
SameSite=Strict` çerez) WKWebView'da çalışıyor, düz `http://127.0.0.1` yalnız `NSAllowsLocalNetworking` ile
yükleniyor, `aarch64-apple-ios` (gerçek cihaz) için kitaplık ve uygulama (Release) imzasız **derleniyor**.
ring ve rustls iki iOS hedefinde de derleniyor (hedef başına yaklaşık 2,5 dk).

Arama alanında yakınlaştırma: ilk turda (eski arayüz) arama kutusuna odaklanınca iOS sayfayı büyütüp yana
kaydırıyordu (alan yazısı 16 px'ten küçüktü) ve kabuk yakınlaştırmayı kapatıyordu. Yeni arayüzde (`web/css/app.css`:
`.search-i` 16 px; dokunmatik ekranda `input, select, textarea` en az 16 px) sorun yok; kabuktaki yakınlaştırma
engeli kaldırıldı, iki parmakla büyütme yeniden çalışır. `web/` dosyalarına dokunulmadı.

## Motor yeniden başlayınca veri

- **Demo kipi:** kutu bellektedir. Motor yeniden başlayınca (uygulama yeniden açılınca ya da arka plandan dönüşte
  motor ölmüşse) demo kutusu baştan kurulur: demo içinde yapılan her değişiklik (okundu, arşiv, taslak) sıfırlanır ve
  oturum çerezi geçersiz kalır (kabuk yeni anahtarla girer). Arayüzün yerel depolaması (stil, tema) korunur.
- **Gerçek kip:** veritabanı `Application Support/Kumru/kumru.db` dosyasındadır ve anahtar dosyası kalıcıdır; yeniden
  başlatmada posta durumu ve oturum çerezi korunur. Simülatörde Release derlemesinin açıldığı ve veritabanı dosyasının
  oluştuğu görüldü; yeniden başlatmada korunma `kumru-core`'un kendi sınamalarında var, iOS'ta ayrıca sınanmadı.
- Yeniden başlatma arayüzü baştan yükler: yazılmakta olan, henüz taslak olarak kaydedilmemiş metin kaybolabilir.

## Doğrulanmayanlar

- **Gerçek cihaz**, imzalama, TestFlight, App Store: hiçbiri yapılmadı.
- **Gerçek arka plan davranışı.** Simülatör uygulamayı gerçek cihaz gibi askıya almaz; yalnız kurtarma yolu, motor
  elle durdurularak sınandı.
- **Gerçek posta hesabı.** Gerçek kipte yalnız ilk açılış ve sihirbazın ilk adımı sınandı. Hesap ekleme, IMAP
  eşitleme, gönderme ve TLS bağlantısı iOS'ta hiç çalıştırılmadı (ring derleniyor; çalışırken sınanmadı).
- **Dış bağlantıdan sonra Kumru yerinde mi.** Safari'den dönüp aynı konuşmayı görme adımı 4 CI çalışmasında geçti, 2'sinde
  `app.activate()` simülatörde zaman aşımına uğradı (sınama aracı/simülatör titrekliği; uygulama hatası olduğuna dair
  kanıt yok). Titrek olduğu için sınamadan çıkarıldı; artık her çalışmada doğrulanmıyor.
- **Blob ile indirme** (sunucudaki büyük ekler: arayüz belleğe alıp `blob:` bağlantısıyla kaydettirir) ve `.eml`
  indirme: kod yolu var, sınanmadı.
- **SSE (canlı güncelleme)** WKWebView'da ayrıca sınanmadı; arayüzde bağlantı hatası görülmedi.
- **Panonun içeriği.** Sınama düğmenin "Kopyalandı" demesine bakar; panodaki metni okumaz.
- **iPad, yatay kullanım, koyu tema, VoiceOver, Dinamik Yazı.** Bakılmadı.
- **Simge.** 512 px logodan büyütülüyor; mağaza için 1024 px özgün dışa aktarım daha doğru olur.

## Bildirimler (yalnız araştırma; uygulanmadı)

- WKWebView'da web Bildirim API'si (`window.Notification`) yok; arayüz bunu "desteklenmiyor" sayıp bildirim
  önerisini göstermiyor (simülatörde gelen kutusunda öneri kartı çıkmadı).
- Köprü tasarımı (yazılmadı): kabuk `WKUserScript` ile `Notification` benzeri küçük bir nesne tanımlar; izin isteği
  ve gösterim `WKScriptMessageHandler` üzerinden `UNUserNotificationCenter`'a (yerel bildirim) gider. Bildirime
  dokunulunca kabuk ilgili konuşmanın adresini yükler. Bu, `web/` tarafında değişiklik gerektirmeyebilir, ama
  arayüz servis çalışanı (`showNotification`) yolunu da dener; ayrıntı yazarken sınanmalı.
- Sınırı: bu köprü yalnız uygulama **açıkken** işe yarar; askıdayken JavaScript de motor da çalışmaz. Kapalıyken
  bildirim için ya `BGAppRefreshTask` (sistem ne zaman çalıştıracağına kendi karar verir, garanti yok) ya da sunucudan
  APNs gerekir; ikincisi bir sunucu ister ve Kumru'nun "kendi makinende" ilkesiyle ayrıca tartışılmalıdır.

## iOS arka plan kısıtları

- Uygulama arka plana geçince kısa süre sonra askıya alınır: hiçbir kod çalışmaz. IMAP IDLE açık tutulamaz; saniyelik
  zamanlayıcı (erteleme, gönderim kuyruğu, hatırlatma) durur.
- Apple'ın TN2277 notuna (Networking and Multitasking; 2011 tarihli arşiv belgesi) göre askıdaki uygulamanın dinleme
  soketi çekirdekte açık kalır ama uygulama yanıt veremez; sistem soketin kaynaklarını geri alırsa uygulama devam
  ettiğinde artık dinlemiyor olur. Not, arka plana geçerken soketi kapatıp öne gelince yeniden açmayı önerir. Kabuk
  bunun yerine öne gelince yoklayıp gerekirse yeniden başlatıyor (her uygulama değişiminde arayüzü baştan yüklememek
  için). Hangisinin gerçek cihazda doğru olduğu sınanmadı.
- Motor için not (`core/kumru-core/src/server.rs`, kabul döngüsü): `accept` hata verince döngü beklemeden yeniden
  dener. Soket geri alınmışsa bu, kabuk motoru yeniden başlatana kadar (öne gelişten sonra en çok birkaç saniye) bir
  iş parçacığını boşa döndürür. `core/` bu görevin sınırı dışında; değiştirilmedi.

## TestFlight (hazırlık; HİÇ ÇALIŞTIRILMADI)

`.github/workflows/ios.yml` içinde üç iş var: `simulator`, `testflight-kapisi`, `testflight`. `testflight` yalnız
şu üçü birlikte doğruysa çalışır: iş akışı elle başlatıldı, `testflight` seçeneği işaretlendi, dört gizli değer var.
Aksi hâlde kapı işi hangi adların eksik olduğunu (değerleri değil) yazar ve yükleme işi atlanır. `ios-kabuk`'a her
itmede bu atlanma görülüyor. Yükleme işi simülatör sınamaları geçmeden başlamaz.

Yükleme işi: cihaz kitaplığını derler, `xcodebuild archive` (Release, otomatik imzalama, `-allowProvisioningUpdates`
+ App Store Connect API anahtarı), sonra `xcodebuild -exportArchive` (`method: app-store-connect`, `destination:
upload`). `.p8` anahtarı yalnız o adım boyunca, 0600 izinli geçici dosyada durur ve adım bitince silinir; günlükler
artifact olarak yüklenmez. Derleme numarası iş akışı çalışma numarasıdır.

**Anahtar rolü.** Apple'ın iki sayfası 2026-12-08'de bu oturumda yeniden okundu:

- "Program Roles" (developer.apple.com/help/account/access/roles), tablo satırları: "Create and revoke distribution
  certificates", "Create and delete distribution provisioning profiles", "Upload builds", "Generate API keys": Account
  Holder ve Admin için "Full access." App Manager ilk üçü için "Requires access to Certificates, Identifiers &
  Profiles"; API anahtarı üretemez. Developer dağıtım sertifikası/profili oluşturamaz.
- "Creating API Keys for App Store Connect API" (developer.apple.com/documentation/appstoreconnectapi): "To generate
  team keys, you must have an Admin account"; anahtarın rolü "Access" altında seçilir; özel anahtar (`.p8`) "available
  for download a single time"; bireysel (Individual) anahtarlar "aren't able to use Provisioning endpoints" (otomatik
  imzalama için **takım** anahtarı gerekir).

Sonuç: **Admin** rollü **takım** anahtarı. App Manager'ın ek erişimi bir API anahtarına nasıl verildiği belgede
yazmıyor; doğrulanmadı, bu yüzden önerilmiyor.

### Gereken dört gizli değer

| GitHub gizli değeri | Ne | Nereden |
|---|---|---|
| `ASC_KEY_ID` | API anahtarının kimliği (10 karakter) | App Store Connect > Users and Access > Integrations > App Store Connect API > Team Keys tablosu, "Key ID" sütunu |
| `ASC_ISSUER_ID` | Yayıncı kimliği (tireli uzun kimlik) | Aynı sayfanın üstünde, "Issuer ID" |
| `ASC_KEY_P8` | `.p8` dosyasının **tüm metni** (`-----BEGIN PRIVATE KEY-----` ile başlayan satırlar dahil) | Aynı sayfada "Download API Key" (yalnız bir kez) |
| `APPLE_TEAM_ID` | Takım kimliği (10 karakter) | developer.apple.com/account > Membership details > "Team ID" |

Dördüncüsü gerekli: `xcodebuild` otomatik imzalamada hangi takımın sertifikasını ve profilini kullanacağını
`DEVELOPMENT_TEAM` ayarından öğrenir; API anahtarı bunu kendiliğinden vermez. Takım kimliği gizli bilgi değildir ama
tek yerde dursun diye gizli değer olarak verilir.

### Kullanıcının yapacakları (sırayla; hepsi tarayıcıdan, Mac gerekmez)

1. **Uygulama kaydı.** developer.apple.com/account > Certificates, Identifiers & Profiles > Identifiers > (+) > App
   IDs > App > Explicit Bundle ID: `dev.ardaemiro.kumru`, açıklama "Kumru". Ek yetenek seçme.
2. App Store Connect (appstoreconnect.apple.com) > Apps > (+) > New App: platform iOS, ad "Kumru" (alınmışsa
   "Kumru Mail" gibi), birincil dil Türkçe, Bundle ID listeden `dev.ardaemiro.kumru`, SKU `kumru`, erişim "Full
   Access". Bu kayıt API ile oluşturulamaz.
3. **API anahtarı.** App Store Connect > Users and Access > Integrations > App Store Connect API > Team Keys >
   Generate API Key (ilk seferde "Request Access" çıkarsa önce onu kabul et). Ad: `kumru-github`, Access: **Admin**,
   Generate. Sayfadaki **Issuer ID** ve anahtarın **Key ID**'sini not et, "Download API Key" ile `.p8` dosyasını
   indir. İkinci kez indirilemez; kaybolursa anahtarı iptal edip yenisini üret.
4. **Takım kimliği.** developer.apple.com/account > Membership details > Team ID.
5. **Gizli değerler.** GitHub'da depo > Settings > Secrets and variables > Actions > New repository secret; yukarıdaki
   dört adı birebir yaz. `ASC_KEY_P8` için `.p8` dosyasını metin olarak açıp hepsini yapıştır. Telefonda `.p8`
   dosyası metin olarak açılmayabilir; bu adımı bilgisayarda yapmak en kolayı. `.p8` dosyasını kimseye gönderme,
   depoya koyma; GitHub'a girdikten sonra silebilirsin.
6. `ios.yml` varsayılan dalda (`main`) olmalı: GitHub elle çalıştırmayı (`workflow_dispatch`) yalnız o zaman sunar.
7. Actions > iOS > Run workflow: dal `ios-kabuk` (ya da `main`), **testflight** işaretli. Gerçek posta bağlantısı
   gelene kadar **demo** da işaretlenmeli; yoksa derleme boş kutu ve hesap sihirbazıyla açılır.
8. İlk yüklemeden sonra App Store Connect > Apps > Kumru > TestFlight: şifreleme sorusunu yanıtla (Kumru posta ve yapay zekâ
   sunucularına standart TLS ile bağlanır; beyan hesap sahibinindir), kendini iç sınayıcı ekle, iPhone'a TestFlight uygulamasını
   kur. Dış sınayıcılar için Beta App Review gerekir.

Gizli değer yoksa ya da `testflight` işaretlenmediyse kapı işi yalnız eksik **adları** yazar ve yükleme işi atlanır
(`ios-kabuk`'a her itmede görülüyor).

Bu işte bilinen belirsizlikler (hiçbiri denenmedi): takımda kayıtlı cihaz yoksa otomatik imzalı arşivin geliştirme
profili üretip üretemeyeceği; `-exportArchive` yüklemesinin API anahtarıyla bu Xcode sürümünde sorunsuz çalıştığı;
depo herkese açık olduğundan gizli değerlerin yalnız korumalı dal/ortamdan kullanılacak biçimde sınırlanması
(GitHub "environment" koruması eklenmedi). Apple Developer Program üyeliği yasal yetişkinlik ister; hangi hesabın
kullanılacağı hesap sahibinin kararıdır.

## App Store incelemesi: bilinen riskler

- **Kural 4.2 (asgari işlev):** "Your app should include features, content, and UI that elevate it beyond a repackaged
  website." Kumru'da uzak bir site sarmalanmıyor: arayüz dosyaları pakette, motor cihazda çalışıyor, uygulama ağsız da
  açılıyor. Yine de inceleyici tek bir web görünümü görür; yerel bildirim, paylaşım sayfası, dosya indirme gibi yerel
  bütünleşmeler bu riski azaltır. Sonuç inceleme yapılmadan bilinemez.
- **Kural 2.5.6:** web içeriği WebKit ile gösteriliyor (WKWebView); uyumlu.
- Çalıştırılan kodun tamamı pakette; uzaktan kod indirilmiyor.
- E-posta HTML'i `sandbox` iframe'de ve uzak görseller varsayılan kapalı (ürün kuralı); gerçek postayla WKWebView'da
  ayrıca sınanmalı.
- Yapay zekâ özellikleri kullanıcının seçtiği sağlayıcıya e-posta içeriği gönderir; gizlilik beyanında açık yazılmalı.
- Paket kimliği masaüstünde (`desktop/main.js`, Windows uygulama kimliği) hâlâ `dev.kumru.app`; iOS'ta
  `dev.ardaemiro.kumru`. Masaüstü bu görevin sınırı dışında.
