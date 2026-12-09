// Bileşenler react-native-web + jsdom ile sınanır (yerel derleme gerekmez). Babel ayarı yalnız Jest içindir.
module.exports = {
  testEnvironment: 'jsdom',
  haste: { defaultPlatform: 'web', platforms: ['web'] },   // react-native-svg'nin .web dosyaları seçilsin
  roots: ['<rootDir>/test'],
  transform: {
    '\\.[jt]sx?$': ['babel-jest', { presets: [['@babel/preset-env', { targets: { node: 'current' } }], ['@babel/preset-react', { runtime: 'automatic' }], '@babel/preset-typescript'] }],
  },
  transformIgnorePatterns: ['/node_modules/(?!react-native-svg/)'],
  moduleNameMapper: {
    '^react-native$': 'react-native-web',
    '^react-native-svg$': '<rootDir>/../../node_modules/react-native-svg/lib/module/ReactNativeSVG.web.js',
    '^react-native-webview$': '<rootDir>/test/mocks/webview.tsx',
    '^@react-native-clipboard/clipboard$': '<rootDir>/test/mocks/clipboard.ts',
  },
};
