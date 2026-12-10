module.exports = {
  testEnvironment: 'jsdom',
  testMatch: ['<rootDir>/test/**/*.test.tsx'],
  moduleNameMapper: { '^react-native$': 'react-native-web', '^react-native-svg$': '<rootDir>/../../node_modules/react-native-svg/lib/module/ReactNativeSVG.web.js', '^@react-native-clipboard/clipboard$': '<rootDir>/../ui/test/mocks/clipboard.ts' },
  haste: { defaultPlatform: 'web', platforms: ['web'] },
  transformIgnorePatterns: ['/node_modules/(?!react-native-svg/)'],
  transform: { '\\.[jt]sx?$': 'babel-jest' },
};
