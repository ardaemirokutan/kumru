// AI ayarları: sağlayıcı + model + adres + anahtar (yalnız yazılır, geri okunmaz), bağlantı sına, özellik anahtarları.
import React, { useState } from 'react';
import { Text } from 'react-native';
import { Btn, Field, Note, P, Row, Screen, Section, Toggle, errText, useK, useLoad } from './kit';

const FEATS = ['summary', 'draft', 'ask', 'today', 'rewrite', 'translate', 'rules', 'classify'];

export function AiPane({ back, settings, save }: { back: () => void; settings: any; save: (p: any) => Promise<boolean> }) {
  const { api, t, theme: th } = useK();
  const s = settings;
  const [prov, setProv] = useState<string>(s.ai_provider || '');
  const [model, setModel] = useState(s.ai_model || '');
  const [base, setBase] = useState(s.ai_base_url || '');
  const [key, setKey] = useState('');
  const [res, setRes] = useState<null | { ok: boolean; text: string }>(null);
  const [busy, setBusy] = useState(false);
  const st = useLoad(() => api.get('/api/ai/status'), [s.ai_provider, s.ai_has_key]);
  const opts: [string, string][] = [['', t('ai.off')], ['anthropic', 'Anthropic (Claude)'], ['openai', t('ai.p.openai')], ['ollama', t('ai.p.ollama')], ...(s.ai_provider === 'mock' ? [['mock', t('ai.p.mock')] as [string, string]] : [])];
  const body = () => ({ provider: prov || null, model: model.trim(), base_url: base.trim(), ...(key ? { api_key: key } : {}) });
  const test = async () => {
    setRes({ ok: true, text: t('ai.testing') });
    try { const r = await api.post('/api/ai/test', body()); setRes({ ok: r.ok, text: r.ok ? t(r.demo ? 'ai.test.demo' : 'ai.test.ok') : (t(`err.${r.error.code}`) !== `err.${r.error.code}` ? t(`err.${r.error.code}`) : r.error.message) }); } catch (e) { setRes({ ok: false, text: errText(t, e) }); }
  };
  const doSave = async () => {
    const b = body(); setBusy(true);
    const ok = await save({ ai_provider: b.provider, ai_model: b.model, ai_base_url: b.base_url, ...(b.api_key ? { ai_api_key: b.api_key } : {}) });
    setBusy(false); if (ok) { setKey(''); setRes({ ok: true, text: t('saved') }); }
  };
  const cfg = st.data?.configured;
  return (
    <Screen title={t('set.ai')} onBack={back} backLabel={t('settings')}>
      <P dim size={14}>{t('ai.intro')}</P>
      <Section title={t('ai.provider')}>
        {opts.map(([v, l]) => <Row key={v || 'off'} label={l} selected={prov === v} onPress={() => setProv(v)} />)}
      </Section>
      {prov && prov !== 'mock' ? <Field label={t('ai.model')} value={model} onChange={setModel} placeholder={prov === 'anthropic' ? 'claude-haiku-5-5' : prov === 'ollama' ? 'llama3.2' : ''} /> : null}
      {prov === 'openai' || prov === 'ollama' ? <Field label={t('ai.base')} value={base} onChange={setBase} keyboard="url" placeholder={prov === 'ollama' ? 'http://127.0.0.1:11434' : 'https://sunucu.example.com/v1'} /> : null}
      {prov === 'anthropic' || prov === 'openai' ? <Field label={t('ai.key')} hint={t('ai.key.h')} value={key} onChange={setKey} secure placeholder={s.ai_has_key ? t('ai.key.saved') : ''} /> : null}
      <Btn label={t('ai.test')} onPress={test} />
      <Btn kind="primary" label={t('save')} onPress={doSave} busy={busy} />
      {res ? <Text accessibilityLiveRegion="polite" style={{ color: res.ok ? th.colors.ok : th.colors.danger, fontSize: 15 }}>{res.text}</Text> : null}
      {cfg ? (
        <>
          <Section title={t('ai.features')}>
            {FEATS.map((f) => <Toggle key={f} label={t(`ai.f.${f}`)} sub={t(`ai.f.${f}.h`)} value={!!s.ai_features?.[f]} onChange={(v) => save({ ai_features: { [f]: v } })} />)}
          </Section>
          <Section title={t('ai.privacy')}>
            {st.data.local ? <Row label={t('ai.local')} /> : <Toggle label={t('ai.mask')} sub={t('ai.mask.h')} value={!!s.ai_mask} onChange={(v) => save({ ai_mask: v })} />}
          </Section>
          <Btn label={t('ai.classify.now')} onPress={async () => { try { const r = await api.post('/api/ai/classify', {}); setRes({ ok: true, text: t('ai.classified', { n: r.classified, c: r.changed }) }); } catch (e) { setRes({ ok: false, text: errText(t, e) }); } }} />
        </>) : <Note>{t('ai.off.note')}</Note>}
    </Screen>
  );
}
