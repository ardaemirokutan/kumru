// @kumru/ui bağlama noktası: app/packages/ui varsa onu, yoksa ui-yok/ (KumruApp = null) yer tutucusunu çözer.
// Paketin dışa bağımlılıkları (react, react-native ve yerel peer'lar: webview, svg, clipboard) her zaman BU uygulamanın
// node_modules'ından gelir: EAS yalnız app/mobile'ı kurar, yerelde de iki React kopyası kancaları bozar.
const path = require('path');
const fs = require('fs');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const ui = path.resolve(__dirname, '../packages/ui');
const hasUi = fs.existsSync(path.join(ui, 'package.json'));
// @kumru/ui'nin kullandığı kardeş paketler (app/packages/<ad>, paket adı @kumru/<ad>).
const kardes = hasUi ? ['ui-ayarlar'].map((ad) => path.resolve(__dirname, '../packages', ad)).filter((d) => fs.existsSync(path.join(d, 'package.json'))) : [];
const paketler = hasUi ? [ui, ...kardes] : [];

config.watchFolders = [...(config.watchFolders || []), ...paketler];
config.resolver.extraNodeModules = { '@kumru/ui': hasUi ? ui : path.resolve(__dirname, 'ui-yok') };
for (const d of kardes) config.resolver.extraNodeModules[`@kumru/${path.basename(d)}`] = d;

const tekKopya = ['react', 'react-native'];
const kendi = path.join(__dirname, 'index.ts');
const disPaket = (name) => !name.startsWith('.') && !path.isAbsolute(name);
const onceki = config.resolver.resolveRequest;
config.resolver.resolveRequest = (ctx, name, platform) => {
  const uiIcinden = paketler.some((d) => ctx.originModulePath.startsWith(d + path.sep)) && disPaket(name);
  const tek = tekKopya.some((s) => name === s || name.startsWith(`${s}/`));
  const c = uiIcinden || tek ? { ...ctx, originModulePath: kendi } : ctx;
  return onceki ? onceki(c, name, platform) : c.resolveRequest(c, name, platform);
};

module.exports = config;
