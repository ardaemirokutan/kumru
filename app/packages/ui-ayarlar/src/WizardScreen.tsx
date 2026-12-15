// Hesap ekleme sihirbazı: sağlayıcı seç -> uygulama şifresi / OAuth / elle IMAP+SMTP -> bitti.
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@kumru/ui/src/text';
import { type } from '@kumru/ui/src/theme';
import { SchoolSuggest } from './SchoolPane';
import { Appear } from '@kumru/ui/src/motion';
import { OAuthFlow, tOr } from './OAuthFlow';
import type { PhoneKit } from './phone';
import { Btn, Field, Loading, Note, P, Provider, Row, Screen, Section, Seg, Steps, errText, openUrl, useK, type ScreenProps } from './kit';

const AV: Record<string, string> = { gmail: '#c5221f', icloud: '#0064e6', fastmail: '#1e3a8a', yahoo: '#6d28d9', outlook: '#0f6cbd', microsoft365: '#c43e1c' };
const SEC: ['tls' | 'starttls' | 'none', string][] = [['tls', 'TLS'], ['starttls', 'STARTTLS'], ['none', 'none']];
type Prov = { id: string; name: string; imap: any; smtp: any; help_url?: string | null; help?: { tr?: string[]; en?: string[] }; oauth?: 'microsoft' | 'google'; oauth_only?: boolean };
type Step = { s: 'pick' } | { s: 'creds'; p: Prov } | { s: 'ms'; p: Prov } | { s: 'flow'; p: Prov; kind: 'microsoft' | 'google'; payload: any } | { s: 'screener' } | { s: 'done' };

export function WizardScreen(props: ScreenProps & { first?: boolean; onAdded?: () => void; phone?: PhoneKit }) {
  return <Provider {...props}><Wizard first={props.first} onClose={props.onClose} onAdded={props.onAdded} phone={props.phone} /></Provider>;
}

function Avatar({ p }: { p: Prov }) {
  const { theme: th } = useK();
  return <View accessibilityElementsHidden style={{ width: 36, height: 36, borderRadius: th.style === 'sade' ? 18 : th.style === 'canli' ? 13 : 6, backgroundColor: AV[p.id] || '#5b5b63', alignItems: 'center', justifyContent: 'center' }}><Text style={{ ...type.body, color: '#fff', fontWeight: '700',  }}>{p.id === 'other' ? '@' : p.name[0]}</Text></View>;
}

function Wizard({ first, onClose, onAdded, phone }: { first?: boolean; onClose?: () => void; onAdded?: () => void; phone?: PhoneKit }) {
  const { api, t, lang } = useK();
  const [step, setStep] = useState<Step>({ s: 'pick' });
  const [data, setData] = useState<{ providers: Prov[]; oa: any; demo: boolean; screenerAsked: boolean } | null>(null);
  const [err, setErr] = useState<any>(null);
  useEffect(() => {
    // OAuth durumu isteğin geldiği adrese göre değişir: sihirbaz her açılışta yeniden sorar.
    Promise.all([api.get('/api/providers'), api.get('/api/oauth/status').catch(() => null), api.get('/api/session').catch(() => ({})), api.get('/api/settings').catch(() => ({}))])
      .then(([p, oa, se, st]) => setData({ providers: p.providers, oa, demo: !!se.demo, screenerAsked: !!st.screener_asked }), setErr);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const title = t(first ? 'wiz.welcome' : 'acc.add');
  const back = () => setStep({ s: 'pick' });
  const added = () => { onAdded?.(); setStep(data?.screenerAsked ? { s: 'done' } : { s: 'screener' }); };

  if (err) return <Screen title={title} onBack={onClose} backLabel={t('back')}><Note kind="bad">{errText(t, err)}</Note></Screen>;
  if (!data) return <Screen title={title} onBack={onClose} backLabel={t('back')}><Loading /></Screen>;
  const { providers, oa, demo } = data;
  const L = lang;
  const helpOf = (p: Prov) => p.help?.[L] || p.help?.tr || [];
  // Adım değişince yeni adım sağdan girer (telefonda; masaüstünde düz). key: adım + sağlayıcı.
  const body = (() => {

  if (step.s === 'pick') {
    return (
      <Screen title={title} onBack={first ? undefined : onClose} backLabel={t('back')}>
        {first ? <P>{t('wiz.lead')}</P> : null}
        <Section>
          {providers.map((p) => (
            <Row key={p.id} label={p.id === 'other' ? t('wiz.other') : p.name} sub={p.imap ? p.imap.host : t('wiz.other.h')} chevron left={<Avatar p={p} />}
              onPress={() => setStep(p.oauth_only ? { s: 'ms', p } : { s: 'creds', p })} />
          ))}
        </Section>
      </Screen>
    );
  }
  if (step.s === 'ms') return <MsEmail p={step.p} oa={oa} help={helpOf(step.p)} back={back} go={(payload) => setStep({ s: 'flow', p: step.p, kind: 'microsoft', payload })} />;
  if (step.s === 'flow') {
    const { p, kind, payload } = step;
    return (
      <Screen title={title}>
        <OAuthFlow kind={kind} payload={payload} help={helpOf(p)} helpUrl={p.help_url} onBack={() => setStep(p.oauth_only ? { s: 'ms', p } : { s: 'creds', p })} onDone={added} />
      </Screen>
    );
  }
  if (step.s === 'creds') return <Creds p={step.p} help={helpOf(step.p)} oa={oa} demo={demo} back={back} onAdded={added} phone={phone} startGoogle={(payload) => setStep({ s: 'flow', p: step.p, kind: 'google', payload })} />;
  if (step.s === 'screener') {
    const set = async (v: boolean) => { try { await api.patch('/api/settings', { screener: v, screener_asked: true }); } catch { /* sonraki ekran yine de açılır */ } setStep({ s: 'done' }); };
    return (
      <Screen title={t('wiz.screener.t')}>
        <P>{t('wiz.screener.d')}</P>
        <Btn kind="primary" label={t('wiz.screener.on')} onPress={() => set(true)} />
        <Btn label={t('wiz.screener.off')} onPress={() => set(false)} />
      </Screen>
    );
  }
  return (
    <Screen title={t('wiz.done.t')}>
      <P>{t('wiz.done.d')}</P>
      <Note title={t('sync.first.t')}>{t('sync.first.d')}</Note>
      <SchoolSuggest />
      <Btn kind="primary" label={t('wiz.done.go')} onPress={() => onClose?.()} />
    </Screen>
  );
  })();
  return <Appear key={`${step.s}-${'p' in step ? step.p.id : ''}`} from="right" style={{ flex: 1 }}>{body}</Appear>;
}

function MsEmail({ p, oa, help, back, go }: { p: Prov; oa: any; help: string[]; back: () => void; go: (payload: any) => void }) {
  const { t, theme: th } = useK();
  const [email, setEmail] = useState(''); const [name, setName] = useState('');
  const st = oa?.microsoft;
  return (
    <Screen title={p.name} onBack={back} backLabel={t('back')}>
      {!st?.available ? <Unavailable kind="microsoft" st={st} /> : (
        <>
          <Text style={{ ...type.body, color: th.colors.text,  }}>{t('oauth.ms.lead')}</Text>
          <Field label={t('wiz.email')} value={email} onChange={setEmail} keyboard="email-address" placeholder="ad@outlook.com" autoFocus />
          <Field label={t('wiz.name')} hint={t('wiz.name.h')} value={name} onChange={setName} />
          <Btn kind="primary" label={t('oauth.ms.go')} disabled={!/.+@.+/.test(email.trim())} onPress={() => go({ provider: p.id, email: email.trim(), name: name.trim() || undefined })} />
          <Section title={t('oauth.ms.help')}><View style={{ padding: 16, gap: 8 }}><Steps items={help} />{p.help_url ? <Btn small label={t('wiz.help.link')} onPress={() => openUrl(p.help_url)} /> : null}</View></Section>
          <Text style={{ ...type.foot, color: th.colors.text3,  }}>{t('oauth.safe')}</Text>
        </>
      )}
    </Screen>
  );
}

// Giriş kullanılamıyorsa dürüst açıklama + ne yapmalı (kimlik girilmemiş, demo, yerel adres değil).
export function Unavailable({ kind, st }: { kind: 'microsoft' | 'google'; st: any }) {
  const { t, lang, theme: th } = useK();
  const reason = st?.reason || 'unknown', steps: string[] = st?.setup?.[lang] || st?.setup?.tr || [];
  if (reason !== 'no_client_id') return <Note kind="warn">{tOr(t, `oauth.why.${reason}`, st?.message || t('oauth.why.unknown'))}</Note>;
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ ...type.title2, color: th.colors.text, fontWeight: '700' }}>{t('oauth.need.t')}</Text>
      <Text style={{ ...type.body, color: th.colors.text,  }}>{t('oauth.need.d', { name: kind === 'microsoft' ? 'Microsoft' : 'Google' })}</Text>
      <Text style={{ ...type.sub, color: th.colors.text3,  }}>{t(`oauth.need.${kind}`)}</Text>
      {steps.length ? <Steps items={steps} /> : null}
      {/^https:\/\//.test(st?.setup?.url || '') ? <Btn small label={t('oauth.need.doc')} onPress={() => openUrl(st.setup.url)} /> : null}
    </View>
  );
}

function Creds({ p, help, oa, demo, back, onAdded, startGoogle, phone }: { p: Prov; help: string[]; oa: any; demo: boolean; back: () => void; onAdded: () => void; startGoogle: (payload: any) => void; phone?: PhoneKit }) {
  const { api, t, theme: th } = useK();
  const other = p.id === 'other', gmail = p.id === 'gmail';
  const [f, setF] = useState({ email: '', password: '', name: '', username: '' });
  const [imap, setImap] = useState({ host: '', port: '993', security: 'tls' as string });
  const [smtp, setSmtp] = useState({ host: '', port: '465', security: 'tls' as string });
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<any>(null);
  const [showHelp, setShowHelp] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF((o) => ({ ...o, [k]: v }));
  const g = oa?.google;

  const submit = async () => {
    setBusy(true); setFail(null);
    const b: any = { provider: p.id, email: f.email.trim(), password: f.password, name: f.name.trim() || undefined };
    if (other) {
      const pack = (o: typeof imap) => ({ host: o.host.trim(), port: Number(o.port), security: o.security });
      b.imap = pack(imap); b.smtp = pack(smtp); if (f.username.trim()) b.username = f.username.trim();
    }
    try { await api.post('/api/accounts', b); onAdded(); } catch (e: any) { setFail(e); setBusy(false); if (e?.body?.imap?.code === 'auth_failed') setShowHelp(true); }
  };
  const problem = (label: string, r: any) => (r && !r.ok ? (
    <Note key={label} kind="bad" title={`${label}: ${tOr(t, `conn.${r.code}`, r.message || '')}`}>
      <View style={{ gap: 4 }}>
        {tOr(t, `conn.${r.code}.fix`, '') ? <Text style={{ ...type.body, color: th.colors.text,  }}>{tOr(t, `conn.${r.code}.fix`, '')}</Text> : null}
        {r.detail ? <Text selectable style={{ ...type.foot, color: th.colors.text3,  }}>{t('wiz.detail')}: {r.detail}</Text> : null}
      </View>
    </Note>) : null);
  const valid = /.+@.+/.test(f.email.trim()) && !!f.password && (!other || (imap.host.trim() && smtp.host.trim() && Number(imap.port) > 0 && Number(smtp.port) > 0));
  const srv = (title: string, v: typeof imap, setV: (x: typeof imap) => void, kind: string) => (
    <Section title={title}>
      <View style={{ padding: 12, gap: 12 }}>
        <Field label={t('wiz.host')} value={v.host} onChange={(x) => setV({ ...v, host: x })} placeholder={`${kind}.example.com`} />
        <Field label={t('wiz.port')} value={v.port} onChange={(x) => setV({ ...v, port: x.replace(/\D/g, '') })} keyboard="numeric" />
        <Seg label={t('wiz.security')} value={v.security as any} options={SEC} onChange={(x) => setV({ ...v, security: x })} />
      </View>
    </Section>);
  return (
    <Screen title={other ? t('wiz.other') : p.name} onBack={back} backLabel={t('back')}>
      {gmail && phone?.googleSignIn && !demo ? <GooglePhone signIn={phone.googleSignIn} onDone={onAdded} /> : null}
      <Section>
        <Row label={t(other ? 'wiz.help.other' : 'wiz.help', { name: p.name })} onPress={() => setShowHelp((v) => !v)} right={<Text style={{ ...type.title3, color: th.colors.accent,  }}>{showHelp ? '▴' : '▾'}</Text>} />
        {showHelp ? <View style={{ padding: 16, gap: 10 }}>
          {gmail ? <Note kind="warn">{t('wiz.gmail.2fa')}</Note> : null}
          <Steps items={help} />
          {gmail ? <Btn small label={t('wiz.gmail.open')} onPress={() => openUrl('https://myaccount.google.com/apppasswords')} /> : null}
          {gmail ? <Text style={{ ...type.foot, color: th.colors.text3,  }}>{t('wiz.gmail.tip')}</Text> : null}
          {p.help_url ? <Btn small label={t('wiz.help.link')} onPress={() => openUrl(p.help_url)} /> : null}
          <Text style={{ ...type.foot, color: th.colors.text3,  }}>{t('wiz.help.safe')}</Text>
        </View> : null}
      </Section>
      <Field label={t('wiz.email')} value={f.email} onChange={set('email')} keyboard="email-address" placeholder="ad@example.com" />
      <Field label={t(other ? 'wiz.password.other' : 'wiz.password')} hint={t(other ? 'wiz.password.other.h' : 'wiz.password.h')} value={f.password} onChange={set('password')} secure />
      <Field label={t('wiz.name')} hint={t('wiz.name.h')} value={f.name} onChange={set('name')} />
      {other ? <>{srv(t('wiz.incoming'), imap, setImap, 'imap')}{srv(t('wiz.outgoing'), smtp, setSmtp, 'smtp')}<Field label={t('wiz.username')} hint={t('wiz.username.h')} value={f.username} onChange={set('username')} /></> : null}
      {demo ? <Note>{t('wiz.demo')}</Note> : null}
      {fail ? (fail.code === 'connection_failed' ? <View style={{ gap: 8 }}>{problem(t('wiz.incoming'), fail.body?.imap)}{problem(t('wiz.outgoing'), fail.body?.smtp)}</View> : <Note kind="bad">{errText(t, fail)}</Note>) : null}
      <Btn kind="primary" label={busy ? t('wiz.connecting') : t('wiz.connect')} busy={busy} disabled={!valid} onPress={submit} />
      {/* Google ile giriş ikincil seçenek: yalnız kullanılabilirken görünür; değilse nedeni kısaca yazılır. */}
      {p.oauth === 'google' && !phone?.googleSignIn && g && g.reason !== 'demo' ? (g.available
        ? <View style={{ gap: 8 }}><Text style={{ ...type.sub, color: th.colors.text3,  }}>{t('oauth.g.or')}</Text><Btn label={t('oauth.g.go')} disabled={!/.+@.+/.test(f.email.trim())} onPress={() => startGoogle({ email: f.email.trim(), name: f.name.trim() || undefined })} /></View>
        : <Text style={{ ...type.foot, color: th.colors.text3,  }}>{t('oauth.g.off')} {tOr(t, `oauth.why.${['no_client_id', 'not_loopback'].includes(g.reason) ? g.reason : 'unknown'}`, '')}</Text>) : null}
    </Screen>
  );
}

// Telefon: Google iOS istemcisiyle PKCE kodu sistem tarayıcısında alınır, motor değiştirir (docs/API.md OAuth §3b).
// account_id verilirse yeniden giriş (hesap silinmez).
export function GooglePhone({ signIn, onDone, accountId }: { signIn: NonNullable<PhoneKit['googleSignIn']>; onDone: () => void; accountId?: number }) {
  const { api, t, theme: th } = useK();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setErr(null);
    try {
      const c = await signIn();
      if (!c) return setBusy(false);   // kullanıcı vazgeçti
      const f = await api.post('/api/oauth/google/exchange', { ...c, ...(accountId ? { account_id: accountId } : {}) });
      if (f.state === 'done') { setBusy(false); return onDone(); }
      setErr(tOr(t, `oauth.err.${f.error?.code}`, f.error?.message || t('oauth.err.oauth_failed')));
    } catch (e: any) { setErr(tOr(t, `oauth.err.${e?.code}`, errText(t, e))); }
    setBusy(false);
  };
  return (
    <View style={{ gap: 8 }}>
      <Btn kind="primary" label={busy ? t('wiz.connecting') : t('oauth.g.go')} busy={busy} onPress={go} />
      {accountId ? null : <Text style={{ ...type.sub, color: th.colors.text3,  }}>{t('oauth.g.phone.or')}</Text>}
      {err ? <Note kind="bad">{err}</Note> : null}
    </View>
  );
}
