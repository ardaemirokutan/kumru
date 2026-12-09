// KumruApp: kök bileşen. Telefon (< 821 px): yığın (liste -> konuşma), kenar çubuğu çekmece.
// Orta (821-1180): liste + okuma, kenar çubuğu çekmece. Geniş (>= 1181): kenar çubuğu + liste + okuma (web/css/app.css kırılımları).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform as RNPlatform, Pressable, SafeAreaView, Text, TextInput, View, useColorScheme, useWindowDimensions } from 'react-native';
import { KumruClient, type Account, type Counts, type Folder, type Message, type Session, type Category } from './api';
import { setLang, t, errText } from './i18n';
import { colors, ThemeContext, size, hair } from './theme';
import { Icon, Toast, type ToastMsg } from './ui';
import { Sidebar } from './screens/Sidebar';
import { MailList, title } from './screens/MailList';
import { ThreadView } from './screens/Thread';
import { Compose, type ComposeReq } from './screens/Compose';

export type Platform = 'ios' | 'android' | 'windows' | 'macos';
export type KumruAppProps = { engine: { baseUrl: string; token?: string }; platform: Platform };
export type Route = { box: string; tab: Category; q: string; folderId?: number; accountId?: number };
export const CATS: Category[] = ['important', 'other', 'newsletter', 'notification', 'invoice'];

export function KumruApp({ engine, platform }: KumruAppProps) {
  const client = useMemo(() => new KumruClient(engine), [engine.baseUrl, engine.token]);
  const sys = useColorScheme();
  const { width } = useWindowDimensions();
  const layout = width >= 1181 ? 'wide' : width >= 821 ? 'mid' : 'phone';
  const phone = layout === 'phone';
  const touch = platform === 'ios' || platform === 'android';

  const [session, setSession] = useState<Session | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [themePref, setThemePref] = useState('auto');
  const [undoSec, setUndoSec] = useState(10);
  const [, setLangTick] = useState(0);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [counts, setCounts] = useState<Counts>({ inbox: {} });
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [route, setRoute] = useState<Route>({ box: 'inbox', tab: 'important', q: '' });
  const [openId, setOpenId] = useState<number | null>(null);
  const [compose, setCompose] = useState<ComposeReq | null>(null);
  const [settings, setSettings] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dark = themePref === 'dark' || (themePref !== 'light' && sys === 'dark');
  const theme = useMemo(() => ({ c: dark ? colors.dark : colors.light, dark }), [dark]);

  const show = useCallback((text: string, action?: ToastMsg['action'], ms = 5000) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ text, action, id: Date.now() });
    toastTimer.current = setTimeout(() => setToast(null), ms);
  }, []);
  const notify = useCallback((s: string) => show(s), [show]);

  const refreshMeta = useCallback(async () => {
    const [f, a] = await Promise.all([client.folders(), client.accounts()]);
    setFolders(f.folders); setCounts(f.counts); setAccounts(a.accounts);
  }, [client]);

  const boot = useCallback(async () => {
    try {
      setFatal(null);
      client.onUnauthorized = () => setSession((s) => (s ? { ...s, authenticated: false } : s));
      const s = await client.start();
      if (s.authenticated) {
        const st = await client.settings().catch(() => ({} as { language?: string; theme?: string; undo_send_seconds?: number }));
        setLang(st.language); setThemePref(st.theme || 'auto'); setUndoSec(st.undo_send_seconds ?? 10); setLangTick((x) => x + 1);
        await refreshMeta();
      } else setLang(null);
      setSession(s);
    } catch (e) { setLang(null); setFatal(errText(e as Error)); }
  }, [client, refreshMeta]);
  useEffect(() => { boot(); }, [boot]);

  const go = useCallback((r: Partial<Route>) => {
    setRoute((o) => ({ ...o, ...r, tab: r.tab || (r.box && r.box !== o.box ? 'important' : o.tab) }));
    setSettings(false); setNavOpen(false);
    if (r.box !== undefined || r.q !== undefined || r.accountId !== undefined || r.folderId !== undefined || r.tab) setOpenId(null);
  }, []);

  const act = useCallback(async (action: string, ids: number[]) => {
    try {
      const r = await client.act(action, { thread_ids: ids });
      if ((action === 'archive' || action === 'trash') && openId != null && ids.includes(openId)) setOpenId(null);
      setReloadKey((k) => k + 1); refreshMeta().catch(() => {});
      const done = t(`done.${action}`, null, '');
      if (done || ['archive', 'trash', 'spam'].includes(action)) {
        show(done || t('undo'), { label: t('undo'), run: () => {
          client.undo(r.undo_token).then(() => { show(t('undo.done')); setReloadKey((k) => k + 1); refreshMeta().catch(() => {}); })
            .catch(() => show(t('undo.expired')));
        } });
      }
    } catch (e) { show(errText(e as Error)); }
  }, [client, openId, refreshMeta, show]);

  const onSent = useCallback((id: number) => {
    setCompose(null);
    show(t('send.sending'), { label: t('undo'), run: () => {
      client.cancelSend(id).then(() => { show(t('outbox.cancelled')); setReloadKey((k) => k + 1); }).catch((e) => show(errText(e)));
    } }, Math.max(3000, undoSec * 1000));
    refreshMeta().catch(() => {});
  }, [client, show, undoSec, refreshMeta]);

  // Android geri tuşu: önce yazma, sonra çekmece, sonra konuşma kapanır.
  useEffect(() => {
    if (RNPlatform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (compose) { setCompose(null); return true; }
      if (navOpen) { setNavOpen(false); return true; }
      if (settings) { setSettings(false); return true; }
      if (openId != null && phone) { setOpenId(null); return true; }
      return false;
    });
    return () => sub.remove();
  }, [compose, navOpen, settings, openId, phone]);

  const { c } = theme;
  let body: React.ReactNode;
  if (fatal) body = <Center c={c} text={fatal} action={{ label: t('retry'), run: boot }} />;
  else if (!session) body = <Center c={c} text={t('loading')} />;
  else if (!session.authenticated) body = <Login client={client} session={session} onDone={boot} c={c} />;
  else {
    const folderName = folders.find((f) => f.id === route.folderId)?.name;
    const sidebar = (drawer: boolean) => (
      <Sidebar route={route} counts={counts} folders={folders} accounts={accounts} demo={session.demo} drawer={drawer} go={go}
        onCompose={() => { setNavOpen(false); setCompose({ mode: 'new' }); }} onSettings={() => { setSettings(true); setNavOpen(false); setOpenId(null); }}
        onClose={drawer ? () => setNavOpen(false) : undefined} settingsOn={settings} />
    );
    const list = (
      <MailList client={client} route={route} go={go} counts={counts} accounts={accounts} openId={openId} onOpen={(id) => { setSettings(false); setOpenId(id); }}
        onOpenDraft={(d) => setCompose({ mode: 'new', draft: d })} onMenu={layout === 'wide' ? undefined : () => setNavOpen(true)}
        act={act} reloadKey={reloadKey} touch={touch} phone={phone} notify={notify} />
    );
    const reader = settings ? <SettingsSoon c={c} onBack={phone ? () => setSettings(false) : undefined} />
      : openId != null ? (
        <ThreadView key={openId} client={client} id={openId} phone={phone} accounts={accounts} backLabel={title(route, folderName)} onBack={phone ? () => setOpenId(null) : undefined}
          act={act} notify={notify} reloadKey={reloadKey}
          onReply={(mode, m: Message) => setCompose({ mode, messageId: m.id })} />
      ) : phone ? null : <Greeting c={c} counts={counts} />;
    const fab = (phone || layout === 'mid') && !compose && !(phone && (openId != null || settings)) ? (
      <Pressable accessibilityRole="button" accessibilityLabel={t('compose')} onPress={() => setCompose({ mode: 'new' })}
        style={({ pressed }) => ({ position: 'absolute', right: phone ? 18 : undefined, left: phone ? undefined : Math.max(340, width * 0.38) - 76, bottom: 20, width: 58, height: 58, borderRadius: 29,
          backgroundColor: c.accentFill, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.9 : 1 }],
          shadowColor: c.accentFill, shadowOpacity: 0.45, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 6 })}>
        <Icon name="compose" size={24} color={c.onAccent} />
      </Pressable>
    ) : null;
    body = (
      <View style={{ flex: 1, flexDirection: 'row' }}>
        {layout === 'wide' ? <View style={{ width: size.sideW, borderRightWidth: hair, borderRightColor: c.line }}>{sidebar(false)}</View> : null}
        {phone ? (
          <View style={{ flex: 1 }}>{reader || list}</View>
        ) : (
          <>
            <View style={{ width: layout === 'wide' ? Math.max(380, width * 0.3) : Math.max(340, width * 0.38), borderRightWidth: hair, borderRightColor: c.line }}>{list}</View>
            <View style={{ flex: 1 }}>{reader}</View>
          </>
        )}
        {fab}
        {navOpen && layout !== 'wide' ? (
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 40, flexDirection: 'row' }}>
            <View style={{ width: Math.min(330, width * 0.86), shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 20, elevation: 12 }}>{sidebar(true)}</View>
            <Pressable accessibilityLabel={t('close')} onPress={() => setNavOpen(false)} style={{ flex: 1, backgroundColor: c.scrim }} />
          </View>
        ) : null}
        {compose ? (
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 50, backgroundColor: phone ? c.raised : c.scrim, alignItems: 'center', justifyContent: 'center' }}>
            <View style={phone ? { flex: 1, alignSelf: 'stretch' } : { width: Math.min(720, width - 48), height: '86%', borderRadius: 22, overflow: 'hidden' }}>
              <Compose client={client} req={compose} accounts={accounts} onClose={() => { setCompose(null); setReloadKey((k) => k + 1); refreshMeta().catch(() => {}); }}
                onSent={onSent} notify={notify} />
            </View>
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <ThemeContext.Provider value={theme}>
      <SafeAreaView style={{ flex: 1, backgroundColor: c.base }}>
        {body}
        <Toast msg={toast} bottom={phone && openId != null ? 84 : 24} />
      </SafeAreaView>
    </ThemeContext.Provider>
  );
}

type C = typeof colors.light;
function Center({ c, text, action }: { c: C; text: string; action?: { label: string; run: () => void } }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 }}>
      <Text style={{ color: c.text2, fontSize: 16, textAlign: 'center' }}>{text}</Text>
      {action ? <Pressable accessibilityRole="button" onPress={action.run}><Text style={{ color: c.accent, fontSize: 16, fontWeight: '600' }}>{action.label}</Text></Pressable> : null}
    </View>
  );
}

// Oturum yoksa: parola girişi açıksa parola kutusu, değilse yeniden başlatma açıklaması (API.md §2).
function Login({ client, session, onDone, c }: { client: KumruClient; session: Session; onDone: () => void; c: C }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  if (!session.password_login) return <Center c={c} text={t('login.restart')} action={{ label: t('retry'), run: onDone }} />;
  const submit = () => client.login(pw).then(onDone).catch((e) => setErr(errText(e)));
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <View style={{ width: '100%', maxWidth: 360, gap: 12 }}>
        <Text accessibilityRole="header" style={{ fontSize: 28, fontWeight: '700', color: c.text }}>{t('login.title')}</Text>
        <TextInput value={pw} onChangeText={setPw} secureTextEntry onSubmitEditing={submit} accessibilityLabel={t('login.password')} placeholder={t('login.password')} placeholderTextColor={c.text3}
          style={{ minHeight: 44, borderRadius: 11, paddingHorizontal: 12, backgroundColor: c.surface2, color: c.text, fontSize: 16 }} />
        {err ? <Text style={{ color: c.danger }}>{err}</Text> : null}
        <Pressable accessibilityRole="button" onPress={submit} style={{ minHeight: 44, borderRadius: 99, backgroundColor: c.accentFill, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: c.onAccent, fontWeight: '600', fontSize: 16 }}>{t('login.submit')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Greeting({ c, counts }: { c: C; counts: Counts }) {
  const h = new Date().getHours();
  const g = h < 5 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'day' : h < 22 ? 'evening' : 'night';
  const n = counts.inbox?.important || 0;
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: c.bg }}>
      <View style={{ width: 64, height: 64, borderRadius: 16, backgroundColor: c.accentFill, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="kumru" size={40} color={c.onAccent} />
      </View>
      <Text style={{ fontSize: 26, fontWeight: '700', letterSpacing: -0.5, color: c.text }}>{t(`greet.${g}`)}</Text>
      <Text style={{ fontSize: 15.5, color: c.text2 }}>{n ? t('greet.unread', { n }) : t('greet.clear')}</Text>
    </View>
  );
}

// Ayarlar sonraki turda gelecek (hesap sihirbazı, AI araçları ile birlikte); şimdilik yer tutucu.
function SettingsSoon({ c, onBack }: { c: C; onBack?: () => void }) {
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {onBack ? (
        <Pressable accessibilityRole="button" onPress={onBack} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 4 }}>
          <Icon name="back" size={24} color={c.accent} /><Text style={{ fontSize: 17, color: c.accent }}>{t('back')}</Text>
        </Pressable>
      ) : null}
      <Text accessibilityRole="header" style={{ fontSize: 30, fontWeight: '700', color: c.text, padding: 16 }}>{t('settings')}</Text>
      <Text style={{ fontSize: 15.5, color: c.text2, paddingHorizontal: 16 }}>{t('native.settings.soon')}</Text>
    </View>
  );
}
