// Ayarlar: hesaplar, görünüm, bildirimler, hazır yanıtlar, kurallar, engellenenler, AI, dil.
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '@kumru/ui/src/text';
import { AiPane } from './AiPane';
import { OAuthFlow, tOr } from './OAuthFlow';
import { PairPane } from './PairPane';
import type { PhoneKit } from './phone';
import { RulesPane } from './RulesPane';
import { SchoolPane } from './SchoolPane';
import { StoragePane } from './StoragePane';
import { GooglePhone, WizardScreen } from './WizardScreen';
import { Btn, Field, HapSel, Loading, Note, P, Provider, Row, Screen, Section, Toggle, errText, useConfirm, useK, useLoad, type ScreenProps } from './kit';
import { makeTheme, type StyleName } from './theme';
import { Avatar, Icon } from '@kumru/ui/src/ui';
import { ACCENT_NAMES, DENSITIES, STYLES, ThemeContext as UiTheme, card, defaultLook, radius, rowShape, space, type, type AccentName, type Look } from '@kumru/ui/src/theme';
import { SHORTCUTS } from '@kumru/ui/src/keys';
import { ago } from '@kumru/ui/src/format';
import { entryText, errLog } from '@kumru/ui/src/guard';
import { copyText } from '@kumru/ui/src/clipboard';

export interface SettingsProps extends ScreenProps {
  look?: Look;                                       // stil, vurgu, yoğunluk (bu cihazda saklanır, sunucuda değil)
  onLookChange?: (l: Look) => void;
  onSettingsChange?: (settings: any) => void;        // tema / dil kaydedilince ana uygulama yeniden boyasın
  themePref?: string;                                // uygulamanın uyguladığı tema (cihazda seçim yoksa 'auto' yerine açık)
  onThemePick?: (v: string) => void;                 // kullanıcı temayı bilerek seçti (cihazda işaretlenir)
  initialPage?: string;                              // doğrudan bir alt sayfada aç (kökün üstüne itilir; ör. 'ai')
  extra?: React.ReactNode;                           // kök sayfanın altına (telefon: "Bu telefon" bölümü); kit bileşenleriyle kurulur
  phone?: PhoneKit;                                  // yalnız telefon: Google girişi, ev sunucusu eşleştirme, OpenRouter
  keys?: boolean;                                    // donanım klavyesi kısayolları çalışıyor (iPad/masaüstü): listesi gösterilir
  /** Telefon: her sayfa yığında ayrı ekran olarak çizilir (id 'set-<sayfa>'; own: ekran kendi başlığını çizer). pop(id): o
   *  ekran kullanıcı tarafından kapatıldı (geri / kenardan kaydırma). Verilmezse yalnız en üstteki sayfa çizilir. */
  renderStack?: (pages: { id: string; node: React.ReactNode; own?: boolean }[], pop: (id: string) => void) => React.ReactNode;
}
type Page = string;   // 'root' | 'account:<id>' | 'reauth:<id>' | 'wizard' | 'look' | 'notify' | 'templates' | 'rules' | 'blocked' | 'ai' | 'lang' | 'advanced' | 'pair'

export function SettingsScreen(props: SettingsProps) {
  return <Provider {...props} native={!!props.renderStack && props.native}><Settings {...props} /></Provider>;
}

const PROVIDER: Record<string, string> = { openrouter: 'OpenRouter', anthropic: 'Anthropic', openai: 'OpenAI', ollama: 'Ollama', mock: 'Demo' };

function Settings({ onClose, look = defaultLook, onLookChange, onSettingsChange, initialPage = 'root', extra, phone, renderStack, keys, themePref, onThemePick }: SettingsProps) {
  const { api, t, theme, lang } = useK();
  const [stack, setStack] = useState<Page[]>(initialPage === 'root' ? ['root'] : ['root', initialPage]);
  const push = (p: Page) => setStack((s) => [...s, p]);
  const pop = () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
  const [cur, setCur] = useState<Look>(look);
  const setLook = (p: Partial<Look>) => { const n = { ...cur, ...p }; setCur(n); onLookChange?.(n); };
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
    if (page === 'rules') return <RulesPane back={pop} aiRules={!!(settings.ai_provider && settings.ai_enabled !== false && settings.ai_features?.rules)} />;
    if (page === 'storage') return <StoragePane back={pop} settings={settings} save={save} />;
    if (page === 'school') return <SchoolPane back={pop} settings={settings} save={save} />;
    if (page === 'ai') return <AiPane back={pop} settings={settings} save={save} phone={phone} />;
    if (page === 'pair') return phone?.pair ? <PairPane back={pop} kit={phone.pair} name={phone.name} /> : null;
    if (page === 'templates') return <TemplatesPane back={pop} />;
    if (page === 'blocked') return <BlockedPane back={pop} settings={settings} save={save} />;
    if (page === 'reminders') return <RemindersPane back={pop} />;
    if (page === 'look') return sub(t('set.look'), (
      <>
        <Section title={t('set.preview')}><LookPreview look={cur} /></Section>
        {/* Seçim listesi (iOS Ayarlar düzeni): tek dokunuş, işaret seçilende. */}
        {/* Tema: Açık / Koyu / Sistem hap seçici (Iconly Quick Settings), siyah gösterge seçime kayar. */}
        <View style={{ gap: space.s }}>
          <Text accessibilityRole="header" style={{ ...type.title3, color: theme.colors.text, paddingHorizontal: space.xs }}>{t('set.theme')}</Text>
          <HapSel label={t('set.theme')} value={(themePref || settings.theme || 'auto') as 'auto' | 'light' | 'dark'} onChange={(v) => { onThemePick?.(v); save({ theme: v }); }}
            options={[['light', t('set.light')], ['dark', t('set.dark')], ['auto', t('set.auto')]]} />
        </View>
        <Section title={t('set.style')} hint={t('set.style.dev')}>
          {STYLES.map((k) => <Row key={k} label={t(`style.${k}`)} sub={t(`style.${k}.h`)} selected={cur.style === k} left={<Swatch name={k} accent={cur.accent} />} onPress={() => setLook({ style: k })} />)}
        </Section>
        <Section title={t('set.accent')} hint={t('set.accent.h')}><AccentGrid look={cur} onChange={(accent) => setLook({ accent })} /></Section>
        <Section title={t('set.density')}>
          {DENSITIES.map((k) => <Row key={k} label={t(`density.${k}`)} sub={t(`density.${k}.h`)} selected={cur.density === k} onPress={() => setLook({ density: k })} />)}
        </Section>
        {/* Simge seçenekleri ayrı işte (yerel modül gerekir); şimdilik yalnız mevcut simge. */}
        <Section hint={t('set.appicon.h')}><Row icon={['kumru', 'blue']} label={t('set.appicon')} value={t('set.appicon.v')} /></Section>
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
        <Section title={t('set.nscope')} hint={t('set.nscope.h')}>
          {/* 'vip' yalnız v0.7 motorda (vip_senders ayarı varsa). */}
          {['important', ...(settings.vip_senders ? ['vip'] : []), 'approved', 'school', 'all', 'off'].map((k) => <Row key={k} label={t(`nscope.${k}`)} selected={(settings.notify_scope || 'important') === k} onPress={() => save({ notify_scope: k })} />)}
        </Section>
        {settings.vip_senders ? <VipList list={settings.vip_senders} save={(l) => save({ vip_senders: l })} /> : null}
        <Section title={t('set.quiet')} hint={t('set.quiet.h')}>
          {[...new Set(['', '22:00-07:00', '23:00-07:00', '00:00-08:00', settings.quiet_hours || ''])].map((q) => (
            <Row key={q || 'off'} label={q || t('set.off')} selected={(settings.quiet_hours || '') === q} onPress={() => save({ quiet_hours: q, quiet_tz_offset: new Date().getTimezoneOffset() })} />))}
        </Section>
        <Section title={t('set.badge')} hint={t('set.badge.h')}>
          {['important', 'inbox', 'off'].map((k) => <Row key={k} label={t(`bscope.${k}`)} selected={(settings.badge_scope || 'important') === k} onPress={() => save({ badge_scope: k })} />)}
        </Section>
        <Section title={t('set.undo')} hint={t('set.undo.h')}>
          {[0, 5, 10, 20, 30, 60].map((n) => <Row key={n} label={n ? t('set.seconds', { n }) : t('set.off')} selected={settings.undo_send_seconds === n} onPress={() => save({ undo_send_seconds: n })} />)}
        </Section>
      </>));
    if (page === 'lang') return sub(t('set.language'), (
      <Section>
        {([['auto', t('set.auto')], ['tr', 'Türkçe'], ['en', 'English']] as const).map(([v, l]) => <Row key={v} label={l} selected={(settings.language || 'auto') === v} onPress={() => save({ language: v })} />)}
      </Section>));
    if (page === 'keys') return sub(t('help.title'), (
      <Section hint={t('help.h')}>
        {SHORTCUTS.map(([k, label]) => <Row key={k} label={t(label)} right={<Kbd k={k} />} />)}
      </Section>));
    if (page === 'advanced') return sub(t('set.advanced'), (
      <>
        <Section hint={t('set.rules.h')}>
          <Row icon={['rule', 'purple']} label={t('set.rules')} chevron onPress={() => push('rules')} />
          <Row icon={['block', 'gray']} label={t('set.blocked')} chevron onPress={() => push('blocked')} />
        </Section>
        <Section hint={t('set.reminders.h')}><Row icon={['bell', 'orange']} label={t('set.reminders')} chevron onPress={() => push('reminders')} /></Section>
        <Section hint={t('sch.h')}>
          <Row icon={['tag', 'orange']} label={t('sch.title')} value={settings.school_domains?.length ? String(settings.school_domains.length) : undefined} chevron onPress={() => push('school')} />
        </Section>
        <Section><Row icon={['download', 'blue']} label={t('st.title')} chevron onPress={() => push('storage')} /></Section>
        {phone?.pair ? <Section hint={t('pair.row.h')}><Row icon={['all', 'teal']} label={t('pair.t')} value={phone.pair.load() ? t('pair.on') : undefined} chevron onPress={() => push('pair')} /></Section> : null}
        <Section><Row icon={['alert', 'red']} label={t('errlog.title')} value={errLog().length ? String(errLog().length) : undefined} chevron onPress={() => push('errlog')} /></Section>
      </>));
    if (page === 'errlog') return sub(t('errlog.title'), (
      <Section hint={t('errlog.h')}>
        {errLog().length ? errLog().map((e) => <Row key={e.at + e.where + e.message} label={e.message} sub={`${new Date(e.at).toLocaleString(lang)} · ${e.where}\n${e.stack}`} />)
          : <Row label={t('errlog.empty')} />}
        {errLog().length ? <Btn label={t('errlog.copy')} onPress={() => { copyText(errLog().map(entryText).join('\n\n')); }} /> : null}
      </Section>), t('set.advanced'));

    // Kök: hesaplar (resimli), yapay zekâ, genel ayarlar, bu telefon, gelişmiş. Her satır bir alt sayfa (yığına itilir).
    const ai = settings.ai_enabled === false ? t('ai.off') : settings.ai_provider ? PROVIDER[settings.ai_provider] || settings.ai_provider : t('ai.off');
    return (
      <Screen title={t('settings')} large onBack={onClose} backLabel={t('back')}>
        <Section title={t('set.accounts')}>
          {/* Eşitleme durumu: güncelse "Son eşitleme: 2 dk önce", hatadaysa neden + Yeniden dene (POST /api/accounts/:id/sync). */}
          {accounts.map((a) => { const s = accStatus(t, a), bad = s.level === 'bad' || s.level === 'warn'; return (
            <Row key={a.id} left={<View><Avatar who={{ name: a.name || '', email: a.email }} size={36} /><View style={{ position: 'absolute', right: -2, bottom: -2 }}><Dot level={s.level} /></View></View>}
              label={a.name || a.email} sub={`${a.name ? `${a.email} · ` : ''}${providerName(a.provider)} · ${s.state === 'connected' && s.last ? t('sync.line', { when: ago(s.last) }) : s.text}`}
              right={bad ? <Btn small label={t('retry')} onPress={() => { api.post(`/api/accounts/${a.id}/sync`, {}).catch(() => {}).then(() => acc.reload()); }} /> : undefined}
              chevron onPress={() => push(`account:${a.id}`)} />); })}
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
          {keys ? <Row icon={['keyboard', 'gray']} label={t('help.title')} chevron onPress={() => push('keys')} /> : null}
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
function Kbd({ k }: { k: string }) {
  const { theme: th } = useK();
  return <Text style={{ ...type.body, color: th.colors.text2, fontWeight: '600', fontFamily: 'monospace', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, backgroundColor: th.colors.surface2, overflow: 'hidden' }}>{k}</Text>;
}
function Dot({ level }: { level: string }) {
  const { theme: th } = useK();
  const c = level === 'ok' ? th.colors.okFill : level === 'sync' ? th.colors.text3 : level === 'warn' ? th.colors.warn : th.colors.danger;
  return <View accessibilityElementsHidden style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c }} />;
}
function Swatch({ name, accent }: { name: StyleName; accent: AccentName }) {
  const { theme: th } = useK();
  const c = makeTheme(th.mode, name, accent).colors;
  return <View accessibilityElementsHidden style={{ flexDirection: 'row', gap: 4 }}>{[c.accentFill, c.bg, c.text].map((x, i) => <View key={i} style={{ width: 16, height: 16, borderRadius: name === 'keskin' ? 3 : 8, backgroundColor: x, borderWidth: 0.5, borderColor: th.colors.lineStrong }} />)}</View>;
}

// Görünüm önizlemesi: seçili stil + vurgu + yoğunlukla küçük bir gelen kutusu (MailList satırının sade bir kopyası).
const lookColors = (mode: 'light' | 'dark', l: Look) => makeTheme(mode, l.style, l.accent).colors;
function LookPreview({ look }: { look: Look }) {
  const { theme: th, t } = useK();
  const c = lookColors(th.mode, look), sh = rowShape(look);
  const rows = [
    { name: t('look.demo.n1'), email: 'deniz@example.com', s: t('look.demo.s1'), p: t('look.demo.p1'), time: '09:41', unread: true },
    { name: t('look.demo.n2'), email: 'takip@kargo.example.org', s: t('look.demo.s2'), p: t('look.demo.p2'), time: t('look.demo.t2'), unread: false },
  ];
  return (
    <UiTheme.Provider value={{ c, dark: th.mode === 'dark', look }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ paddingTop: 12 }}>
        <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 8 }}>
          {['important', 'other'].map((k, i) => (
            <View key={k} style={{ minHeight: 32, justifyContent: 'center', paddingHorizontal: space.l, borderRadius: sh.chip, backgroundColor: i ? c.surface2 : c.ink }}>
              <Text style={{ ...type.sub, fontWeight: '600', color: i ? c.text : c.onInk }}>{t(`cat.${k}`)}</Text>
            </View>))}
        </View>
        {rows.map((r, i) => (
          <View key={i}>
            {i ? <View style={{ height: 0.5, backgroundColor: c.line, marginLeft: sh.avatar + 36 }} /> : null}
            <View style={{ flexDirection: 'row', gap: 8, paddingVertical: sh.padV, paddingLeft: 4, paddingRight: 16 }}>
              <View style={{ width: 16, alignItems: 'center', paddingTop: 15 }}>{r.unread ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.accentFill }} /> : null}</View>
              <Avatar who={{ name: r.name, email: r.email }} size={sh.avatar} />
              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text numberOfLines={1} style={{ ...type.body, flex: 1, fontWeight: r.unread ? '700' : '500', color: c.text }}>{r.name}</Text>
                  <Text style={{ ...type.body, color: r.unread ? c.accent : c.text3, fontWeight: r.unread ? '600' : '400' }}>{r.time}</Text>
                </View>
                <Text numberOfLines={1} style={{ ...type.body, fontWeight: r.unread ? '600' : '400', color: c.text }}>{r.s}</Text>
                <Text numberOfLines={sh.lines} style={{ ...type.body, color: c.text3 }}>{r.p}</Text>
              </View>
            </View>
          </View>))}
      </View>
    </UiTheme.Provider>
  );
}
// Vurgu rengi: 4x2 ızgara, her renk adıyla (yalnız renkle seçim yapılmasın); seçilende halka + işaret.
function AccentGrid({ look, onChange }: { look: Look; onChange: (a: AccentName) => void }) {
  const { theme: th, t } = useK();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t('set.accent')} style={{ flexDirection: 'row', flexWrap: 'wrap', paddingVertical: 8 }}>
      {ACCENT_NAMES.map((a) => {
        const c = makeTheme(th.mode, look.style, a).colors, on = look.accent === a;
        return (
          <Pressable key={a} accessibilityRole="radio" accessibilityLabel={t(`accent.${a}`)} aria-checked={on} onPress={() => onChange(a)}
            style={({ pressed }) => ({ width: '25%', minHeight: 72, alignItems: 'center', justifyContent: 'center', gap: 4, opacity: pressed ? 0.6 : 1 })}>
            <View style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: on ? c.accentFill : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              {/* "Stile göre" içi boş halka: Sade'de Mavi ile aynı renk, ikisi karışmasın. */}
              <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', ...(a === 'auto' ? { borderWidth: 3, borderColor: c.accentFill } : { backgroundColor: c.accentFill }) }}>
                {on ? <Icon name="check" size={16} color={a === 'auto' ? c.accent : c.onAccent} /> : null}
              </View>
            </View>
            <Text numberOfLines={1} style={{ ...type.foot, color: on ? th.colors.text : th.colors.text3, fontWeight: on ? '600' : '400' }}>{t(`accent.${a}`)}</Text>
          </Pressable>);
      })}
    </View>
  );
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
        <Text style={{ ...type.foot, color: th.colors.text3,  }}>{a.imap?.host || ''} · {a.provider}</Text>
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
        {msg ? <Text accessibilityLiveRegion="polite" style={{ ...type.body, color: msg.ok ? th.colors.ok : th.colors.danger,  }}>{msg.text}</Text> : null}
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

/** Bekleyen "yanıt gelmezse hatırlat"lar (API.md §17.6): konu, ne zaman; Vazgeç hatırlatmayı siler. */
function RemindersPane({ back }: { back: () => void }) {
  const { api, t, lang } = useK();
  const { data, error, reload } = useLoad(() => api.get('/api/reminders'));
  const [err, setErr] = useState<any>(null);
  const when = (ms: number) => { try { return new Date(ms).toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
  return (
    <Screen title={t('set.reminders')} onBack={back} backLabel={t('set.advanced')}>
      {err || error ? <Note kind="bad">{errText(t, err || error)}</Note> : null}
      {!data && !error ? <Loading /> : data?.reminders?.length ? (
        <Section hint={t('set.reminders.h')}>
          {data.reminders.map((r: any) => (
            <Row key={r.id} label={r.subject || t('nosubject')} sub={t('set.reminders.due', { when: when(r.due_at) })}
              right={<Btn small label={t('remind.cancel')} onPress={async () => { try { await api.del(`/api/reminders/${r.id}`); setErr(null); reload(); } catch (x) { setErr(x); } }} />} />
          ))}
        </Section>) : data ? <Note>{t('set.reminders.none')}</Note> : null}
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

/** Önemli kişiler (vip_senders, API.md §12 v0.7): adres ekle / çıkar; motor tam listeyi yazar. */
function VipList({ list, save }: { list: string[]; save: (l: string[]) => void }) {
  const { t } = useK();
  const [add, setAdd] = useState('');
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(add.trim());
  return (
    <>
      <Section title={t('set.vips')} hint={t('set.vips.h')}>
        {list.length ? list.map((e) => <Row key={e} label={e} left={<Avatar who={{ name: '', email: e }} size={32} />}
          right={<Btn small kind="danger" label={t('set.vips.remove')} onPress={() => save(list.filter((x) => x !== e))} />} />)
          : <Row label={t('set.vips.none')} />}
      </Section>
      <View style={{ flexDirection: 'row', gap: space.s, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}><Field label={t('set.vips.add')} value={add} onChange={setAdd} keyboard="email-address" placeholder="ad@example.com" /></View>
        <Btn kind="primary" label={t('compose.suggest.pick')} disabled={!ok} onPress={() => { save([...new Set([...list, add.trim().toLowerCase()])]); setAdd(''); }} />
      </View>
    </>
  );
}
