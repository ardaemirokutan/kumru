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

module.exports = ({ config }) => ({
  ...config,
  name: APP.name,
  slug: APP.slug,
  scheme: APP.scheme,
  owner: APP.owner,
  version: '0.0.1',
  // EAS Update (OTA): JS değişiklikleri yeniden derlemesiz gelir. runtimeVersion = version: yerel kod (motor, yerel modül,
  // yerel bağımlılık) değişince version'ı artırın ve yeni derleme alın; aksi halde OTA eski ikiliye uyumsuz JS gönderebilir.
  // ("fingerprint" seçilmedi: derlemede üretilen Rust kitaplığı yerel parmak izini değiştirip OTA'yı eşleşmez yapardı.)
  runtimeVersion: { policy: 'appVersion' },
  updates: { url: `https://u.expo.dev/${APP.easProjectId}` },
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
  // expo-notifications yalnız simge rozeti için (yerel); eklentisi bilerek yok: push yetkisi (aps-environment) gerekmez.
  plugins: [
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
