// YALNIZ GELİŞTİRME (tasarım keşfi): Gelen kutusu, okuma ve Ayarlar köküne üçer FARKLI yerleşim. Ürüne girmez.
// Adres: /varyasyon/?ekran=gelen|okuma|ayarlar&v=1|2|3&tema=acik|koyu. Veri demo motorundan (Vite /api vekili).
import React, { useEffect, useState } from 'react';
import { AppRegistry, Text } from 'react-native';
import { KumruClient } from '@kumru/ui';
import { ThemeContext, colors } from '@kumru/ui/src/theme';
import { AvatarBase } from '@kumru/ui/src/ui';
import { setLang } from '@kumru/ui/src/i18n';
import type { Account, AiSummary, Counts, Message, Thread } from '@kumru/ui/src/api';
import { Gelen } from './Gelen';
import { Okuma } from './Okuma';
import { Ayarlar } from './Ayarlar';

export type Data = {
  client: KumruClient; threads: Thread[]; counts: Counts; accounts: Account[]; settings: Record<string, any>;
  thread: { thread: Thread; messages: Message[] }; summary: AiSummary | null;
};

const qs = new URLSearchParams(location.search);
const key = new URLSearchParams(location.hash.slice(1)).get('key') || undefined;
if (key) history.replaceState(null, '', location.pathname + location.search);
const ekran = qs.get('ekran') || 'gelen', v = Number(qs.get('v') || 1);
const dark = qs.get('tema') === 'koyu';

async function load(): Promise<Data> {
  const client = new KumruClient({ baseUrl: '', token: key });
  await client.start();
  setLang('tr');
  const [list, f, a, settings, found] = await Promise.all([
    client.threads({ box: 'inbox', tab: 'important', limit: 30 }), client.folders(), client.accounts(), client.settings(),
    client.threads({ box: 'all', q: 'Kapadokya', limit: 1 }),
  ]);
  const thread = await client.thread(found.threads[0].id);
  const summary = await client.aiSummary(thread.thread.id).catch(() => null);
  return { client, threads: list.threads, counts: f.counts, accounts: a.accounts, settings, thread, summary };
}

function Root() {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { load().then(setD, (e) => setErr(String(e))); }, []);
  const c = dark ? colors.dark : colors.light;
  document.body.style.background = c.base;
  return (
    <ThemeContext.Provider value={{ c, dark }}><AvatarBase.Provider value="">
      {err ? <Text style={{ color: c.danger, padding: 16 }}>{err}</Text> : !d ? null
        : ekran === 'okuma' ? <Okuma d={d} v={v} /> : ekran === 'ayarlar' ? <Ayarlar d={d} v={v} dark={dark} /> : <Gelen d={d} v={v} />}
    </AvatarBase.Provider></ThemeContext.Provider>
  );
}
AppRegistry.registerComponent('varyasyon', () => Root);
AppRegistry.runApplication('varyasyon', { rootTag: document.getElementById('root') });
