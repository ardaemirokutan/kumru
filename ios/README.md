# Kumru iOS kabuğu

iPhone uygulamasının kabuğu ve derleme hattı. Bugün içinde **yer tutucu** bir motor var: amaç, gerçek Rust motoru
(`kumru-core`) bitmeden "Rust kitaplığı uygulamaya gömülür, 127.0.0.1'de sunucu açar, WKWebView ona bağlanır" zincirini
uçtan uca kanıtlamaktı. Posta okumaz, göndermez.

## Mimari

```
Kumru.app
├─ Swift kabuğu (ios/Kumru)         SwiftUI yaşam döngüsü + tam ekran WKWebView
├─ libkumru_ffi.a (ios/kumru-ffi)   Rust statik kitaplığı, C arayüzü: include/kumru.h
└─ web/                             depo kökündeki web/ klasörünün kopyası (derlemede alınır)
```

Açılışta `Shell.swift`:

1. `kumru_start(veri klasörü, web klasörü)` çağırır. Veri klasörü `Application Support/Kumru`, web klasörü paketin
   içindeki `web/`. Motor 127.0.0.1'de bir port açar ve numarasını döner. Portu veri klasöründe saklar, sonraki açılışta
   boşsa yine onu kullanır (aynı port = aynı köken; arayüzün yerel depolaması korunur). `desktop/main.js` ile aynı desen.
2. `kumru_launch_key()` ile tek kullanımlık açılış anahtarı alır ve WKWebView'u
   `http://127.0.0.1:<port>/?y=<n>#key=<anahtar>` adresine açar. Sayfa anahtarı `POST /api/login`'e gönderip oturum
   çerezini alır (`docs/API.md`, kimlik doğrulama). Kullanıcı parola görmez.
3. Gezinme kuralı: yalnız kendi kökeni (`http://127.0.0.1:<port>`) ve `about:blank`/`about:srcdoc` yüklenir. Ana
   çerçevedeki dış `http/https/mailto` bağlantıları sistemde (Safari, Mail) açılır; e-posta iframe'i dışarı gidemez.
4. Öne gelince `GET /api/session` ile motoru yoklar (2 sn); yanıt yoksa motoru yeniden başlatıp arayüzü yeni
   anahtarla yükler. Web içerik süreci ölürse arayüz yeniden yüklenir.

`Info.plist`: paket kimliği `dev.kumru.app`, görünen ad "Kumru", ATS istisnası yalnız `NSAllowsLocalNetworking`
(keyfi yüklemelere izin yok), yalnız iPhone. Simge derlemede `web/icons/kumru-maskable-512.png` dosyasından üretilir.
Telemetri, çökme raporu, üçüncü taraf SDK yok.

Rust tarafında tek dış bağımlılık `getrandom` (anahtar ve oturum belirteci için işletim sistemi rastgele kaynağı).
`unsafe` yalnız C sınırında (`kumru-ffi/src/lib.rs`).

## Hat nasıl çalışır

Bu depo Mac'siz geliştirilir; derleme ve simülatör GitHub Actions'ta: `.github/workflows/ios.yml`. Yalnız `ios-kabuk`
dalına itince ya da elle (`workflow_dispatch`) çalışır. Gizli anahtar ve imzalama yok.

| Adım | Ne yapar |
|---|---|
| Rust hedefleri | `rustup target add aarch64-apple-ios-sim aarch64-apple-ios` |
| Motor sınamaları | `cargo test --locked` (koşucunun kendi mimarisinde; C arayüzü üzerinden) |
| `ios/hazirla.sh` | iki hedef için `libkumru_ffi.a`, `web/` kopyası (`ios/build/web`), 1024 px simge |
| XcodeGen | `ios/project.yml` -> `ios/Kumru.xcodeproj` (depoya girmez) |
| Simülatör | en yeni iOS çalışma zamanındaki ilk iPhone başlatılır |
| Derleme | `xcodebuild build-for-testing -sdk iphonesimulator` |
| XCUITest | uygulamayı açar, gelen kutusu satırını bekler, arka plana alıp geri getirir, arama kutusuna dokunur |
| Bağımsız doğrulama | `simctl launch` + `simctl io screenshot` |
| Cihaz denetimi | `xcodebuild build -sdk iphoneos CODE_SIGNING_ALLOWED=NO` (yalnız derleme) |
| Çıktılar | `kumru-ios` artifact'ı: ekran görüntüleri ve derleme/sınama günlükleri |

**Proje üreteci: XcodeGen.** Koşucu imajında (`macos-26`, resmî `actions/runner-images` listesi, 2026-12-08) XcodeGen
de Tuist de kurulu gelmiyor. XcodeGen tek bir arşivden iner (sürüm ve SHA-256 iş akışında sabit), tanımı tek YAML
dosyası ve elle yazılabiliyor. Tuist ek kurulum aracı ve Swift ile yazılmış proje tanımı ister; SwiftPM tek başına iOS
uygulama paketi üretmez. Bu ölçekte en az parça XcodeGen.

Mac'te elle:

```sh
rustup target add aarch64-apple-ios-sim
ios/hazirla.sh
xcodegen generate --spec ios/project.yml
open ios/Kumru.xcodeproj
```

Yer tutucu motoru Mac'siz denemek: `cd ios/kumru-ffi && cargo test` ve
`cargo run --example serve -- /tmp/kumru-veri ../../web` (yazdırdığı adresi tarayıcıda açın).

## Gerçek motora geçiş

Swift kabuğu motoru yalnız `ios/kumru-ffi/include/kumru.h` üzerinden tanır; bu dosya ve Swift tarafı **değişmez**:

```c
int32_t kumru_start(const char *data_dir, const char *web_dir); // port (> 0); -1 geçersiz, -2 başlatılamadı
char   *kumru_launch_key(void);                                  // yeni tek kullanımlık anahtar; yoksa NULL
void    kumru_string_free(char *s);
void    kumru_stop(void);
```

Adımlar:

1. `ios/kumru-ffi/Cargo.toml`: `kumru-core` bağımlılığını ekleyin (`path = "../../core/..."`), `Cargo.lock`'u yenileyin.
2. `ios/kumru-ffi/src/lib.rs`: `use placeholder as engine;` satırını, şu dört işlemi `kumru-core` üzerinden sağlayan
   küçük bir uyarlayıcıyla değiştirin (`lib.rs`'in geri kalanı aynı kalır):
   - `Engine::start(data_dir: &Path, web_dir: &Path) -> io::Result<Engine>`
   - `Engine::port(&self) -> u16`
   - `Engine::launch_key(&self) -> io::Result<String>`
   - `Engine::stop(self)`
3. `src/placeholder.rs`, `fixtures/`, `examples/serve.rs` silinir; `tests/smoke.rs` gerçek motora göre güncellenir.
4. `ios/KumruUITests/KumruUITests.swift` yer tutucunun "Yer tutucu motor: N. başlatma" satırını bekliyor; gerçek
   motorda yerine demo verisinden bir satır ve yeniden başlatmayı gösteren başka bir işaret konmalı.

Gerçek motorun uyması gereken davranış (yer tutucu bunları uygular, `tests/smoke.rs` sınar):

- Yalnız 127.0.0.1'de dinler. `kumru_start` çağıranı uzun süre bekletmez (Swift bunu ana iş parçacığında çağırır):
  çalışma zamanı kendi iş parçacığında kurulur.
- Son portu veri klasöründe saklar, boşsa onu yeniden kullanır.
- `kumru_launch_key` her çağrıda yeni anahtar üretir (kabuk arayüzü her yeniden yüklediğinde yenisini ister).
- `kumru_stop` dönmeden port bırakılmış olur; ardından `kumru_start` aynı portu alabilir.
- Dinleme soketi hata verirse (aşağıda "Arka plan") motor sessizce dönüp durmaz: istekler yanıtsız kalır ki kabuğun
  yoklaması bunu görüp motoru yeniden başlatsın.

## Doğrulananlar

Son yeşil çalışma ve gerçek sürümler `ios/DURUM.md` içinde. Simülatörde (iPhone 17 Pro, iOS 26.5) görülenler:

- Rust statik kitaplığı `aarch64-apple-ios-sim` için derlendi, Swift uygulamasına ek bağlayıcı bayrağı gerekmeden bağlandı.
- Uygulama açıldı, gömülü motor `web/` arayüzünü sundu, Kumru gelen kutusu ekrana geldi.
- Giriş akışı WKWebView'da çalıştı: `#key=` -> `POST /api/login` -> `HttpOnly; SameSite=Strict` çerez -> çerez isteyen
  uçlar. Düz `http://127.0.0.1` yüklemesi yalnız `NSAllowsLocalNetworking` ile geçti.
- Arka plandan dönüşte ölü motorun yeniden başlatılması: sınama bayrağı (`-kumruTestStopInBackground`) arka planda
  motoru durdurur; öne gelince ekranda "2. başlatma" görülür.
- Güvenli alan: içerik saat/çentik altına girmiyor, alt çubukla çakışmıyor (ekran görüntüleri).
- Klavye: arama kutusuna dokununca yazılım klavyesi açıldı, sayfa yana kaymadı (kabuk yakınlaştırmayı kapatır).
- `aarch64-apple-ios` (gerçek cihaz) için kitaplık ve uygulama **derlendi** (imzasız).

## Doğrulanmayanlar

- **Gerçek cihaz.** Hiçbir iPhone'da çalıştırılmadı.
- **İmzalama, TestFlight, App Store.** Hiçbiri yapılmadı.
- **Gerçek arka plan davranışı.** Simülatör uygulamayı gerçek cihaz gibi askıya almaz ve soketi geri almaz; yalnız
  kabuğun kurtarma yolu, motor elle durdurularak sınandı.
- **Dış bağlantıların Safari'de açılması.** Kod var (`Shell.swift`, gezinme kuralı), ama yer tutucu arayüzde dış
  bağlantıya ulaşan bir sınama adımı yok.
- **Ek indirme.** WKWebView `download` bağlantılarını kendiliğinden kaydetmez; `WKDownloadDelegate` yazılmadı.
- **Bildirimler.** WKWebView'da web Bildirim API'si ve (bu kökende) servis çalışanı yok; arayüz bunları zaten
  "desteklenmiyor" diye ele alıyor. Yerel bildirim için kabuğa ayrı iş gerekir.
- **Gerçek motorun C bağımlılıkları.** TLS (ring / aws-lc) ve gömülü SQLite gibi C derleyen sandıkların iOS
  hedeflerine çapraz derlenmesi denenmedi; yer tutucu salt Rust.
- **iPad, yatay kullanım, koyu tema, erişilebilirlik (VoiceOver, Dinamik Yazı).** Bakılmadı. Yakınlaştırma kapalı
  olduğu için iki parmakla büyütme de çalışmaz.
- **Simge.** 512 px logodan büyütülüyor; mağaza için 1024 px özgün dışa aktarım daha doğru olur.

## iOS arka plan kısıtları

- Uygulama arka plana geçince kısa süre sonra **askıya alınır**: hiçbir kod çalışmaz. IMAP IDLE bağlantısı açık
  tutulamaz; masaüstündeki "sürekli bağlı, anında bildirim" davranışı iOS'ta bu mimariyle yoktur.
- Apple'ın TN2277 notuna (Networking and Multitasking; 2011 tarihli arşiv belgesi) göre askıdaki uygulamanın dinleme
  soketi çekirdekte açık kalır ama uygulama yanıt veremez; sistem soketin kaynaklarını geri alırsa uygulama devam
  ettiğinde artık dinlemiyor olur. Not, arka plana geçerken dinleme soketini kapatıp öne gelince yeniden açmayı önerir.
  Kabuk bunun yerine öne gelince yoklayıp gerekirse yeniden başlatıyor (her uygulama değişiminde arayüzü baştan
  yüklememek için). Hangisinin gerçek cihazda doğru olduğu **sınanmadı**.
- Arka planda posta denetimi için yol `BGAppRefreshTask` (BackgroundTasks): sistem ne zaman ve ne sıklıkta
  çalıştıracağına kendi karar verir, süre kısadır, garanti yoktur. Anında bildirim ancak sunucudan gönderilen APNs
  bildirimiyle olur; bu bir sunucu gerektirir ve Kumru'nun "kendi makinende" ilkesiyle ayrıca tartışılmalıdır.
  İkisi de yapılmadı.

## TestFlight için gerekenler (henüz yapılmadı; kullanıcının kararı)

1. Hangi Apple Developer hesabı (yıllık ücretli üyelik) ve hangi ekip kimliği kullanılacak.
2. `dev.kumru.app` paket kimliğinin o hesapta kaydı ve App Store Connect'te uygulama kaydı (ad, birincil dil).
3. İmzalama: dağıtım sertifikası + sağlama profili ya da Xcode'un otomatik imzalaması. CI'dan yüklemek için App Store
   Connect API anahtarı (yayıncı kimliği, anahtar kimliği, `.p8`) GitHub gizli anahtarı olarak; iş akışına arşivleme
   (`xcodebuild archive` + `-exportArchive`) ve yükleme adımı eklenir. Depo herkese açık olduğu için bu iş akışı
   yalnız korumalı dal/ortamdan çalışmalı.
4. Dışa aktarım uyumluluğu beyanı (uygulama TLS kullanacak; `ITSAppUsesNonExemptEncryption` değeri bir beyandır),
   gizlilik beyanları (App Privacy), gizlilik politikası adresi.
5. Dış sınayıcılar için Beta App Review; inceleyicinin deneyebileceği bir demo kipi ya da sınama hesabı.

## App Store incelemesi: bilinen riskler

- **Kural 4.2 (asgari işlev):** "Your app should include features, content, and UI that elevate it beyond a repackaged
  website." Kumru'da uzak bir site sarmalanmıyor: arayüz dosyaları paketin içinde, motor cihazda çalışıyor, uygulama
  ağsız da açılıyor. Yine de inceleyici tek bir web görünümü görür; yerel bildirim, paylaşım sayfası, dosya
  indirme gibi yerel bütünleşmeler bu riski azaltır. Sonuç inceleme yapılmadan bilinemez.
- **Kural 2.5.6:** web içeriği WebKit ile gösteriliyor (WKWebView); uyumlu.
- Çalıştırılan kodun tamamı pakette; uzaktan kod indirilmiyor.
- E-posta HTML'i `sandbox` iframe'de ve uzak görseller varsayılan kapalı (ürün kuralı); bu davranış WKWebView'da
  gerçek postayla ayrıca sınanmalı.
- Yapay zekâ özellikleri kullanıcının seçtiği sağlayıcıya e-posta içeriği gönderir; gizlilik beyanında açık yazılmalı.
