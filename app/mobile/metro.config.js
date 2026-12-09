// @kumru/ui bağlama noktası: app/packages/ui varsa onu, yoksa ui-yok/ (KumruApp = null) yer tutucusunu çözer.
// Paketin dışa bağımlılıkları (react, react-native ve yerel peer'lar: webview, svg, clipboard) her zaman BU uygulamanın
// node_modules'ından gelir: EAS yalnız app/mobile'ı kurar, yerelde de iki React kopyası kancaları bozar.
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
const disPaket = (name) => !name.startsWith('.') && !path.isAbsolute(name);
const onceki = config.resolver.resolveRequest;
config.resolver.resolveRequest = (ctx, name, platform) => {
  const uiIcinden = hasUi && ctx.originModulePath.startsWith(ui + path.sep) && disPaket(name);
  const tek = tekKopya.some((s) => name === s || name.startsWith(`${s}/`));
  const c = uiIcinden || tek ? { ...ctx, originModulePath: kendi } : ctx;
  return onceki ? onceki(c, name, platform) : c.resolveRequest(c, name, platform);
};

module.exports = config;
