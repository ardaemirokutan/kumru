const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');

const fs = require('fs');
const path = require('node:path');

const rnwPath = fs.realpathSync(
  path.resolve(require.resolve('react-native-windows/package.json'), '..'),
);

/**
 * Metro configuration
 * https://facebook.github.io/metro/docs/configuration
 *
 * @type {import('metro-config').MetroConfig}
 */

// @kumru/ui (app/packages/ui) npm bağımlılığı olmadan çözülür; react/react-native bu uygulamanın node_modules'undan gelir.
const uiPath = path.resolve(__dirname, '..', 'packages', 'ui');

const ayarPath = path.resolve(__dirname, '..', 'packages', 'ui-ayarlar');   // @kumru/ui buna dayanır

const config = {
  watchFolders: fs.existsSync(uiPath) ? [uiPath, ayarPath] : [],
  resolver: {
    extraNodeModules: {'@kumru/ui': uiPath, '@kumru/ui-ayarlar': ayarPath},
    nodeModulesPaths: [path.resolve(__dirname, 'node_modules')],
    blockList: [
      // This stops "npx @react-native-community/cli run-windows" from causing the metro server to crash if its already running
      new RegExp(
        `${path.resolve(__dirname, 'windows').replace(/[/\\]/g, '/')}.*`,
      ),
      // This prevents "npx @react-native-community/cli run-windows" from hitting: EBUSY: resource busy or locked, open msbuild.ProjectImports.zip or other files produced by msbuild
      new RegExp(`${rnwPath}/build/.*`),
      new RegExp(`${rnwPath}/target/.*`),
      /.*\.ProjectImports\.zip/,
    ],
  },
  transformer: {
    getTransformOptions: async () => ({
      transform: {
        experimentalImportSupport: false,
        inlineRequires: true,
      },
    }),
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
