// AI ayarları: hazır sağlayıcılar (OpenRouter ile bağlan / anahtar yapıştır), model listesi (alt sayfa), aylık bütçe,
// bağlantı sına, özellik anahtarları. Anahtar yalnız yazılır, geri okunmaz.
import React, { useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Text, TextInput } from '@kumru/ui/src/text';
import { type } from '@kumru/ui/src/theme';
import { Sheet, type PushHandle } from '@kumru/ui/src/motion';
import { Btn, Field, Note, P, Row, Screen, Section, Toggle, errText, useK, useLoad } from './kit';
import type { PhoneKit } from './phone';

const FEATS = ['today', 'summary', 'auto_summary', 'draft', 'classify', 'translate', 'ask', 'rewrite', 'rules'];
// Hazır sağlayıcılar motorun türlerine iner (docs/API.md §12): OpenAI ve Gemini OpenAI uyumlu uçtur (adresle);
// OpenRouter motorda ayrı sağlayıcı (adres sabit).
type Preset = '' | 'openrouter' | 'anthropic' | 'openai' | 'gemini' | 'custom' | 'ollama' | 'mock';
const BASE: Partial<Record<Preset, string>> = { openai: 'https://api.openai.com/v1', gemini: 'https://generativelanguage.googleapis.com/v1beta/openai' };
const ENGINE: Record<Preset, string | null> = { '': null, openrouter: 'openrouter', anthropic: 'anthropic', openai: 'openai', gemini: 'openai', custom: 'openai', ollama: 'ollama', mock: 'mock' };
// GET /api/ai/models?provider= değerleri; Ollama listesi yok (elle yazılır).
const LIST: Partial<Record<Preset, string>> = { openrouter: 'openrouter', anthropic: 'anthropic', openai: 'openai', gemini: 'gemini', custom: 'openai' };
export function presetOf(provider: string | null, base: string): Preset {
  if (!provider) return '';
  if (provider !== 'openai') return provider as Preset;
  const b = base.replace(/\/+$/, '');
  return (Object.keys(BASE) as Preset[]).find((k) => BASE[k] === b) || 'custom';
}
export type Model = { id: string; name?: string; context?: number; price_in?: number | null; price_out?: number | null };

export function AiPane({ back, settings, save, phone }: { back: () => void; settings: any; save: (p: any) => Promise<boolean>; phone?: PhoneKit }) {
  const { api, t, theme: th } = useK();
  const s = settings;
  const [pre, setPre] = useState<Preset>(presetOf(s.ai_provider, s.ai_base_url || ''));
  const [model, setModel] = useState(s.ai_model || '');
  const [base, setBase] = useState(s.ai_base_url || '');
  const [key, setKey] = useState('');
  const [res, setRes] = useState<null | { ok: boolean; text: string }>(null);
  const [busy, setBusy] = useState<'' | 'save' | 'or'>('');
  const [sheet, setSheet] = useState(false);
  const st = useLoad(() => api.get('/api/ai/status'), [s.ai_provider, s.ai_has_key, s.ai_base_url]);
  const budget = useLoad(() => api.get('/api/ai/budget').catch(() => null), [s.ai_provider, s.ai_model]);   // Node motoru 501: gösterilmez
  const opts: [Preset, string, string?][] = [
    ['', t('ai.off')],
    ['openrouter', 'OpenRouter', t('ai.p.openrouter.h')], ['anthropic', 'Anthropic (Claude)'], ['openai', 'OpenAI (ChatGPT)'], ['gemini', 'Google Gemini'],
    ['custom', t('ai.p.openai')], ['ollama', t('ai.p.ollama')], ...(s.ai_provider === 'mock' ? [['mock', t('ai.p.mock')] as [Preset, string]] : []),
  ];
  const fixed = BASE[pre];
  const pick = (v: Preset) => { if (v !== pre) { setPre(v); setModel(''); setBase(BASE[v] || ''); setKey(''); setRes(null); } };
  const body = () => ({ provider: ENGINE[pre], model: model.trim(), // Adressiz sağlayıcıda (Anthropic, OpenRouter) kayıtlı adres korunur: adres değişirse motor kayıtlı anahtarı siler.
    base_url: (fixed || (pre === 'custom' || pre === 'ollama' ? base : s.ai_base_url || '')).trim(), ...(key ? { api_key: key } : {}) });
  const test = async () => {
    setRes({ ok: true, text: t('ai.testing') });
    try { const r = await api.post('/api/ai/test', body()); setRes({ ok: r.ok, text: r.ok ? t(r.demo ? 'ai.test.demo' : 'ai.test.ok') : (t(`err.${r.error.code}`) !== `err.${r.error.code}` ? t(`err.${r.error.code}`) : r.error.message) }); } catch (e) { setRes({ ok: false, text: errText(t, e) }); }
  };
  const doSave = async () => {
    const b = body(); setBusy('save');
    const ok = await save({ ai_provider: b.provider, ai_model: b.model, ai_base_url: b.base_url, ...(b.api_key ? { ai_api_key: b.api_key } : {}) });
    setBusy(''); if (ok) { setKey(''); setRes({ ok: true, text: t('saved') }); }
  };
  const connectOr = async () => {
    if (!phone?.openRouterSignIn) return;
    setBusy('or'); setRes(null);
    try {
      const c = await phone.openRouterSignIn();
      // Motor anahtarı kaydedip sağlayıcıyı openrouter yapar; model ayrıca seçilir (alt sayfa açılır).
      if (c) { await api.post('/api/ai/openrouter/exchange', c); await save({}); setRes({ ok: true, text: t('ai.or.done') }); setSheet(true); }
    } catch (e) { setRes({ ok: false, text: errText(t, e) }); }
    setBusy('');
  };
  const cfg = st.data?.configured;
  const savedHere = presetOf(s.ai_provider, s.ai_base_url || '') === pre;
  const needKey = pre !== '' && pre !== 'ollama' && pre !== 'mock';
  return (
    <View style={{ flex: 1 }}>
      <Screen title={t('set.ai')} onBack={back} backLabel={t('settings')}>
        {/* Ana anahtar (ai_enabled): kapalıyken hiçbir AI isteği yapılmaz; sağlayıcı ayarı saklanır ama gösterilmez. */}
        <Section hint={s.ai_enabled === false ? t('ai.master.h') : undefined}><Toggle label={t('ai.master')} value={s.ai_enabled !== false} onChange={(v) => save({ ai_enabled: v })} /></Section>
        {s.ai_enabled === false ? null : <>
        <P dim size={14}>{t('ai.intro')}</P>
        <P dim size={14}>{t('ai.where')}</P>
        <Section title={t('ai.provider')}>
          {opts.map(([v, l, h]) => <Row key={v || 'off'} label={l} sub={h} selected={pre === v} onPress={() => pick(v)} />)}
        </Section>
        {pre === 'openrouter' && phone?.openRouterSignIn ? (
          <View style={{ gap: 6 }}>
            <Btn kind="primary" label={t('ai.or.connect')} busy={busy === 'or'} onPress={connectOr} />
            <Text style={{ ...type.foot, color: th.colors.text3,  }}>{t('ai.or.h')}</Text>
          </View>) : null}
        {pre === 'custom' || pre === 'ollama' ? <Field label={t('ai.base')} value={base} onChange={setBase} keyboard="url" placeholder={pre === 'ollama' ? 'http://127.0.0.1:11434' : 'https://sunucu.example.com/v1'} /> : null}
        {needKey ? <Field label={pre === 'openrouter' && phone?.openRouterSignIn ? t('ai.key.or') : t('ai.key')} hint={t('ai.key.h')} value={key} onChange={setKey} secure placeholder={s.ai_has_key && savedHere ? t('ai.key.saved') : ''} /> : null}
        {pre && pre !== 'mock' ? (
          <Section title={t('ai.model')}>
            <Row label={model || t('ai.model.default')} sub={model ? undefined : t('ai.model.pick')} chevron onPress={() => setSheet(true)} />
          </Section>) : null}
        <Btn label={t('ai.test')} onPress={test} />
        <Btn kind="primary" label={t('save')} onPress={doSave} busy={busy === 'save'} />
        {res ? <Text accessibilityLiveRegion="polite" style={{ ...type.body, color: res.ok ? th.colors.ok : th.colors.danger,  }}>{res.text}</Text> : null}
        {budget.data && cfg ? <Budget b={budget.data} /> : null}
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
        </>}
      </Screen>
      {sheet ? <ModelSheet preset={pre} current={model} onPick={setModel} onClose={() => setSheet(false)} /> : null}
    </View>
  );
}

const usd = (n: number) => `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}`;
function Budget({ b }: { b: { limit_usd: number; spent_usd: number; estimated?: boolean; exceeded?: boolean } }) {
  const { t, theme: th } = useK();
  const r = b.limit_usd > 0 ? Math.min(1, b.spent_usd / b.limit_usd) : 1;
  return (
    <Section title={t('ai.budget')} hint={t(b.exceeded ? 'ai.budget.over' : 'ai.budget.h')}>
      <View style={{ padding: 14, gap: 8 }} accessibilityLabel={t('ai.budget.a', { spent: usd(b.spent_usd), limit: usd(b.limit_usd) })}>
        <Text style={{ ...type.body, color: th.colors.text,  }}>{usd(b.spent_usd)} / {usd(b.limit_usd)}{b.estimated ? ` (${t('ai.budget.est')})` : ''}</Text>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: th.colors.fill2, overflow: 'hidden' }}>
          <View style={{ width: `${r * 100}%`, height: 6, backgroundColor: b.exceeded ? th.colors.danger : r > 0.8 ? th.colors.warn : th.colors.okFill }} />
        </View>
      </View>
    </Section>
  );
}

// 1M token başına dolar; bağlam bin token.
const price = (m: Model) => (m.price_in != null ? `$${m.price_in} / $${m.price_out ?? '?'} · 1M` : '');
const ctx = (m: Model) => (m.context ? `${m.context >= 1e6 ? `${(m.context / 1e6).toFixed(m.context % 1e6 ? 1 : 0)}M` : `${Math.round(m.context / 1000)}K`}` : '');

function ModelSheet({ preset, current, onPick, onClose }: { preset: Preset; current: string; onPick: (id: string) => void; onClose: () => void }) {
  const { api, t, theme: th } = useK();
  const ref = useRef<PushHandle>(null);
  const [q, setQ] = useState('');
  const [manual, setManual] = useState<string | null>(null);
  const list = useLoad(() => (LIST[preset] ? api.get(`/api/ai/models?provider=${LIST[preset]}`) : Promise.resolve({ models: [], manual: true })), [preset]);
  const models: Model[] = list.data?.models || [];
  const rec: string[] = list.data?.recommended || [];   // motor doğrulanmış öneri vermezse bölüm hiç görünmez
  const [top, rest] = useMemo(() => {
    const w = q.trim().toLowerCase();
    const f = w ? models.filter((m) => `${m.id} ${m.name || ''}`.toLowerCase().includes(w)) : models;
    return [f.filter((m) => rec.includes(m.id)), f.filter((m) => !rec.includes(m.id))];
  }, [models, rec, q]);
  const row = (m: Model) => <Row key={m.id} label={m.name || m.id} selected={m.id === current} onPress={() => done(m.id)}
    sub={[m.name && m.name !== m.id ? m.id : '', ctx(m) && t('ai.model.ctx', { n: ctx(m) }), price(m)].filter(Boolean).join(' · ')} />;
  const done = (id: string) => { onPick(id); ref.current?.close(); };
  const canManual = list.data?.manual || list.error;   // liste alınamazsa elle yazmak her zaman mümkün
  return (
    <Sheet ref={ref} onClosed={onClose} scrim={th.colors.scrim} style={{ backgroundColor: th.colors.raised, borderTopLeftRadius: th.radius.sheet, borderTopRightRadius: th.radius.sheet, maxHeight: '85%', paddingBottom: 28 }}>
      <View style={{ alignItems: 'center', paddingVertical: 8 }}><View style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: th.colors.line }} /></View>
      <Text accessibilityRole="header" style={{ ...type.body, fontWeight: '600', color: th.colors.text, textAlign: 'center', paddingBottom: 8 }}>{t('ai.model.pick')}</Text>
      <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
        <TextInput accessibilityLabel={t('ai.model.search')} placeholder={t('ai.model.search')} placeholderTextColor={th.colors.text3} value={q} onChangeText={setQ} autoCapitalize="none" autoCorrect={false}
          style={{ ...type.body, minHeight: 40, backgroundColor: th.colors.surface2, color: th.colors.text, borderRadius: th.radius.field, paddingHorizontal: 12,  }} />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}>
        {list.error ? <Note kind="warn">{errText(t, list.error)}</Note> : !list.data ? <P dim>{t('loading')}</P> : null}
        {top.length ? <Section title={t('ai.model.rec')}>{top.map(row)}</Section> : null}
        {rest.length ? <Section title={top.length ? t('ai.model.all') : undefined}>{rest.map(row)}</Section> : null}
        {list.data && !list.error && !top.length && !rest.length && (models.length || !list.data.manual) ? <P dim>{t('ai.model.none')}</P> : null}
        {canManual ? (manual === null
          ? <Section><Row label={t('ai.model.other')} chevron onPress={() => setManual(current)} /></Section>
          : <View style={{ gap: 8 }}><Field label={t('ai.model')} value={manual} onChange={setManual} autoFocus /><Btn kind="primary" label={t('ok')} disabled={!manual.trim()} onPress={() => done(manual.trim())} /></View>) : null}
      </ScrollView>
    </Sheet>
  );
}
