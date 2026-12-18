// Ayarlar > Gelişmiş > Depolama (API.md §19): kalemlere göre boyut, önbelleği temizle (postalar silinmez), ekleri cihazda tutma süresi.
import React, { useState } from 'react';
import { View } from 'react-native';
import { Text } from '@kumru/ui/src/text';
import { type } from '@kumru/ui/src/theme';
import { fmtSize } from '@kumru/ui/src/format';
import { Btn, Loading, Note, P, Row, Screen, Section, errText, useConfirm, useK, useLoad } from './kit';

type Storage = { database: number; attachments: number; attachments_removable: number; cache: number };

export function StoragePane({ back, settings, save }: { back: () => void; settings: any; save: (p: any) => Promise<boolean> }) {
  const { api, t, theme: th } = useK();
  const { ask, node } = useConfirm();
  const st = useLoad<Storage>(() => api.get('/api/storage'));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<null | { ok: boolean; text: string }>(null);
  const d = st.data;
  const clear = async () => {
    if (!await ask({ title: t('st.clear'), text: t('st.clear.q'), ok: t('st.clear') })) return;
    setBusy(true); setMsg(null);
    try {
      const r = await api.post('/api/storage/clear', { cache: true, attachments_older_than_days: 0 });
      setMsg({ ok: true, text: t('st.cleared', { n: fmtSize((r.cache_bytes || 0) + (r.attachment_bytes || 0)) }) }); st.reload();
    } catch (e) { setMsg({ ok: false, text: errText(t, e) }); }
    setBusy(false);
  };
  const keep = settings.attachment_keep_days || 0;
  return (
    <View style={{ flex: 1 }}>
      <Screen title={t('st.title')} onBack={back} backLabel={t('set.advanced')}>
        {st.error ? <Note kind="bad">{errText(t, st.error)}</Note> : !d ? <Loading /> : (
          <Section hint={t('st.h')}>
            {/* database ekleri de içerir: postalar = veritabanı - ekler. */}
            <Row label={t('st.mail')} value={fmtSize(Math.max(0, d.database - d.attachments))} />
            <Row label={t('st.att')} value={fmtSize(d.attachments)} />
            <Row label={t('st.cache')} value={fmtSize(d.cache)} />
            <Row label={t('st.total')} value={fmtSize(d.database + d.cache)} />
          </Section>
        )}
        <View style={{ gap: 6 }}>
          <Btn label={t('st.clear')} busy={busy} onPress={clear} />
          <View style={{ paddingHorizontal: 16 }}><P dim size={13}>{t('st.clear.h')}</P></View>
          {msg ? <Text accessibilityLiveRegion="polite" style={{ ...type.body, color: msg.ok ? th.colors.ok : th.colors.danger,  }}>{msg.text}</Text> : null}
        </View>
        <Section title={t('st.keep')} hint={t('st.keep.h')}>
          {[7, 30, 90, 0].map((n) => <Row key={n} label={n ? t('st.days', { n }) : t('st.always')} selected={keep === n} onPress={() => save({ attachment_keep_days: n })} />)}
        </Section>
      </Screen>
      {node}
    </View>
  );
}
