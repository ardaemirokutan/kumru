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
- EAS'ta `eas-build-post-install` kancası `motor.sh`'i çalıştırır: Rust yoksa rustup kurar; iOS'ta `MOTOR_IOS`
  (eas.json: `ios` cihaz, `ios-sim` simülatör), Android'de NDK `ANDROID_NDK_HOME` ya da `ANDROID_HOME/ndk`.
- Veri: iOS `Application Support/motor/veri`, Android `filesDir/motor/veri`. Motor açılışta `web/index.html` istediği için
  yanına boş bir sayfa yazılır (yerel arayüz web dosyası kullanmaz).

## `@kumru/ui` bağlama noktası
`metro.config.js`: `app/packages/ui/package.json` varsa `@kumru/ui` oraya, yoksa `ui-yok/` (`KumruApp = null`) çözülür;
`App.tsx` o zaman motorun sağlık + hesap listesini gösteren yer tutucu ekranı açar. `react` ve `react-native` her zaman
bu uygulamanın kopyasından gelir. Paketin YEREL (native) bağımlılıkları (ör. gezinme, güvenli alan) autolinking için
`app/mobile/package.json`'a da eklenmelidir (`npx expo install <paket>`), aksi halde derlemeye girmez.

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
Android Rust çapraz derlemesi (NDK r27b) ve JNI köprüsü + motor Linux'ta uçtan uca
(başlat, anahtarla giriş, oturum, hesaplar, yeniden başlat, durdur) sınandı. Gerçek iPhone/Android cihazda çalıştırılmadı.
