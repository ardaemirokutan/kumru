// Okul postası (API.md §4, §12): okul alan adları listesi ve motorun hesap için önerdiği alan adı ("... okul postası mı?").
// Alan adı yalnız motorun school_suggestion'ından ya da kullanıcının yazdığından gelir; kodda alan adı yok.
import React, { useState } from 'react';
import { View } from 'react-native';
import { Btn, Field, Note, P, Row, Screen, Section, useK, useLoad } from './kit';

const clean = (d: string) => d.trim().toLowerCase().replace(/^.*@/, '');
const valid = (d: string) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d);
const dismissed = new Set<string>();   // "Hayır" denen öneri bu oturumda yeniden sorulmaz

/** Hesapların okul önerisi: ayarda olmayan her alan adı için tek soru. save verilmezse ayarı kendisi yazar. */
export function SchoolSuggest({ save }: { save?: (p: any) => Promise<boolean> }) {
  const { api, t } = useK();
  const data = useLoad(() => Promise.all([api.get('/api/accounts'), api.get('/api/settings')]));
  const [, setN] = useState(0);
  if (!data.data) return null;
  const [acc, st] = data.data;
  const domains: string[] = st.school_domains || [];
  const asks = [...new Set<string>((acc.accounts || []).map((a: any) => a.school_suggestion).filter(Boolean))].filter((d) => !domains.includes(d) && !dismissed.has(d));
  if (!asks.length) return null;
  const yes = async (d: string) => {
    // Güncel listeyle birleştir: aynı ekranda sonradan elle eklenen alan eski kopyayla ezilmesin.
    const cur: string[] = (await api.get('/api/settings').catch(() => st)).school_domains || [];
    const p = { school_domains: cur.includes(d) ? cur : [...cur, d] };
    if (save) await save(p); else await api.patch('/api/settings', p).catch(() => {});
    data.reload();
  };
  return (
    <>
      {asks.map((d) => (
        <Note key={d} title={t('sch.q', { d })}>
          <View style={{ gap: 8 }}>
            <P size={15}>{t('sch.q.d')}</P>
            <Btn kind="primary" small label={t('sch.yes')} onPress={() => yes(d)} />
            <Btn small label={t('sch.no')} onPress={() => { dismissed.add(d); setN((x) => x + 1); }} />
          </View>
        </Note>
      ))}
    </>
  );
}

export function SchoolPane({ back, settings, save }: { back: () => void; settings: any; save: (p: any) => Promise<boolean> }) {
  const { t } = useK();
  const [v, setV] = useState('');
  const domains: string[] = settings.school_domains || [];
  const d = clean(v);
  const add = async () => { if (valid(d) && !domains.includes(d) && await save({ school_domains: [...domains, d] })) setV(''); };
  return (
    <Screen title={t('sch.title')} onBack={back} backLabel={t('set.advanced')}>
      <SchoolSuggest save={save} />
      <Section hint={t('sch.h')}>
        {domains.length ? domains.map((x) => (
          <Row key={x} label={x} right={<Btn small kind="danger" label={t('sch.remove')} onPress={() => save({ school_domains: domains.filter((y) => y !== x) })} />} />
        )) : <Row label={t('sch.none')} />}
      </Section>
      <Field label={t('sch.field')} value={v} onChange={setV} keyboard="url" placeholder="okul.example.com" />
      <Btn kind="primary" label={t('sch.add')} disabled={!valid(d) || domains.includes(d)} onPress={add} />
    </Screen>
  );
}
