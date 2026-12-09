// @kumru/ui bağlama noktası: app/packages/ui varsa onu, yoksa ui-yok/ (KumruApp = null) yer tutucusunu çözer.
// react ve react-native her zaman bu uygulamanın kopyasından gelir (iki React kopyası kancaları bozar).
const path = require('path');
const fs = require('fs');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const ui = path.resolve(__dirname, '../packages/ui');
const hasUi = fs.existsSync(path.join(ui, 'package.json'));

if (hasUi) config.watchFolders = [...(config.watchFolders || []), ui];
config.resolver.extraNodeModules = { '@kumru/ui': hasUi ? ui : path.resolve(__dirname, 'ui-yok') };

const tekKopya = ['react', 'react-native'];
const kendi = path.join(__dirname, 'index.ts');
const onceki = config.resolver.resolveRequest;
config.resolver.resolveRequest = (ctx, name, platform) => {
  const c = tekKopya.some((s) => name === s || name.startsWith(`${s}/`)) ? { ...ctx, originModulePath: kendi } : ctx;
  return onceki ? onceki(c, name, platform) : c.resolveRequest(c, name, platform);
};

module.exports = config;
