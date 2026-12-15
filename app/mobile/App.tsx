// Mobil uygulama kökü: gömülü motoru başlatır, arayüzü @kumru/ui'den (KumruApp) alır. Paket henüz yoksa (metro.config.js
// ui-yok/'a düşer) motorun sağlık ve hesap bilgisini gösteren yer tutucu ekran açılır.
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Platform, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import Constants from 'expo-constants';
// expo-font derlemede zaten var (expo'nun bağımlılığı, autolink); yazı tipi JS'ten yüklenir, yerel eklenti yok (OTA uyumlu).
import { useFonts } from 'expo-font';
import { KumruApp } from '@kumru/ui';
import { start, type Engine } from './modules/kumru-engine';
import { lookStore, useDevice } from './cihaz';

const demo = Constants.expoConfig?.extra?.demo === true;

// Motor yanıt veriyor mu (2 sn).
async function yasiyor(baseUrl: string) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 2000);
  try { return (await fetch(`${baseUrl}/api/session`, { signal: ac.signal })).ok; } catch { return false; } finally { clearTimeout(t); }
}

// Plus Jakarta Sans (OFL, assets/fonts/OFL.txt). Adlar @kumru/ui theme.ts `fonts` ile aynı.
const YAZI = {
  'Jakarta-Regular': require('./assets/fonts/PlusJakartaSans-Regular.ttf'),
  'Jakarta-Medium': require('./assets/fonts/PlusJakartaSans-Medium.ttf'),
  'Jakarta-SemiBold': require('./assets/fonts/PlusJakartaSans-SemiBold.ttf'),
  'Jakarta-Bold': require('./assets/fonts/PlusJakartaSans-Bold.ttf'),
  'Jakarta-ExtraBold': require('./assets/fonts/PlusJakartaSans-ExtraBold.ttf'),
};

export default function App() {
  // Yüklenemezse (hata) sistem yazısıyla devam edilir; yalnız yüklenirken arayüz bekler.
  const [yazi, yaziHata] = useFonts(YAZI);
  const koyu = useColorScheme() === 'dark';
  const [engine, setEngine] = useState<Engine | null>(null);
  const [hata, setHata] = useState<string | null>(null);
  const device = useDevice();
  const baslat = useCallback(() => {
    setHata(null);
    start({ demo }).then(setEngine, (e: unknown) => setHata(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(baslat, [baslat]);
  // iOS askıdaki uygulamanın dinleme soketini geri alabilir: öne gelince motor yanıt vermiyorsa yeniden başlat.
  useEffect(() => AppState.addEventListener('change', (s) => {
    if (s === 'active' && engine) yasiyor(engine.baseUrl).then((ok) => { if (!ok) baslat(); });
  }).remove, [engine, baslat]);

  const renk = koyu ? s.koyu : s.acik;
  if (engine && KumruApp && (yazi || yaziHata)) return <KumruApp engine={engine} platform={Platform.OS === 'ios' ? 'ios' : 'android'} device={device ?? undefined} store={lookStore} />;
  return (
    <View style={[s.kok, renk]}>
      <StatusBar style="auto" />
      {hata ? <Text style={[s.metin, renk]}>Motor başlatılamadı: {hata}</Text>
        : engine ? <YerTutucu engine={engine} renk={renk} />
          : <ActivityIndicator />}
    </View>
  );
}

type Durum = { version?: string; demo?: boolean; authenticated?: boolean; hesaplar: string[]; hata?: string };

// Geçici ekran (@kumru/ui gelene kadar): açılış anahtarıyla giriş, /api/session ve /api/accounts.
function YerTutucu({ engine, renk }: { engine: Engine; renk: object }) {
  const [d, setD] = useState<Durum | null>(null);
  useEffect(() => {
    (async () => {
      // Değiştirici isteklerde Origin zorunlu ve motorun kendi kökeni olmalı (docs/API.md, Origin / Host denetimi).
      if (engine.token) {
        await fetch(`${engine.baseUrl}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: engine.baseUrl }, body: JSON.stringify({ key: engine.token }) });
      }
      const session = await (await fetch(`${engine.baseUrl}/api/session`)).json();
      const acc = await fetch(`${engine.baseUrl}/api/accounts`);
      const hesaplar = acc.ok ? ((await acc.json()).accounts as { email: string }[]).map((a) => a.email) : [];
      setD({ ...session, hesaplar, hata: acc.ok ? undefined : `hesaplar: HTTP ${acc.status}` });
    })().catch((e: unknown) => setD({ hesaplar: [], hata: e instanceof Error ? e.message : String(e) }));
  }, [engine]);
  return (
    <ScrollView contentContainerStyle={s.icerik}>
      <Text style={[s.baslik, renk]}>Motor çalışıyor</Text>
      <Text style={[s.metin, renk]} testID="motor-adres">{engine.baseUrl}</Text>
      {!d ? <ActivityIndicator /> : (
        <>
          <Text style={[s.metin, renk]} testID="motor-durum">
            sürüm {d.version ?? '?'} · {d.demo ? 'demo' : 'gerçek kutu'} · {d.authenticated ? 'oturum açık' : 'oturum yok'}
          </Text>
          {d.hata ? <Text style={[s.metin, renk]}>{d.hata}</Text> : null}
          <Text style={[s.altbaslik, renk]}>Hesaplar ({d.hesaplar.length})</Text>
          {d.hesaplar.map((e) => <Text key={e} style={[s.metin, renk]}>{e}</Text>)}
        </>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  kok: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  acik: { backgroundColor: '#ffffff', color: '#000000' },
  koyu: { backgroundColor: '#000000', color: '#ffffff' },
  icerik: { padding: 24, gap: 8, paddingTop: 80 },
  baslik: { fontSize: 28, fontWeight: '700' },
  altbaslik: { fontSize: 17, fontWeight: '600', marginTop: 16 },
  metin: { fontSize: 15 },
});
