# Kumru masaüstü (React Native for Windows)

Web görünümü yok: pencere React Native (Fabric, WinAppSDK) ile çizilir, motor Rust `kumru.exe` alt sürecidir ve yalnız
`docs/API.md` HTTP sözleşmesiyle konuşulur. macOS (react-native-macos) ertelendi (2026-12-09: Mac yok).

## Sürüm seçimi
- `react-native-windows` 0.83.3 + `react-native` 0.83.4 (RNW 0.83'ün sabitlediği RN).
- Gerekçe: react-native-windows'un en yenisi 0.85, react-native-macos'un en yenisi 0.83.1 (npm, 2026-12-09). İkisinin desteklediği
  en yeni ortak sürüm 0.83; macOS eklenince aynı JS girişi ve aynı RN ile bu klasöre `macos/` eklenebilsin diye 0.83 seçildi.

## Motor
`windows/Kumru/KumruEngine.h` (yerel modül `KumruEngine.start(): Promise<{baseUrl, token}>`):
- Komut: `kumru.exe --no-open --port 0 --print-ready --exit-on-stdin-close --data %LOCALAPPDATA%\Kumru` (`core/README.md`,
  "Kabuktan başlatma sözleşmesi"). `KUMRU_DEMO=1` ise `--data` yerine `--demo`. `KUMRU_ENGINE` ikilinin yolunu değiştirir;
  verilmezse uygulama exe'sinin yanındaki `kumru.exe` aranır.
- Hazır satırı `{"origin","port","key"}` okunur; `token` tek kullanımlık açılış anahtarıdır, arayüz `POST /api/login {key}`
  (`origin` başlığıyla) ile çereze çevirir.
- Kapanış: motorun stdin'inin yazma ucu yalnız uygulamada açık; uygulama kapanınca (çökse de) Windows kapatır, motor düzgün kapanır.
- `--web` verilmez (yerel arayüz web dosyalarını kullanmaz; motor statik istekte 404 döner).

## Arayüz
`App.tsx` şimdilik yer tutucudur (giriş + `/api/session` yanıtı). `@kumru/ui` (`app/packages/ui`) hazır olunca `metro.config.js`
paketi zaten çözer; `App.tsx`'te yer tutucu yerine `<KumruApp engine={engine} platform="windows" />` döndürülür.

## Komutlar (Windows PC)
Gerekenler: Visual Studio 2026 (>= 18.6.1; C++ masaüstü, UWP, .NET masaüstü iş yükleri, Windows 11 SDK 22621), .NET SDK 10,
Node >= 22.14, Geliştirici modu. Ayrıntı: `node_modules/react-native-windows/Scripts/rnw-dependencies.ps1`.
```
npm ci
copy <kumru.exe> windows\kumru.exe   # motor ikilisi: core/README.md (x86_64-pc-windows-gnu); paket projesi pakete koyar
npx @react-native-community/cli run-windows --release --arch x64 --no-launch --no-deploy   # derleme + MSIX
npx @react-native-community/cli run-windows --release --arch x64 --no-build                # kurulum: Geliştirici modu ister
npm test && npm run typecheck        # Linux'ta da çalışır
```
Durum (2026-12-09): Release x64 derlemesi ve MSIX (içinde `KumruDesktop/kumru.exe`) PC'de üretildi; kurulum ve açılış
denenmedi (Geliştirici modu kapalı). Proje `init-windows --template cpp-app` ile üretildi, adı `KumruDesktop` (ad ileride değişecek).
