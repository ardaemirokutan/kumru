# app/mobile: iOS + Android uygulaması (Expo, React Native)

Yerel arayüz (WebView yok). Arayüz `@kumru/ui` paketinden (`app/packages/ui`, `KumruApp`) gelir; motor Rust `core/`
uygulamanın içine gömülüdür ve 127.0.0.1'de docs/API.md HTTP API'sini sunar. Ortak plan: `kumru-tasarim/yerel-plan.md`.

## Ad ve kimlikler
Görünen ad, slug, scheme, bundle id, EAS projesi yalnız `app.config.js` içindeki `APP` bloğunda. Bundle id Apple'a
kaydedilince değişmez: ad kesinleşmeden App Store Connect / Developer hesabında kayıt açılmaz.

## Gömülü motor: `modules/kumru-engine`
- JS: `start({ demo? }): Promise<{ baseUrl, token }>`, `stop()`. `token` tek kullanımlık açılış anahtarıdır (5 dk):
  `POST {baseUrl}/api/login {"key": token}` + `Origin: baseUrl` başlığı oturum çerezini verir. `start()` motor çalışıyorsa
  aynı portu döner, her çağrıda yeni anahtar üretir. iOS askıdayken soketi geri alabilir: `App.tsx` öne gelişte
  `/api/session` yoklar, yanıt yoksa `start()` yeniden çağrılır.
- Rust tarafı eski Swift kabuğunun sarmalayıcısı `ios/kumru-ffi` (C arayüzü `include/kumru.h`, değiştirilmedi).
  `scripts/motor.sh` onu statik kitaplık olarak derler (çıktı depoya girmez):
  - iOS: `libkumru_ffi.a` + `kumru.h` + `rust-libs.txt` -> `modules/kumru-engine/ios/` (podspec bunları bağlar).
  - Android: arm64-v8a + x86_64 için `android/rust/<abi>/` -> CMake JNI köprüsü (`kumru_jni.c`) ile `libkumru_engine.so`.
  - Bağlama kitaplıkları rustc'nin `native-static-libs` notundan okunur (tahmin edilmez).
- EAS'ta kanca `motor.sh`'i çalıştırır (iOS `eas-build-pre-install`: pod install post-install'dan önce koşar;
  Android `eas-build-post-install`): Rust yoksa rustup kurar; iOS'ta `MOTOR_IOS`
  (eas.json: `ios` cihaz, `ios-sim` simülatör), Android'de NDK `ANDROID_NDK_HOME` ya da `ANDROID_HOME/ndk`.
- Veri: iOS `Application Support/motor/veri`, Android `filesDir/motor/veri`. Motor açılışta `web/index.html` istediği için
  yanına boş bir sayfa yazılır (yerel arayüz web dosyası kullanmaz).

## `@kumru/ui` bağlama noktası
`metro.config.js`: `app/packages/ui/package.json` varsa `@kumru/ui` oraya, yoksa `ui-yok/` (`KumruApp = null`) çözülür;
`App.tsx` o zaman motorun sağlık + hesap listesini gösteren yer tutucu ekranı açar. `react` ve `react-native` her zaman
bu uygulamanın kopyasından gelir; paketin içinden yapılan bütün dış paket istekleri de (EAS yalnız app/mobile'ı kurar).
Paketin YEREL (native) peer bağımlılıkları autolinking için `app/mobile/package.json`'da olmalı (`npx expo install
<paket>`): bugün react-native-webview, react-native-svg, @react-native-clipboard/clipboard. Tür sözleşmesi `ui.d.ts`;
tsconfig `paths` kullanılmaz (Expo'nun Metro'su onu da okuyup bağlama noktasını eziyordu).

## Komutlar
```
npm install
npx tsc --noEmit                      # tür denetimi
npm run motor -- android              # Rust motoru (Linux'ta: NDK gerekir; Docker rust imajında denendi)
npx expo start --dev-client           # geliştirme sürümü kurulu telefonda JS'i Metro'dan yükler
eas build -p ios --profile development-simulator   # simülatör (imzasız)
eas build -p android --profile development          # APK (dahili dağıtım)
```
Geliştirme döngüsü: geliştirme derlemesi bir kez kurulur; JS/arayüz (`@kumru/ui` dahil) değişiklikleri Metro ile
yeniden derlemesiz gelir. Yalnız yerel kod (motor, yerel modül, yerel bağımlılık) değişince yeni EAS derlemesi gerekir.

## Doğrulananlar / doğrulanmayanlar
- EAS Android development APK (55ba9fd7 Rust kaynağı eksikti; 67d9b45b GEÇTİ): APK'da arm64-v8a ve x86_64
  `libkumru_engine.so` var, JNI sembolleri tanımlı. Telefonda/öykünücüde açılmadı.
- EAS iOS simülatör: fc072e55 (Rust kaynağı eksikti) ve 4d94d7e5 (Swift `kumru.h`'yi görmedi) DÜŞTÜ. Düzeltme
  (module.modulemap + `@_implementationOnly import KumruFFI`) Swift derleyicisinde (Linux, Docker) tür denetiminden geçti;
  EAS'ta yeniden derlenmedi. Sonra f1a60149 (x86_64 dilimi yok -> lipo) ve 40878d20 (pod install kancadan önce koştu ->
  pre-install) düştü; c1f7bebc GEÇTİ (Kumru.debug.dylib'de kumru_start tanımlı).
- `@kumru/ui` ile Metro paketi iOS + Android için oluşuyor (`npx expo export`), tek React kopyası.
Android Rust çapraz derlemesi (NDK r27b) ve JNI köprüsü + motor Linux'ta uçtan uca
(başlat, anahtarla giriş, oturum, hesaplar, yeniden başlat, durdur) sınandı. Gerçek iPhone/Android cihazda çalıştırılmadı.

## Hızlı güncelleme (EAS Update, OTA)
`expo-updates` kurulu; derlemeler kanal taşır (eas.json: development / preview / production), `runtimeVersion` =
yerel parmak izi (`policy: 'fingerprint'`, app.config.js). JS/arayüz değişikliği (`@kumru/ui` dahil) yeniden derlemesiz
telefona gider:
```
cd app/mobile && eas update --channel preview --message "<ne değişti>"
```
Uygulama bir sonraki açılışta indirir, ondan sonraki açılışta uygular. Yerel modül ya da yerel bağımlılık (expo-blur,
reanimated gibi) değişince parmak izi, dolayısıyla runtime değişir: OTA yalnız aynı parmak izli derlemelere gider, yeni
derleme alınır. Kural (2026-12-09 olayı: yeni yerel modüllü JS eski derlemeye OTA ile gitti, uygulama açılışta kapandı):
yeni yerel modül eklenen bir turda o kanala, yeni derleme kurulup doğrulanana kadar OTA gönderilmez.
`npx expo-updates fingerprint:generate` ile yerel parmak izi görülebilir; Rust motor çıktıları (`.fingerprintignore`)
sayılmaz, bu yüzden yalnız `core/` değişince runtime değişmez: motor değişikliği için yine yeni derleme gerekir.

**Mağaza sürümünden önce açılmalı:** EAS Update uçtan uca kod imzalaması yalnız EAS Production/Enterprise (ücretli)
planlarında var ("Expo Update Code Signing is only available to accounts subscribed to the Production or Enterprise
plans", docs.expo.dev/eas-update/code-signing, 2026-12-09). Şu an güncellemeler imzasız: güven, Expo hesabının
güvenliğine dayanır (2FA açık olmalı). Mağazaya çıkmadan önce plan + `codesigning:generate` kararı verilmeli.

## Hareket
`@kumru/ui` hareketi `src/motion.tsx` (düz: masaüstü, dev-web, Jest) / `src/motion.mobile.tsx` (iOS + Android:
Reanimated + Gesture Handler + expo-haptics) üzerinden alır; Metro `.ios` / `.android` uzantısıyla seçer. Bu dört
yerel bağımlılık bu yüzden burada kurulu.

## Google ile giriş, ev sunucusu bildirimi, OpenRouter (telefon yetenekleri: `telefon.ts`)
`telefon.ts` `@kumru/ui-ayarlar`'ın `PhoneKit`'ini uygular (`cihaz.ts` -> `DeviceKit.phone`). Yerel modülü olmayan eski
derlemede ilgili düğmeler görünmez. Yeni yerel modüller: expo-auth-session, expo-web-browser, expo-crypto, expo-camera
(yeni derleme ister; OTA ile eski derlemeye gönderilmez).
- **Google (yalnız iOS):** iOS OAuth istemcisiyle PKCE, kod `POST /api/oauth/google/exchange`'e (docs/API.md OAuth §3b).
  İstemci kimliği depoda yok: `GOOGLE_IOS_CLIENT_ID` EAS `preview` ortamında (plaintext; eas.json preview
  `"environment": "preview"`). Yerelde: `GOOGLE_IOS_CLIENT_ID=<id> npx expo start --dev-client`. Kimlik yoksa düğme yok.
  app.config.js kimliğin tersini (`com.googleusercontent.apps.<..>`) URL şeması olarak ekler. Google projesi "Testing"
  kipinde: yalnız test kullanıcıları girebilir, yenileme anahtarı 7 günde düşer (hesap "Yeniden giriş yap" der).
- **Ev sunucusu eşleştirme (Ayarlar > Bildirimler):** QR (expo-camera) -> bildirim izni + Expo belirteci ->
  `POST <sunucu>/api/pair`, hassas alanlar HKDF-SHA256 + AES-256-GCM zarfında (AES expo-crypto'da yerel; HMAC/HKDF
  `ui-ayarlar/src/phone.ts`, Node'un hkdfSync'iyle sınanır). Cihaz sırrı expo-secure-store'da. Push için iOS derlemesinde
  `aps-environment` yetkisi var: dağıtım profilinde Push özelliği ve EAS'ta APNs anahtarı gerekir.
- **OpenRouter:** `kumru://openrouter` dönüşlü PKCE, kod `POST /api/ai/openrouter/exchange`'e.
