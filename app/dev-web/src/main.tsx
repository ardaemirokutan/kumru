// YALNIZ GELİŞTİRME: açılış anahtarı adresin #key= kısmından okunur (motorun yazdığı bağlantıdaki gibi), sonra adresten silinir.
import React from 'react';
import { AppRegistry } from 'react-native';
import { KumruApp, setBugunEkran } from '@kumru/ui';

const key = new URLSearchParams(location.hash.slice(1)).get('key') || undefined;
if (key) history.replaceState(null, '', location.pathname + location.search);
const platform = (new URLSearchParams(location.search).get('platform') || 'ios') as 'ios';
const bugun = new URLSearchParams(location.search).get('bugun');   // GEÇİCİ: ?bugun=A|B|C
if (bugun === 'A' || bugun === 'B' || bugun === 'C') setBugunEkran(bugun);

function Root() { return <KumruApp engine={{ baseUrl: '', token: key }} platform={platform} />; }
AppRegistry.registerComponent('kumru', () => Root);
AppRegistry.runApplication('kumru', { rootTag: document.getElementById('root') });
