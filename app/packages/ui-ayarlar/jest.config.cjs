module.exports = {
  testEnvironment: 'jsdom',
  testMatch: ['<rootDir>/test/**/*.test.tsx'],
  moduleNameMapper: { '^react-native$': 'react-native-web' },
  transform: { '\\.[jt]sx?$': 'babel-jest' },
};
