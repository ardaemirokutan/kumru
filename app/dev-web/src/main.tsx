// YALNIZ GELİŞTİRME: açılış anahtarı adresin #key= kısmından okunur (motorun yazdığı bağlantıdaki gibi), sonra adresten silinir.
import React from 'react';
import { AppRegistry } from 'react-native';
import { KumruApp } from '@kumru/ui';

// Plus Jakarta Sans: telefondaki gibi ağırlık başına ayrı aile (theme.ts fonts); dosyalar app/mobile/assets/fonts.
const fontFiles = import.meta.glob('../../mobile/assets/fonts/*.ttf', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const css = Object.entries(fontFiles).map(([f, url]) => `@font-face{font-family:'Jakarta-${f.split('-').pop()!.replace('.ttf', '')}';src:url(${url}) format('truetype');font-display:block}`).join('');
document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));

const key = new URLSearchParams(location.hash.slice(1)).get('key') || undefined;
if (key) history.replaceState(null, '', location.pathname + location.search);
const platform = (new URLSearchParams(location.search).get('platform') || 'ios') as 'ios';

const store = { get: (k: string) => localStorage.getItem(k), set: (k: string, v: string) => localStorage.setItem(k, v) };
function Root() { return <KumruApp engine={{ baseUrl: '', token: key }} platform={platform} store={store} />; }
AppRegistry.registerComponent('kumru', () => Root);
AppRegistry.runApplication('kumru', { rootTag: document.getElementById('root') });
