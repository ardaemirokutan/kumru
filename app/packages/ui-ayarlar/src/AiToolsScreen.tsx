// AI araçları: "Bugün" özeti ve "Gelen kutusuna sor". Model çıktısı yalnız düz metin basılır; hiçbir şey kendiliğinden uygulanmaz.
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Btn, Field, Loading, Note, P, Provider, Row, Screen, Section, Seg, errText, useK, useLoad, type ScreenProps } from './kit';

export interface AiToolsProps extends ScreenProps {
  onOpenThread?: (threadId: number) => void;   // bir madde / kaynak seçilince konuşmayı aç
  initialTab?: 'today' | 'ask';
}
export function AiToolsScreen(props: AiToolsProps) {
  return <Provider {...props}><Tools {...props} /></Provider>;
}

const day = (ms: number, lang: string) => { try { return new Date(ms).toLocaleDateString(lang, { day: 'numeric', month: 'short' }); } catch { return ''; } };

function Tools({ onClose, onOpenThread, initialTab = 'today' }: AiToolsProps) {
  const { api, t } = useK();
  const [tab, setTab] = useState<'today' | 'ask'>(initialTab);
  const st = useLoad(() => api.get('/api/ai/status'));
  const title = t(tab === 'today' ? 'box.today' : 'ask.title');
  if (st.error) return <Screen title={title} onBack={onClose} backLabel={t('back')}><Note kind="bad">{errText(t, st.error)}</Note></Screen>;
  if (!st.data) return <Screen title={title} onBack={onClose} backLabel={t('back')}><Loading /></Screen>;
  const f = st.data.features || {};
  // AI kapalıysa hiçbir AI düğmesi gösterilmez (API.md §13).
  if (!st.data.configured || (!f.today && !f.ask)) return <Screen title={t('set.ai')} onBack={onClose} backLabel={t('back')}><Note>{t('ai.off.note')}</Note></Screen>;
  const tabs: ['today' | 'ask', string][] = [...(f.today ? [['today', t('box.today')] as ['today', string]] : []), ...(f.ask ? [['ask', t('ask.title')] as ['ask', string]] : [])];
  const cur = tabs.some(([k]) => k === tab) ? tab : tabs[0][0];
  return (
    <Screen title={t(cur === 'today' ? 'box.today' : 'ask.title')} onBack={onClose} backLabel={t('back')}>
      {tabs.length > 1 ? <Seg label="AI" value={cur} options={tabs} onChange={setTab} /> : null}
      {cur === 'today' ? <Today onOpenThread={onOpenThread} /> : <Ask onOpenThread={onOpenThread} />}
    </Screen>
  );
}

function Today({ onOpenThread }: { onOpenThread?: (id: number) => void }) {
  const { api, t, lang, theme: th } = useK();
  const [r, setR] = useState<any>(null);
  const [run, setRun] = useState(0);
  useEffect(() => {
    let live = true; setR(null);
    api.post('/api/ai/today', { tz: new Date().getTimezoneOffset(), language: lang }).then((d) => live && setR(d), (error) => live && setR({ error }));
    return () => { live = false; };
  }, [run]);   // eslint-disable-line react-hooks/exhaustive-deps
  const again = <Btn small label={t('today.refresh')} onPress={() => setRun((x) => x + 1)} />;
  if (!r) return <Loading />;
  if (r.error) return <View style={{ gap: 10 }}><Note kind="bad" title={t('today.error')}>{errText(t, r.error)}</Note>{again}</View>;
  if (r.empty || !r.items.length) return <View style={{ gap: 10 }}><Note title={t('today.empty.t')}>{t('today.empty.d')}</Note>{again}</View>;
  return (
    <View style={{ gap: 12 }}>
      <Section>
        {/* Sade (2026-12-09, "göz yoruyor"): alt satır yalnız yanıt bekleyende; kimden/konu/tarih maddenin cümlesinde zaten var. */}
        {r.items.map((it: any, i: number) => (
          <Row key={i} label={it.text} chevron={!!onOpenThread} onPress={onOpenThread ? () => onOpenThread(it.thread_id) : undefined}
            sub={it.kind === 'waiting' ? t('today.k.waiting') : undefined} />
        ))}
      </Section>
      <Text style={{ color: th.colors.text3, fontSize: 13 }}>{t('ai.note')}</Text>
      {again}
    </View>
  );
}

function Ask({ onOpenThread }: { onOpenThread?: (id: number) => void }) {
  const { api, t, lang, theme: th } = useK();
  const [q, setQ] = useState('');
  const [r, setR] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const question = q.trim(); if (!question) return;
    setBusy(true); setR(null);   // önceki yanıt temizlenir
    try { setR(await api.post('/api/ai/ask', { question, language: lang })); } catch (error) { setR({ error }); }
    setBusy(false);
  };
  return (
    <View style={{ gap: 12 }}>
      <Field label={t('ask.title')} value={q} onChange={setQ} placeholder={t('ask.ph')} />
      <Btn kind="primary" label={t('ask.go')} onPress={go} busy={busy} disabled={!q.trim()} />
      {!r && !busy ? <P dim size={14}>{t('ask.hint')}</P> : null}
      {r?.error ? <Note kind="bad">{errText(t, r.error)}</Note> : null}
      {r && !r.error && r.no_results ? <Note>{t('ask.none')}</Note> : null}
      {r && !r.error && !r.no_results ? (
        <View accessibilityLiveRegion="polite" style={{ gap: 12 }}>
          <View style={{ backgroundColor: th.colors.surface, borderRadius: th.radius.row, padding: 16 }}><P>{r.answer}</P></View>
          {r.sources?.length ? (
            <Section title={t('ask.sources')}>
              {r.sources.map((s: any, i: number) => <Row key={i} label={s.subject} sub={`${s.from?.name || s.from?.email || ''} · ${day(s.date, lang)}`} chevron={!!onOpenThread} onPress={onOpenThread ? () => onOpenThread(s.thread_id) : undefined} />)}
            </Section>) : null}
          <Text style={{ color: th.colors.text3, fontSize: 13 }}>{t('ai.note')}</Text>
        </View>) : null}
    </View>
  );
}
