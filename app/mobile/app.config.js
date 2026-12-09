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

const { withEntitlementsPlist } = require('expo/config-plugins');

module.exports = ({ config }) => ({
  ...config,
  name: APP.name,
  slug: APP.slug,
  scheme: APP.scheme,
  owner: APP.owner,
  version: '0.0.1',
  // EAS Update (OTA): runtimeVersion = yerel parmak izi. Yerel modül/bağımlılık değişince runtime kendiliğinden değişir;
  // eski kurulu derlemeye uyumsuz JS gitmez (2026-12-09: appVersion ile yeni yerel modüllü OTA 0.0.1 derlemesine gitti,
  // uygulama açılışta kapandı). Derlemede üretilen Rust çıktıları .fingerprintignore ile parmak izi dışında.
  runtimeVersion: { policy: 'fingerprint' },
  updates: { url: `https://u.expo.dev/${APP.easProjectId}` },
  // Yalnız telefon: yerelde react-native-web kurulu olduğu için 'web' eklenip parmak izini EAS'takinden ayırıyordu.
  platforms: ['ios', 'android'],
  orientation: 'default',
  userInterfaceStyle: 'automatic',
  icon: '../../web/icons/kumru-maskable-512.png',
  ios: {
    bundleIdentifier: APP.bundleId,
    supportsTablet: false,
    infoPlist: {
      CFBundleDevelopmentRegion: 'tr',
      // Gömülü motor 127.0.0.1'de düz http dinler; keyfi yüklemeye izin yok.
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
    },
  },
  android: { package: APP.bundleId },
  // expo-notifications yalnız simge rozeti için (yerel). Paket push yetkisini (aps-environment) kendiliğinden ekliyor; dağıtım
  // profilinde Push yok (EAS derlemesi 110bd11e bu yüzden düştü): rozet için gerekmez, yetki çıkarılır.
  plugins: [
    (c) => withEntitlementsPlist(c, (m) => { delete m.modResults['aps-environment']; return m; }),
    'expo-status-bar',
    ['expo-local-authentication', { faceIDPermission: 'Uygulama kilidini açmak için Face ID kullanılır.' }],
    ['expo-build-properties', {
      // Motorun Rust kitaplığı yalnız bu iki mimari için derlenir (scripts/motor.sh): gerçek telefon + öykünücü.
      // shortcut: usesCleartextTraffic tüm adreslere düz http açar; motor yalnız 127.0.0.1'dir, uygulama başka
      // yere istek atmaya başlarsa yalnız 127.0.0.1'e izin veren network_security_config'e geçilmeli.
      android: { buildArchs: ['arm64-v8a', 'x86_64'], usesCleartextTraffic: true },
    }],
  ],
  // Geliştirme derlemesi demo posta kutusuyla açılır (eas.json: APP_DEMO=1).
  extra: { demo: process.env.APP_DEMO === '1', eas: { projectId: APP.easProjectId } },
});
