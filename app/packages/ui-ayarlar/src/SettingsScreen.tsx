// Ayarlar: hesaplar, görünüm, bildirimler, hazır yanıtlar, kurallar, engellenenler, AI, dil.
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { AiPane } from './AiPane';
import { OAuthFlow, tOr } from './OAuthFlow';
import { PairPane } from './PairPane';
import type { PhoneKit } from './phone';
import { RulesPane } from './RulesPane';
import { GooglePhone, WizardScreen } from './WizardScreen';
import { Btn, Field, Loading, Note, P, Provider, Row, Screen, Section, Toggle, errText, useConfirm, useK, useLoad, type ScreenProps } from './kit';
import { makeTheme, type StyleName } from './theme';
import { Avatar } from '@kumru/ui/src/ui';

export interface SettingsProps extends ScreenProps {
  style?: StyleName;                                 // geçerli stil (bu cihazda saklanır, sunucuda değil)
  onStyleChange?: (s: StyleName) => void;
  onSettingsChange?: (settings: any) => void;        // tema / dil kaydedilince ana uygulama yeniden boyasın
  initialPage?: string;                              // doğrudan bir alt sayfada aç (kökün üstüne itilir; ör. 'ai')
  extra?: React.ReactNode;                           // kök sayfanın altına (telefon: "Bu telefon" bölümü); kit bileşenleriyle kurulur
  phone?: PhoneKit;                                  // yalnız telefon: Google girişi, ev sunucusu eşleştirme, OpenRouter
  /** Telefon: her sayfa yığında ayrı ekran olarak çizilir (id 'set-<sayfa>'; own: ekran kendi başlığını çizer). pop(id): o
   *  ekran kullanıcı tarafından kapatıldı (geri / kenardan kaydırma). Verilmezse yalnız en üstteki sayfa çizilir. */
  renderStack?: (pages: { id: string; node: React.ReactNode; own?: boolean }[], pop: (id: string) => void) => React.ReactNode;
}
type Page = string;   // 'root' | 'account:<id>' | 'reauth:<id>' | 'wizard' | 'look' | 'notify' | 'templates' | 'rules' | 'blocked' | 'ai' | 'lang' | 'advanced' | 'pair'

export function SettingsScreen(props: SettingsProps) {
  return <Provider {...props} native={!!props.renderStack && props.native}><Settings {...props} /></Provider>;
}

const PROVIDER: Record<string, string> = { openrouter: 'OpenRouter', anthropic: 'Anthropic', openai: 'OpenAI', ollama: 'Ollama', mock: 'Demo' };

function Settings({ onClose, style = 'sade', onStyleChange, onSettingsChange, initialPage = 'root', extra, phone, renderStack }: SettingsProps) {
  const { api, t, theme, lang } = useK();
  const [stack, setStack] = useState<Page[]>(initialPage === 'root' ? ['root'] : ['root', initialPage]);
  const push = (p: Page) => setStack((s) => [...s, p]);
  const pop = () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
  const [curStyle, setCurStyle] = useState<StyleName>(style);
  const st = useLoad(() => api.get('/api/settings'));
  const acc = useLoad(() => api.get('/api/accounts'));
  const [saveErr, setSaveErr] = useState<any>(null);
  const settings = st.data;
  // Kaydedilmeyen ayar ekranda değişmiş görünmesin: hata olursa sunucudaki değer yeniden okunur.
  const save = async (p: any) => {
    try { const s = await api.patch('/api/settings', p); setSaveErr(null); st.reload(); onSettingsChange?.(s); return true; }
    catch (e) { setSaveErr(e); st.reload(); return false; }
  };
  const back = () => { acc.reload(); pop(); };
  const wrap = (node: React.ReactNode) => renderStack ? renderStack([{ id: 'set-0-root', node }], () => {}) : node;
  if (st.error) return wrap(<Screen title={t('settings')} large onBack={onClose} backLabel={t('back')}><Note kind="bad">{errText(t, st.error)}</Note></Screen>);
  if (!settings || !acc.data) return wrap(<Screen title={t('settings')} large onBack={onClose} backLabel={t('back')}><Loading /></Screen>);
  const accounts: any[] = acc.data.accounts;
  const sub = (title: string, children: React.ReactNode, backLabel = t('settings')) => <Screen title={title} onBack={pop} backLabel={backLabel}>{saveErr ? <Note kind="bad">{errText(t, saveErr)}</Note> : null}{children}</Screen>;

  const pageNode = (page: Page): React.ReactNode => {
    const [kind, id] = page.split(':');
    if (kind === 'wizard') return <WizardScreen api={api} theme={theme} t={t} lang={lang} phone={phone} onClose={back} onAdded={acc.reload} />;
    if (kind === 'account' || kind === 'reauth') {
      const a = accounts.find((x) => String(x.id) === id);
      if (!a) { setTimeout(pop); return null; }
      return kind === 'reauth'
        ? <Screen title={`${t('oauth.reauth')}: ${a.email}`} onBack={pop} backLabel={t('back')}>
            {a.provider === 'gmail' && phone?.googleSignIn
              ? <GooglePhone signIn={phone.googleSignIn} accountId={a.id} onDone={back} />
              : <OAuthFlow kind={a.provider === 'gmail' ? 'google' : 'microsoft'} payload={{ account_id: a.id }} onBack={pop} onDone={back} />}
          </Screen>
        : <AccountPage a={a} back={back} reauth={() => push(`reauth:${a.id}`)} refresh={acc.reload} />;
    }
    if (page === 'rules') return <RulesPane back={pop} aiRules={!!(settings.ai_provider && settings.ai_features?.rules)} />;
    if (page === 'ai') return <AiPane back={pop} settings={settings} save={save} phone={phone} />;
    if (page === 'pair') return phone?.pair ? <PairPane back={pop} kit={phone.pair} name={phone.name} /> : null;
    if (page === 'templates') return <TemplatesPane back={pop} />;
    if (page === 'blocked') return <BlockedPane back={pop} settings={settings} save={save} />;
    if (page === 'look') return sub(t('set.look'), (
      <>
        {/* Seçim listesi (iOS Ayarlar düzeni): tek dokunuş, işaret seçilende. */}
        <Section title={t('set.theme')}>
          {([['auto', t('set.auto')], ['light', t('set.light')], ['dark', t('set.dark')]] as const).map(([v, l]) => <Row key={v} label={l} selected={(settings.theme || 'auto') === v} onPress={() => save({ theme: v })} />)}
        </Section>
        <Section title={t('set.style')} hint={t('set.style.h')}>
          {(['sade', 'canli', 'keskin'] as StyleName[]).map((k) => <Row key={k} label={t(`style.${k}`)} sub={t(`style.${k}.h`)} selected={curStyle === k} left={<Swatch name={k} />} onPress={() => { setCurStyle(k); onStyleChange?.(k); }} />)}
        </Section>
        <Section title={t('set.avatars')} hint={t('set.avatars.h')}>
          <Toggle label={t('set.avatar_contacts')} value={settings.avatar_contacts !== false} onChange={(v) => save({ avatar_contacts: v })} />
          <Toggle label={t('set.avatar_logos')} value={settings.avatar_logos !== false} onChange={(v) => save({ avatar_logos: v })} />
        </Section>
        <Section hint={t('set.images_auto.h')}>
          <Toggle label={t('set.images_auto')} value={!!settings.images_auto} onChange={(v) => save({ images_auto: v })} />
        </Section>
        {/* Şirket logosu gönderenin sitesine istek atar: bir kez söylenir, "Anladım" ile avatar_logos_notice yazılır (API.md). */}
        {settings.avatar_logos !== false && !settings.avatar_logos_notice ? (
          <Section><Note>{t('set.avatar_logos.notice')}</Note><Btn label={t('set.avatar_logos.ok')} onPress={() => save({ avatar_logos_notice: true })} /></Section>
        ) : null}
      </>));
    if (page === 'notify') return sub(t('set.notify'), (
      <>
        <Section hint={t('set.notify.h')}><Toggle label={t('set.notify')} value={!!settings.notify} onChange={(v) => save({ notify: v })} /></Section>
        <Section title={t('set.undo')} hint={t('set.undo.h')}>
          {[0, 5, 10, 20, 30, 60].map((n) => <Row key={n} label={n ? t('set.seconds', { n }) : t('set.off')} selected={settings.undo_send_seconds === n} onPress={() => save({ undo_send_seconds: n })} />)}
        </Section>
      </>));
    if (page === 'lang') return sub(t('set.language'), (
      <Section>
        {([['auto', t('set.auto')], ['tr', 'Türkçe'], ['en', 'English']] as const).map(([v, l]) => <Row key={v} label={l} selected={(settings.language || 'auto') === v} onPress={() => save({ language: v })} />)}
      </Section>));
    if (page === 'advanced') return sub(t('set.advanced'), (
      <>
        <Section hint={t('set.rules.h')}>
          <Row icon={['rule', 'purple']} label={t('set.rules')} chevron onPress={() => push('rules')} />
          <Row icon={['block', 'gray']} label={t('set.blocked')} chevron onPress={() => push('blocked')} />
        </Section>
        {phone?.pair ? <Section hint={t('pair.row.h')}><Row icon={['all', 'teal']} label={t('pair.t')} value={phone.pair.load() ? t('pair.on') : undefined} chevron onPress={() => push('pair')} /></Section> : null}
      </>));

    // Kök: hesaplar (resimli), yapay zekâ, genel ayarlar, bu telefon, gelişmiş. Her satır bir alt sayfa (yığına itilir).
    const ai = settings.ai_provider ? PROVIDER[settings.ai_provider] || settings.ai_provider : t('ai.off');
    return (
      <Screen title={t('settings')} large onBack={onClose} backLabel={t('back')}>
        <Section title={t('set.accounts')}>
          {accounts.map((a) => { const s = accStatus(t, a); return (
            <Row key={a.id} left={<View><Avatar who={{ name: a.name || '', email: a.email }} size={36} /><View style={{ position: 'absolute', right: -2, bottom: -2 }}><Dot level={s.level} /></View></View>}
              label={a.name || a.email} sub={`${a.name ? `${a.email} · ` : ''}${providerName(a.provider)} · ${s.text}`} chevron onPress={() => push(`account:${a.id}`)} />); })}
          <Row icon={['plus', 'blue']} label={t('acc.add')} chevron onPress={() => push('wizard')} />
        </Section>
        <Section hint={t('set.ai.h')}>
          <Row icon={['sparkles', 'indigo']} label={t('set.ai')} value={ai} chevron onPress={() => push('ai')} />
        </Section>
        <Section>
          <Row icon={['sun', 'blue']} label={t('set.look')} chevron onPress={() => push('look')} />
          <Row icon={['bell', 'red']} label={t('set.notify')} chevron onPress={() => push('notify')} />
          <Row icon={['draft', 'orange']} label={t('set.templates')} chevron onPress={() => push('templates')} />
          <Row icon={['globe', 'blue']} label={t('set.language')} value={settings.language === 'tr' ? 'Türkçe' : settings.language === 'en' ? 'English' : t('set.auto')} chevron onPress={() => push('lang')} />
        </Section>
        {extra}
        <Section hint={t('set.advanced.h')}>
          <Row icon={['settings', 'gray']} label={t('set.advanced')} chevron onPress={() => push('advanced')} />
        </Section>
      </Screen>
    );
  };

  if (!renderStack) return pageNode(stack[stack.length - 1]);
  // Sistem geri / kenardan kaydırma: o ekran ve üstündekiler kapanır.
  return renderStack(stack.map((p, i) => ({ id: `set-${i}-${p}`, own: p === 'wizard', node: pageNode(p) })),
    (id) => { const i = stack.findIndex((p, j) => `set-${j}-${p}` === id); if (i > 0) { acc.reload(); setStack(stack.slice(0, i)); } });
}

// Sağlayıcı kimliği -> kısa görünen ad (src/providers.js kimlikleri; bilinmeyen kimlik olduğu gibi).
const providerName = (p?: string) => ({ gmail: 'Gmail', outlook: 'Outlook.com', icloud: 'iCloud', fastmail: 'Fastmail', yahoo: 'Yahoo', other: 'IMAP' } as Record<string, string>)[p || ''] || p || '';

export function accStatus(t: (k: string) => string, a: any) {
  const st = a?.status || {}, state = st.state || 'connected', code = st.error?.code;
  const reauth = state === 'auth_error' && a?.auth === 'oauth';
  const fixKey = state === 'auth_error' ? 'auth_error' : state === 'offline' ? 'offline' : code === 'over_quota' || code === 'too_many_connections' ? code : state === 'error' ? 'error' : null;
  const level = state === 'connected' ? 'ok' : state === 'syncing' || state === 'connecting' ? 'sync' : state === 'offline' ? 'warn' : 'bad';
  return { state, level, reauth, text: reauth ? t('acc.st.reauth') : tOr(t, `acc.st.${state}`, state), fix: reauth ? t('acc.fix.reauth') : fixKey ? t(`acc.fix.${fixKey}`) : '', last: st.last_sync as number | null };
}
function Dot({ level }: { level: string }) {
  const { theme: th } = useK();
  const c = level === 'ok' ? th.colors.okFill : level === 'sync' ? th.colors.text3 : level === 'warn' ? th.colors.warn : th.colors.danger;
  return <View accessibilityElementsHidden style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c }} />;
}
function Swatch({ name }: { name: StyleName }) {
  const { theme: th } = useK();
  const c = makeTheme(th.mode, name).colors;
  return <View accessibilityElementsHidden style={{ flexDirection: 'row', gap: 4 }}>{[c.accentFill, c.bg, c.text].map((x, i) => <View key={i} style={{ width: 16, height: 16, borderRadius: name === 'keskin' ? 3 : 8, backgroundColor: x, borderWidth: 0.5, borderColor: th.colors.lineStrong }} />)}</View>;
}

function AccountPage({ a, back, reauth, refresh }: { a: any; back: () => void; reauth: () => void; refresh: () => void }) {
  const { api, t, lang, theme: th } = useK();
  const { ask, node } = useConfirm();
  const [name, setName] = useState(a.name || ''); const [sig, setSig] = useState(a.signature || '');
  const [pw, setPw] = useState(''); const [user, setUser] = useState(a.username || '');
  const [msg, setMsg] = useState<null | { ok: boolean; text: string }>(null);
  const s = accStatus(t, a);
  const provs = useLoad(() => (s.state === 'auth_error' ? api.get('/api/providers') : Promise.resolve(null)));
  const help = provs.data?.providers?.find((p: any) => p.id === a.provider);
  const steps: string[] = (s.state === 'auth_error' && !s.reauth && (help?.help?.[lang] || help?.help?.tr)) || [];
  const run = async (fn: () => Promise<any>, ok: string) => { try { await fn(); refresh(); setMsg({ ok: true, text: ok }); } catch (e) { setMsg({ ok: false, text: errText(t, e) }); } };
  const savePw = async () => {
    const body: any = {}, u = user.trim();
    if (pw) body.password = pw;
    if (u && u !== a.username) body.username = u;
    // Kullanıcı adı değişiyorsa şifre zorunlu: kayıtlı şifre başka bir kimlikle sunucuya gönderilmez.
    if (!body.password) return setMsg({ ok: false, text: t(body.username ? 'err.password_required' : 'acc.pw.need') });
    try { await api.patch(`/api/accounts/${a.id}`, body); setPw(''); refresh(); setMsg({ ok: true, text: t('acc.pw.done') }); }
    catch (e: any) {
      const bad = e?.code === 'connection_failed' ? [e.body?.imap, e.body?.smtp].find((x: any) => x && !x.ok) : null;
      setMsg({ ok: false, text: bad ? `${tOr(t, `conn.${bad.code}`, bad.message || '')}. ${tOr(t, `conn.${bad.code}.fix`, '')}` : errText(t, e) });
    }
  };
  return (
    <View style={{ flex: 1 }}>
      <Screen title={a.email} onBack={back} backLabel={t('set.accounts')}>
        <Note kind={s.level === 'ok' || s.level === 'sync' ? 'info' : s.level === 'warn' ? 'warn' : 'bad'} title={s.text}>
          <View style={{ gap: 4 }}>
            {s.fix ? <P size={15}>{s.fix}</P> : null}
            {s.last ? <P dim size={13}>{t('acc.last', { when: new Date(s.last).toLocaleString(lang) })}</P> : null}
            {steps.map((x, i) => <P key={i} size={14}>{i + 1}. {x}</P>)}
          </View>
        </Note>
        <Text style={{ color: th.colors.text3, fontSize: 13 }}>{a.imap?.host || ''} · {a.provider}</Text>
        {a.auth === 'oauth'
          ? (s.state === 'auth_error' ? <Btn kind="primary" label={t('oauth.reauth')} onPress={reauth} /> : <P dim size={14}>{t('oauth.acc.note')}</P>)
          : (
            <Section title={t('acc.pw')}>
              <View style={{ padding: 12, gap: 12 }}>
                <Field label={t('acc.pw.new')} hint={t('acc.pw.h')} value={pw} onChange={setPw} secure />
                <Field label={t('wiz.username')} hint={t('acc.pw.user.h')} value={user} onChange={setUser} />
                <Btn small label={t('acc.pw.go')} onPress={savePw} />
              </View>
            </Section>)}
        <Field label={t('acc.name')} value={name} onChange={setName} />
        <Field label={t('acc.signature')} hint={t('acc.signature.h')} value={sig} onChange={setSig} multiline />
        {msg ? <Text accessibilityLiveRegion="polite" style={{ color: msg.ok ? th.colors.ok : th.colors.danger, fontSize: 15 }}>{msg.text}</Text> : null}
        <Btn kind="primary" label={t('save')} onPress={() => run(() => api.patch(`/api/accounts/${a.id}`, { name, signature: sig }), t('saved'))} />
        <Btn label={t('acc.sync')} onPress={() => run(() => api.post(`/api/accounts/${a.id}/sync`, {}), t('acc.syncing'))} />
        <Btn kind="danger" label={t('acc.remove')} onPress={async () => {
          if (!await ask({ title: t('acc.remove'), text: t('acc.remove.q', { email: a.email }), ok: t('acc.remove'), danger: true })) return;
          try { await api.del(`/api/accounts/${a.id}`); back(); } catch (e) { setMsg({ ok: false, text: errText(t, e) }); }
        }} />
      </Screen>
      {node}
    </View>
  );
}

function BlockedPane({ back, settings, save }: { back: () => void; settings: any; save: (p: any) => Promise<boolean> }) {
  const { api, t } = useK();
  const { data, error, reload } = useLoad(() => api.get('/api/screener'));
  const [err, setErr] = useState<any>(null);
  return (
    <Screen title={t('set.blocked')} onBack={back} backLabel={t('settings')}>
      <Section hint={t('set.screener.h')}><Toggle label={t('set.screener')} value={!!settings.screener} onChange={(v) => save({ screener: v, screener_asked: true })} /></Section>
      {err || error ? <Note kind="bad">{errText(t, err || error)}</Note> : null}
      {!data && !error ? <Loading /> : data?.blocked?.length ? (
        <Section title={t('set.blocked')}>
          {data.blocked.map((e: string) => <Row key={e} label={e} right={<Btn small label={t('set.unblock')} onPress={async () => { try { await api.post('/api/screener', { email: e, decision: 'accept' }); reload(); } catch (x) { setErr(x); } }} />} />)}
        </Section>) : data ? <P dim>—</P> : null}
    </Screen>
  );
}

function TemplatesPane({ back }: { back: () => void }) {
  const { api, t } = useK();
  const { ask, node } = useConfirm();
  const { data, error, reload } = useLoad(() => api.get('/api/templates'));
  const [edit, setEdit] = useState<null | 'new' | any>(null);
  const [name, setName] = useState(''); const [subject, setSubject] = useState(''); const [text, setText] = useState('');
  const [err, setErr] = useState<any>(null);
  const open = (tp: any) => { setName(tp?.name || ''); setSubject(tp?.subject || ''); setText(tp?.text || ''); setErr(null); setEdit(tp || 'new'); };
  if (edit) {
    const tp = edit === 'new' ? null : edit;
    return (
      <View style={{ flex: 1 }}>
        <Screen sub title={t(tp ? 'tpl.edit' : 'tpl.new')} onBack={() => setEdit(null)} backLabel={t('set.templates')}>
          <Field label={t('tpl.name')} value={name} onChange={setName} />
          <Field label={t('tpl.subject')} hint={t('tpl.subject.h')} value={subject} onChange={setSubject} />
          <Field label={t('tpl.text')} value={text} onChange={setText} multiline />
          {err ? <Note kind="bad">{errText(t, err)}</Note> : null}
          <Btn kind="primary" label={t('save')} disabled={!name.trim()} onPress={async () => {
            const b = { name: name.trim(), subject, text };
            try { if (tp) await api.patch(`/api/templates/${tp.id}`, b); else await api.post('/api/templates', b); setEdit(null); reload(); } catch (e) { setErr(e); }
          }} />
          {tp ? <Btn kind="danger" label={t('delete')} onPress={async () => {
            if (!await ask({ title: t('tpl.del'), text: t('tpl.del.q', { name: tp.name }), ok: t('delete'), danger: true })) return;
            try { await api.del(`/api/templates/${tp.id}`); setEdit(null); reload(); } catch (e) { setErr(e); }
          }} /> : null}
        </Screen>
        {node}
      </View>
    );
  }
  return (
    <Screen title={t('set.templates')} onBack={back} backLabel={t('settings')}>
      <P dim size={14}>{t('tpl.intro')}</P>
      {error ? <Note kind="bad">{errText(t, error)}</Note> : !data ? <Loading /> : data.templates.length ? (
        <Section>{data.templates.map((tp: any) => <Row key={tp.id} label={tp.name} sub={String(tp.text || '').trim().replace(/\s+/g, ' ').slice(0, 80)} chevron onPress={() => open(tp)} />)}</Section>
      ) : <Note>{t('tpl.none')}</Note>}
      <Btn kind="primary" label={t('tpl.new')} onPress={() => open(null)} />
    </Screen>
  );
}
