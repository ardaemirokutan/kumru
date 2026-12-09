// Kumru masaüstü (Windows): motoru başlatır, arayüzü gösterir.
// @kumru/ui gelince yer tutucu yerine tek satır: return <KumruApp engine={engine} platform="windows" />;
import React, { useEffect, useState } from 'react';
import { NativeModules, ScrollView, StyleSheet, Text, useColorScheme } from 'react-native';

export type Engine = { baseUrl: string; token?: string };
const { KumruEngine } = NativeModules as { KumruEngine: { start(): Promise<Engine> } };

// Yer tutucu: motora giriş yapar (açılış anahtarı tek kullanımlık), /api/session yanıtını gösterir.
async function probe(e: Engine): Promise<string> {
  const login = await fetch(`${e.baseUrl}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: e.baseUrl }, // motor değiştirici isteklerde Origin ister
    body: JSON.stringify({ key: e.token }),
  });
  const session = await (await fetch(`${e.baseUrl}/api/session`)).json();
  return `POST /api/login -> ${login.status}\nGET /api/session -> ${JSON.stringify(session, null, 2)}`;
}

export default function App() {
  const [engine, setEngine] = useState<Engine | null>(null);
  const [text, setText] = useState('Motor başlatılıyor...');
  const dark = useColorScheme() === 'dark';

  useEffect(() => {
    KumruEngine.start()
      .then((e) => { setEngine(e); return probe(e); })
      .then(setText, (err: Error) => setText(`Hata: ${err.message}`));
  }, []);

  const color = { color: dark ? '#ffffff' : '#0a0a0c' }; // web/css/tokens.css --text / --base
  return (
    <ScrollView style={{ backgroundColor: dark ? '#000000' : '#ffffff' }} contentContainerStyle={styles.box}>
      <Text style={[styles.title, color]}>Kumru</Text>
      <Text style={[styles.mono, color]}>{engine ? `Motor: ${engine.baseUrl}\n\n` : ''}{text}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  box: { padding: 24 },
  title: { fontSize: 34, fontWeight: '700', marginBottom: 16 },
  mono: { fontFamily: 'Consolas', fontSize: 14 },
});
