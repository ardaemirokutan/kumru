// Kurallar: liste, aç/kapat, düz dille (AI) ya da elle yeni kural, önizleme + onay. Kural metinleri düz metin basılır.
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '@kumru/ui/src/text';
import { type } from '@kumru/ui/src/theme';
import { Btn, Field, Loading, Note, P, Row, Screen, Section, Toggle, errText, useConfirm, useK, useLoad } from './kit';

const CATS = ['important', 'other', 'newsletter', 'notification', 'invoice'];
const ACTS = ['archive', 'mark_read', 'star'];
const MATCH: [string, string][] = [['from', 'rule.f.from'], ['from_domain', 'rule.f.domain'], ['to', 'rule.f.to'], ['subject_contains', 'rule.f.subject'], ['body_contains', 'rule.f.body']];

export function ruleText(t: (k: string, v?: any) => string, r: any) {
  const m = r.match || {};
  const key: Record<string, string> = { from: 'rule.m.from', from_domain: 'rule.m.domain', to: 'rule.m.to', subject_contains: 'rule.m.subject', body_contains: 'rule.m.body' };
  const conds = Object.keys(key).filter((k) => m[k]).map((k) => t(key[k], { v: m[k] })).join(` ${t('and')} `);
  const outs = [r.category ? t(`cat.${r.category}`) : null, ...ACTS.filter((a) => r.actions?.[a]).map((a) => t(`rule.a.${a}`))].filter(Boolean).join(', ');
  return `${conds} → ${outs}`;
}

export function RulesPane({ back, aiRules }: { back: () => void; aiRules: boolean }) {
  const { api, t } = useK();
  const [edit, setEdit] = useState<null | 'new' | any>(null);
  const { data, error, reload } = useLoad(() => api.get('/api/rules'));
  const [err, setErr] = useState<any>(null);
  if (edit) return <Editor rule={edit === 'new' ? null : edit} aiRules={aiRules} back={() => setEdit(null)} saved={() => { setEdit(null); reload(); }} />;
  const toggle = async (r: any, v: boolean) => { try { await api.patch(`/api/rules/${r.id}`, { enabled: v }); reload(); } catch (e) { setErr(e); } };
  return (
    <Screen title={t('set.rules')} onBack={back} backLabel={t('settings')}>
      <P dim size={14}>{t('set.rules.h')}</P>
      {err ? <Note kind="bad">{errText(t, err)}</Note> : null}
      {error ? <Note kind="bad">{errText(t, error)}</Note> : !data ? <Loading /> : data.rules.length ? (
        <Section>
          {data.rules.map((r: any) => (
            <Row key={r.id} label={r.description || ruleText(t, r)} sub={ruleText(t, r)} chevron onPress={() => setEdit(r)}
              right={<RuleSwitch label={t('rules.enabled', { name: r.description || '' })} value={r.enabled !== false} onChange={(v) => toggle(r, v)} />} />
          ))}
        </Section>) : <Note>{t('set.rules.none')}</Note>}
      <Btn kind="primary" label={t('rule.new')} onPress={() => setEdit('new')} />
    </Screen>
  );
}
function RuleSwitch(p: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  const { theme: th } = useK();
  return <Pressable accessibilityRole="switch" accessibilityLabel={p.label} accessibilityState={{ checked: p.value }} onPress={() => p.onChange(!p.value)}
    style={{ width: 51, height: 31, borderRadius: 16, padding: 2, backgroundColor: p.value ? th.colors.okFill : th.colors.fill2, justifyContent: 'center' }}>
    <View style={{ width: 27, height: 27, borderRadius: 14, backgroundColor: '#fff', alignSelf: p.value ? 'flex-end' : 'flex-start' }} />
  </Pressable>;
}

function Editor({ rule, aiRules, back, saved }: { rule: any | null; aiRules: boolean; back: () => void; saved: () => void }) {
  const { api, t, theme: th } = useK();
  const { ask, node } = useConfirm();
  const [m, setM] = useState<Record<string, string>>({ ...(rule?.match || {}) });
  const [cat, setCat] = useState<string>(rule ? rule.category || '' : 'invoice');
  const [acts, setActs] = useState<Record<string, boolean>>({ ...(rule?.actions || {}) });
  const [desc, setDesc] = useState(rule?.description || '');
  const [nl, setNl] = useState('');
  const [existing, setExisting] = useState(true);
  const [prev, setPrev] = useState<null | { count: number; samples: any[]; rule: any; description: string }>(null);
  const [err, setErr] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const stale = () => setPrev(null);
  const build = () => {
    const match: any = {}; for (const [k] of MATCH) if (m[k]?.trim()) match[k] = m[k].trim();
    const r: any = { match }; if (cat) r.category = cat;
    const a: any = {}; for (const k of ACTS) if (acts[k]) a[k] = true;
    if (Object.keys(a).length) r.actions = a;
    return r;
  };
  const fail = (e: any) => { setPrev(null); setErr(e?.code === 'bad_rule' ? { message: t('err.bad_rule') } : e); };
  const doPreview = async () => {
    setErr(null); const r = build();
    if (!r.category && !r.actions) return setErr({ message: t('rule.need') });
    setBusy(true);
    try { const p = await api.post('/api/rules/preview', { rule: r }); setPrev({ ...p, rule: r, description: desc.trim() || ruleText(t, r) }); } catch (e) { fail(e); }
    setBusy(false);
  };
  const fromAI = async () => {
    if (!nl.trim()) return; setErr(null); setBusy(true);
    try {
      const r = await api.post('/api/ai/rule', { text: nl.trim() });
      setM({ ...(r.rule.match || {}) }); setCat(r.rule.category || ''); setActs({ ...(r.rule.actions || {}) }); setDesc(r.description || '');
      setPrev({ ...r.preview, rule: r.rule, description: r.description });
    } catch (e) { fail(e); }
    setBusy(false);
  };
  const save = async () => {
    if (!prev) return; setBusy(true);
    const description = desc.trim() || prev.description;
    try {
      if (rule) await api.patch(`/api/rules/${rule.id}`, { description, rule: prev.rule });
      else await api.post('/api/rules', { rule: prev.rule, description, apply_existing: existing });
      saved();
    } catch (e) { fail(e); setBusy(false); }
  };
  const remove = async () => {
    if (!await ask({ title: t('rules.del'), text: t('rules.del.q', { name: rule.description || ruleText(t, rule) }), ok: t('delete'), danger: true })) return;
    try { await api.del(`/api/rules/${rule.id}`); saved(); } catch (e) { setErr(e); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Screen sub title={t(rule ? 'rule.edit' : 'rule.new')} onBack={back} backLabel={t('set.rules')}>
        {aiRules && !rule ? (
          <View style={{ gap: 8 }}>
            <Field label={t('rule.nl')} hint={t('rule.nl.hint')} value={nl} onChange={setNl} placeholder={t('rule.nl.ph')} />
            <Btn label={t('rule.preview')} onPress={fromAI} disabled={!nl.trim()} busy={busy} />
          </View>) : null}
        <Section title={t('rule.if')}>
          <View style={{ padding: 12, gap: 12 }}>
            {MATCH.map(([k, lk]) => <Field key={k} label={t(lk)} value={m[k] || ''} onChange={(v) => { setM({ ...m, [k]: v }); stale(); }} />)}
          </View>
        </Section>
        <Section title={t('rule.then')}>
          <Row label={t('rule.nocat')} selected={!cat} onPress={() => { setCat(''); stale(); }} />
          {CATS.map((c) => <Row key={c} label={t(`cat.${c}`)} selected={cat === c} onPress={() => { setCat(c); stale(); }} />)}
        </Section>
        <Section title={t('rule.f.acts')}>
          {ACTS.map((a) => <Toggle key={a} label={t(`rule.a.${a}`)} value={!!acts[a]} onChange={(v) => { setActs({ ...acts, [a]: v }); stale(); }} />)}
        </Section>
        <Field label={t('rule.desc')} value={desc} onChange={setDesc} placeholder={t('rule.desc.ph')} />
        <Btn label={t('rule.preview')} onPress={doPreview} busy={busy} />
        {err ? <Note kind="bad">{err.code ? errText(t, err) : err.message}</Note> : null}
        {prev ? (
          <View style={{ backgroundColor: th.colors.surface, borderRadius: th.radius.row, padding: 14, gap: 6 }} accessibilityLiveRegion="polite">
            <Text style={{ ...type.body, color: th.colors.text, fontWeight: '700',  }}>{ruleText(t, prev.rule)}</Text>
            <P size={15}>{t('rule.affects', { n: prev.count })}</P>
            {prev.samples.slice(0, 5).map((s, i) => <Text key={i} numberOfLines={1} style={{ ...type.sub, color: th.colors.text2,  }}>{s.from?.name || s.from?.email} · {s.subject}</Text>)}
            <P dim size={13}>{t(prev.rule.actions && Object.keys(prev.rule.actions).length ? 'rule.note.act' : 'rule.note')}</P>
          </View>) : null}
        {!rule ? <Toggle label={t('rule.existing')} value={existing} onChange={setExisting} /> : null}
        <Btn kind="primary" label={t('rule.save')} disabled={!prev} busy={busy} onPress={save} />
        {rule ? <Btn kind="danger" label={t('delete')} onPress={remove} /> : null}
      </Screen>
      {node}
    </View>
  );
}
