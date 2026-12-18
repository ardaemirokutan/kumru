// Uygulamanın adı ve kimlikleri YALNIZ burada. Ad değişince yalnız APP bloğu değişir; kodda ad yazılmaz.
// Bundle kimliği Apple'a kaydedildikten sonra değiştirilemez: ad kesinleşmeden App Store / geliştirici hesabında kayıt açmayın.
const APP = {
  name: 'Kumru',
  slug: 'kumru',
  scheme: 'kumru',
  bundleId: 'dev.ardaemiro.kumru',
  owner: 'ardaemiro', // EAS hesabı
  easProjectId: '4bf1411f-e990-464c-84cd-1b232d5dce9e', // expo.dev'deki @ardaemiro/kumru projesi (slug ile eşleşmeli)
};

// Google iOS OAuth istemci kimliği (gizli değil, uygulamaya gömülür) ama depoya yazılmaz: EAS ortam değişkeni
// GOOGLE_IOS_CLIENT_ID (preview), yerelde kabukta verilir (README "Google ile giriş"). Yoksa Google düğmesi görünmez.
const GOOGLE_IOS = process.env.GOOGLE_IOS_CLIENT_ID || '';
const googleScheme = GOOGLE_IOS ? `com.googleusercontent.apps.${GOOGLE_IOS.replace(/\.apps\.googleusercontent\.com$/, '')}` : null;

module.exports = ({ config }) => ({
  ...config,
  name: APP.name,
  slug: APP.slug,
  // kumru://openrouter (OpenRouter dönüşü) + Google'ın tersine çevrilmiş istemci kimliği şeması.
  scheme: googleScheme ? [APP.scheme, googleScheme] : APP.scheme,
  owner: APP.owner,
  version: '0.0.1',
  // EAS Update (OTA): runtimeVersion = yerel parmak izi. Yerel modül/bağımlılık değişince runtime kendiliğinden değişir;
  // eski kurulu derlemeye uyumsuz JS gitmez (2026-12-09: appVersion ile yeni yerel modüllü OTA 0.0.1 derlemesine gitti,
  // uygulama açılışta kapandı). Derlemede üretilen Rust çıktıları .fingerprintignore ile parmak izi dışında.
  runtimeVersion: { policy: 'fingerprint' },
  // Kanal başlığı gömülü: derlemede kanal yoksa EAS Update sunucusu 400 veriyordu (2026-12-15); OTA bu kanaldan gelir.
  updates: { url: `https://u.expo.dev/${APP.easProjectId}`, requestHeaders: { 'expo-channel-name': 'production' } },
  // Yalnız telefon: yerelde react-native-web kurulu olduğu için 'web' eklenip parmak izini EAS'takinden ayırıyordu.
  platforms: ['ios', 'android'],
  orientation: 'default',
  userInterfaceStyle: 'automatic',
  // Simge: Arda 5 seçenekten 2'yi seçti (zarf + tüy, 2026-12-09); kaynak SVG ~/projeler/kumru-tasarim/simge/2.svg.
  icon: './assets/icon.png',
  ios: {
    bundleIdentifier: APP.bundleId,
    // iPad: yatay/dikey döner, geniş ekranda 2-3 sütun (KumruApp kırılımları). Yerel değişiklik: yeni derleme gerekir.
    supportsTablet: true,
    icon: { light: './assets/icon.png', dark: './assets/icon-dark.png' },
    infoPlist: {
      CFBundleDevelopmentRegion: 'tr',
      // Yalnız standart TLS (HTTPS/IMAPS) kullanılıyor: ihracat uyumu muafiyeti; TestFlight'ta "Missing Compliance" beklemesini önler.
      ITSAppUsesNonExemptEncryption: false,
      // Gömülü motor 127.0.0.1'de düz http dinler; keyfi yüklemeye izin yok.
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      // Ev sunucusuyla eşleştirme yerel ağdaki adrese (QR'daki http://192.168...) istek atar.
      NSLocalNetworkUsageDescription: 'Ev sunucunuzla eşleştirmek için yerel ağdaki Kumru sunucusuna bağlanılır.',
    },
  },
  android: { package: APP.bundleId },
  // expo-notifications push yetkisini (aps-environment) ekler: ev sunucusundan bildirim (Expo Push) için gerekli. Dağıtım
  // profilinde Push özelliği olmalı (110bd11e bunsuz düşmüştü): EAS derlemesinde Apple girişiyle yetenek eşitlenir + APNs anahtarı.
  plugins: [
    'expo-status-bar',
    'expo-web-browser',
    ['expo-camera', { cameraPermission: 'Ev sunucusundaki eşleştirme QR kodunu okumak için kamera kullanılır.', microphonePermission: false, recordAudioAndroid: false }],
    ['expo-local-authentication', { faceIDPermission: 'Uygulama kilidini açmak için Face ID kullanılır.' }],
    ['expo-build-properties', {
      // Motorun Rust kitaplığı yalnız bu iki mimari için derlenir (scripts/motor.sh): gerçek telefon + öykünücü.
      // shortcut: usesCleartextTraffic tüm adreslere düz http açar; motor yalnız 127.0.0.1'dir, uygulama başka
      // yere istek atmaya başlarsa yalnız 127.0.0.1'e izin veren network_security_config'e geçilmeli.
      android: { buildArchs: ['arm64-v8a', 'x86_64'], usesCleartextTraffic: true },
    }],
  ],
  // Geliştirme derlemesi demo posta kutusuyla açılır (eas.json: APP_DEMO=1).
  extra: { demo: process.env.APP_DEMO === '1', googleIosClientId: GOOGLE_IOS || undefined, eas: { projectId: APP.easProjectId } },
});
