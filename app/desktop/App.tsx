// Kumru masaüstü (Windows): motoru başlatır, ortak arayüzü (@kumru/ui) gösterir.
import React, { useEffect, useState } from 'react';
import { NativeModules, Text, useColorScheme, View } from 'react-native';
import { KumruApp } from '@kumru/ui';

export type Engine = { baseUrl: string; token?: string };
const { KumruEngine } = NativeModules as { KumruEngine: { start(): Promise<Engine> } };

export default function App() {
  const [engine, setEngine] = useState<Engine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dark = useColorScheme() === 'dark';

  useEffect(() => {
    KumruEngine.start().then(setEngine, (err: Error) => setError(err.message));
  }, []);

  if (engine) return <KumruApp engine={engine} platform="windows" />;
  return (
    <View style={{ flex: 1, padding: 24, backgroundColor: dark ? '#000000' : '#ffffff' }}>
      <Text style={{ fontSize: 17, color: dark ? '#ffffff' : '#0a0a0c' }}>{error ? `Motor başlatılamadı: ${error}` : 'Motor başlatılıyor...'}</Text>
    </View>
  );
}
