// KumruApp: kök bileşen. Telefon (< 821 px): yığın (liste -> konuşma), kenar çubuğu çekmece.
// Orta (821-1180): liste + okuma, kenar çubuğu çekmece. Geniş (>= 1181): kenar çubuğu + liste + okuma (web/css/app.css kırılımları).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform as RNPlatform, Pressable, SafeAreaView, Text, TextInput, View, useColorScheme, useWindowDimensions } from 'react-native';
import { KumruClient, type Account, type Counts, type Folder, type Message, type Session, type Category, type Thread } from './api';
import { SettingsScreen, WizardScreen, AiToolsScreen, makeTheme, type StyleName } from '@kumru/ui-ayarlar';
import { setLang, lang as curLang, t, errText } from './i18n';
import { ThemeContext, size, hair, type Colors } from './theme';
import { AvatarBase, Icon, Toast, type ToastMsg } from './ui';
import { Appear, MotionRoot, Press, Push, haptic, type PushHandle } from './motion';
import { Sidebar } from './screens/Sidebar';
import { MailList, title } from './screens/MailList';
import { ThreadView } from './screens/Thread';
import { Compose, type ComposeReq } from './screens/Compose';
import { LockCover, OptionSheet, Peek, PhoneSettings, TabBar, snoozeTimes, type DeviceKit, type Option, type Tab } from './screens/Mobile';
import { fmtFull, fmtShort } from './format';

export type Platform = 'ios' | 'android' | 'windows' | 'macos';
export type KumruAppProps = { engine: { baseUrl: string; token?: string }; platform: Platform; device?: DeviceKit };
export type { DeviceKit };
export type Route = { box: string; tab: Category; q: string; folderId?: number; accountId?: number };
export const CATS: Category[] = ['important', 'other', 'newsletter', 'notification', 'invoice'];

export function KumruApp({ engine, platform, device }: KumruAppProps) {
  const client = useMemo(() => new KumruClient(engine), [engine.baseUrl, engine.token]);
  const sys = useColorScheme();
  const { width } = useWindowDimensions();
  const layout = width >= 1181 ? 'wide' : width >= 821 ? 'mid' : 'phone';
  const phone = layout === 'phone';
  const touch = platform === 'ios' || platform === 'android';
  const tabMode = phone && touch;   // telefon: alt sekme çubuğu, hamburger yok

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
  const [panel, setPanel] = useState<null | 'settings' | 'ai'>(null);
  const [aiTab, setAiTab] = useState<'today' | 'ask'>('today');
  const [ai, setAi] = useState<{ today?: boolean; ask?: boolean; draft?: boolean }>({});
  const [tab, setTab] = useState<Tab>('inbox');
  const [peek, setPeek] = useState<Thread | null>(null);
  const [sheet, setSheet] = useState<null | { kind: 'snooze' | 'move' | 'more'; th: Thread }>(null);
  const listIds = useRef<number[]>([]);
  const [firstRun, setFirstRun] = useState(false);
  const [styleName, setStyleName] = useState<StyleName>('sade');   // yalnız bellekte: cihazda saklama sonraki iş
  const settings = panel === 'settings';
  const [navOpen, setNavOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Telefonda konuşma / ayarlar / AI yığına itilir: kapanış önce çıkış hareketini oynatır, sonra durum temizlenir.
  const pushRef = useRef<PushHandle>(null);
  const onPopped = useCallback(() => { setOpenId(null); setPanel(null); }, []);
  const popReader = useCallback(() => { if (pushRef.current) pushRef.current.close(); else onPopped(); }, [onPopped]);

  const dark = themePref === 'dark' || (themePref !== 'light' && sys === 'dark');
  const ayarTheme = useMemo(() => makeTheme(dark ? 'dark' : 'light', styleName), [dark, styleName]);
  const theme = useMemo(() => ({ c: ayarTheme.colors, dark }), [ayarTheme, dark]);
  const api = useMemo(() => ({
    get: (p: string) => client.request('GET', p), post: (p: string, b: unknown = {}) => client.request('POST', p, b),
    patch: (p: string, b: unknown) => client.request('PATCH', p, b), del: (p: string) => client.request('DELETE', p),
  }), [client]);

  const show = useCallback((text: string, action?: ToastMsg['action'], ms = 5000) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ text, action, id: Date.now() });
    toastTimer.current = setTimeout(() => setToast(null), ms);
  }, []);
  const notify = useCallback((s: string) => show(s), [show]);

  const refreshMeta = useCallback(async () => {
    const [f, a, st] = await Promise.all([client.folders(), client.accounts(), client.request<{ configured?: boolean; features?: { today?: boolean; ask?: boolean; draft?: boolean } }>('GET', '/api/ai/status').catch(() => null)]);
    setFolders(f.folders); setCounts(f.counts); setAccounts(a.accounts);
    setAi(st?.configured ? st.features || {} : {});
    return a.accounts;
  }, [client]);

  const boot = useCallback(async () => {
    try {
      setFatal(null);
      client.onUnauthorized = () => setSession((s) => (s ? { ...s, authenticated: false } : s));
      const s = await client.start();
      if (s.authenticated) {
        const st = await client.settings().catch(() => ({} as { language?: string; theme?: string; undo_send_seconds?: number }));
        setLang(st.language); setThemePref(st.theme || 'auto'); setUndoSec(st.undo_send_seconds ?? 10); setLangTick((x) => x + 1);
        if (!(await refreshMeta()).length) setFirstRun(true);   // hesap yoksa sihirbaz
      } else setLang(null);
      setSession(s);
    } catch (e) { setLang(null); setFatal(errText(e as Error)); }
  }, [client, refreshMeta]);
  useEffect(() => { boot(); }, [boot]);

  const go = useCallback((r: Partial<Route>) => {
    setRoute((o) => ({ ...o, ...r, tab: r.tab || (r.box && r.box !== o.box ? 'important' : o.tab) }));
    setPanel(null); setNavOpen(false);
    if (r.box !== undefined || r.q !== undefined || r.accountId !== undefined || r.folderId !== undefined || r.tab) setOpenId(null);
  }, []);

  const act = useCallback(async (action: string, ids: number[]) => {
    try {
      const r = await client.act(action, { thread_ids: ids });
      if ((action === 'archive' || action === 'trash') && openId != null && ids.includes(openId)) { if (phone) popReader(); else setOpenId(null); }
      setReloadKey((k) => k + 1); refreshMeta().catch(() => {});
      const done = t(`done.${action}`, null, '');
      if (done || ['archive', 'trash', 'spam'].includes(action)) {
        show(done || t('undo'), { label: t('undo'), run: () => {
          client.undo(r.undo_token).then(() => { show(t('undo.done')); setReloadKey((k) => k + 1); refreshMeta().catch(() => {}); })
            .catch(() => show(t('undo.expired')));
        } });
      }
    } catch (e) { show(errText(e as Error)); setReloadKey((k) => k + 1); }   // liste iyimser düşürdüğü satırı geri alsın
  }, [client, openId, refreshMeta, show, phone, popReader]);

  // Erteleme ve taşıma da geri alınabilir (API.md §8, §10).
  const undoable = useCallback(async (run: () => Promise<{ undo_token: string }>, done: string, id: number) => {
    try {
      const r = await run();
      if (openId === id) { if (phone) popReader(); else setOpenId(null); }
      setReloadKey((k) => k + 1); refreshMeta().catch(() => {});
      show(done, { label: t('undo'), run: () => { client.undo(r.undo_token).then(() => { show(t('undo.done')); setReloadKey((k) => k + 1); }).catch(() => show(t('undo.expired'))); } });
    } catch (e) { show(errText(e as Error)); setReloadKey((k) => k + 1); }
  }, [client, openId, phone, popReader, refreshMeta, show]);
  const unread = counts.inbox?.important || 0;   // sekme ve simge rozeti: Önemli'deki okunmamışlar
  useEffect(() => { device?.setBadge(unread); }, [device, unread]);

  const onSent = useCallback((id: number) => {
    setCompose(null);
    haptic.success();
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
      if (peek) { setPeek(null); return true; }
      if (sheet) { setSheet(null); return true; }
      if (navOpen) { setNavOpen(false); return true; }
      if (panel) { if (phone) popReader(); else setPanel(null); return true; }
      if (openId != null && phone) { popReader(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [compose, navOpen, panel, openId, phone, popReader, peek, sheet]);

  const { c } = theme;
  let body: React.ReactNode;
  if (fatal) body = <Center c={c} text={fatal} action={{ label: t('retry'), run: boot }} />;
  else if (!session) body = <Center c={c} text={t('loading')} />;
  else if (!session.authenticated) body = <Login client={client} session={session} onDone={boot} c={c} />;
  else if (firstRun) {
    const done = () => { setFirstRun(false); refreshMeta().catch(() => {}); };
    body = <WizardScreen api={api} theme={ayarTheme} t={(k, v) => t(k, v)} lang={curLang()} phone={device?.phone} first onAdded={() => { refreshMeta().catch(() => {}); }} onClose={done} />;
  } else {
    const folderName = folders.find((f) => f.id === route.folderId)?.name;
    const sidebar = (drawer: boolean) => (
      <Sidebar route={route} counts={counts} folders={folders} accounts={accounts} demo={session.demo} drawer={drawer} go={go}
        onCompose={() => { setNavOpen(false); setCompose({ mode: 'new' }); }} onSettings={() => { if (tabMode) { setTab('settings'); setNavOpen(false); setOpenId(null); } else { setPanel('settings'); setNavOpen(false); setOpenId(null); } }}
        ai={ai} onAi={(tb) => { if (tabMode && tb === 'today') { setTab('today'); setNavOpen(false); setOpenId(null); return; } setAiTab(tb); setPanel('ai'); setNavOpen(false); setOpenId(null); }} panelOn={panel !== null} aiOn={panel === 'ai' ? aiTab : null}
        onClose={drawer ? () => setNavOpen(false) : undefined} settingsOn={settings} />
    );
    const list = (
      <MailList client={client} route={route} go={go} counts={counts} accounts={accounts} openId={openId} onOpen={(id) => { setPanel(null); setOpenId(id); }}
        onOpenDraft={(d) => setCompose({ mode: 'new', draft: d })} onMenu={layout === 'wide' || tabMode ? undefined : () => setNavOpen(true)}
        act={act} reloadKey={reloadKey} touch={touch} phone={phone} notify={notify}
        tabs={tabMode ? { search: tab === 'search', onBoxes: tab === 'search' ? undefined : () => setNavOpen(true), onPeek: setPeek,
          onSnooze: (id) => setSheet({ kind: 'snooze', th: { id } as Thread }), onThreads: (ids) => { listIds.current = ids; } } : undefined} />
    );
    const close = layout === 'wide' ? undefined : phone ? popReader : () => setPanel(null);
    const onSettingsChange = (st: { language?: string; theme?: string; undo_send_seconds?: number }) => { setLang(st.language); setThemePref(st.theme || 'auto'); setUndoSec(st.undo_send_seconds ?? 10); setLangTick((x) => x + 1); };
    const common = { api, theme: ayarTheme, t: (k: string, v?: Record<string, string | number>) => t(k, v), lang: curLang(), onClose: close };
    const reader = settings ? (
      <SettingsScreen {...common} style={styleName} onStyleChange={setStyleName} phone={device?.phone}
        onSettingsChange={onSettingsChange} />
    ) : panel === 'ai' ? <AiToolsScreen key={aiTab} {...common} initialTab={aiTab} onOpenThread={(id) => { setPanel(null); setOpenId(id); }} />
      : openId != null ? (
        <ThreadView key={openId} client={client} id={openId} phone={phone} accounts={accounts} backLabel={tabMode && tab === 'today' ? t('m.today') : title(route, folderName)} onBack={phone ? popReader : undefined}
          act={act} notify={notify} reloadKey={reloadKey}
          mobile={tabMode ? (() => {
            // Önceki/sonraki: açık listenin sırası (Bugün sekmesinden açılınca liste sırası yok).
            const ids = tab === 'today' ? [] : listIds.current, i = ids.indexOf(openId);
            return { aiDraft: !!ai.draft, onMore: (th: Thread) => setSheet({ kind: 'more', th }), onSent,
              onPrev: i > 0 ? () => setOpenId(ids[i - 1]) : undefined, onNext: i >= 0 && i < ids.length - 1 ? () => setOpenId(ids[i + 1]) : undefined };
          })() : undefined}
          onReply={(mode, m: Message) => setCompose({ mode, messageId: m.id })} />
      ) : phone ? null : <Greeting c={c} counts={counts} />;
    const fab = (phone || layout === 'mid') && !compose && !(phone && (openId != null || panel)) && !(tabMode && (tab === 'today' || tab === 'settings')) ? (
      <Press accessibilityRole="button" accessibilityLabel={t('compose')} onPress={() => setCompose({ mode: 'new' })}
        style={{ position: 'absolute', right: phone ? 18 : undefined, left: phone ? undefined : Math.max(340, width * 0.38) - 76, bottom: tabMode ? 72 : 20, width: 58, height: 58, borderRadius: 29,
          backgroundColor: c.accentFill, alignItems: 'center', justifyContent: 'center',
          shadowColor: c.accentFill, shadowOpacity: 0.45, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: 6 }}>
        <Icon name="compose" size={24} color={c.onAccent} />
      </Press>
    ) : null;
    body = (
      <View style={{ flex: 1, flexDirection: 'row' }}>
        {layout === 'wide' ? <View style={{ width: size.sideW, borderRightWidth: hair, borderRightColor: c.line }}>{sidebar(false)}</View> : null}
        {phone ? (
          <View style={{ flex: 1 }}>
            {!tabMode || tab === 'inbox' || tab === 'search' ? list
              : tab === 'today' ? <AiToolsScreen key="today" {...common} onClose={undefined} initialTab="today" onOpenThread={(id) => { setPanel(null); setOpenId(id); }} />
              : <SettingsScreen {...common} onClose={undefined} style={styleName} onStyleChange={setStyleName} onSettingsChange={onSettingsChange} phone={device?.phone}
                  extra={device ? <PhoneSettings device={device} /> : undefined} />}
            {tabMode ? <TabBar tab={tab} today={!!ai.today} badge={unread} onTab={(k) => {
              if (k === tab) return;
              setTab(k); setOpenId(null); setPanel(null);
              if (k === 'search') go({ box: 'all', q: '', folderId: undefined, accountId: undefined });
              else if (tab === 'search') go({ box: 'inbox', q: '' });
            }} /> : null}
            {reader ? (
              <Push key={settings ? 'settings' : panel === 'ai' ? `ai-${aiTab}` : 'thread'} ref={pushRef} onClosed={onPopped} edgeBack={platform === 'ios'} style={{ backgroundColor: c.bg }}>
                {reader}
              </Push>
            ) : null}
          </View>
        ) : (
          <>
            <View style={{ width: layout === 'wide' ? Math.max(380, width * 0.3) : Math.max(340, width * 0.38), borderRightWidth: hair, borderRightColor: c.line }}>{list}</View>
            <View style={{ flex: 1 }}>{reader}</View>
          </>
        )}
        {fab}
        {navOpen && layout !== 'wide' ? (
          <Appear from="fade" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 40 }}>
            <Pressable accessibilityLabel={t('close')} onPress={() => setNavOpen(false)} style={{ flex: 1, backgroundColor: c.scrim }} />
          </Appear>
        ) : null}
        {navOpen && layout !== 'wide' ? (
          <Appear from="left" style={{ position: 'absolute', top: 0, left: 0, bottom: 0, zIndex: 41, width: Math.min(330, width * 0.86), shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 20, elevation: 12 }}>
            {sidebar(true)}
          </Appear>
        ) : null}
        {peek ? (
          <Peek client={client} th={peek} mine={new Set(accounts.map((a) => a.email.toLowerCase()))} onClose={() => setPeek(null)} actions={[
            { icon: 'reply', label: t('act.reply'), run: () => { client.thread(peek.id).then((d) => { const m = d.messages[d.messages.length - 1]; if (m) setCompose({ mode: 'reply', messageId: m.id }); }).catch((e) => show(errText(e))); } },
            ...(peek.folder_roles.includes('inbox') ? [{ icon: 'archive', label: t('act.archive'), run: () => act('archive', [peek.id]) },
              { icon: 'clock', label: t('act.snooze'), run: () => setSheet({ kind: 'snooze', th: peek }) }] : []),
            { icon: peek.unread ? 'mailOpen' : 'mail', label: t(peek.unread ? 'act.read' : 'act.unread'), run: () => act(peek.unread ? 'read' : 'unread', [peek.id]) },
            ...(route.box !== 'trash' ? [{ icon: 'trash', label: t('act.trash'), danger: true, run: () => act('trash', [peek.id]) }] : []),
          ] as Option[]} />
        ) : null}
        {sheet ? (() => {
          // Zincirli sayfada (Diğer -> Ertele) eski sayfanın geç gelen kapanışı yenisini kapatmasın.
          const { th } = sheet, close = () => setSheet((cur) => (cur === sheet ? null : cur));
          if (sheet.kind === 'snooze') {
            return <OptionSheet key="snooze" title={t('snooze.title')} onClosed={close} options={snoozeTimes().map((o) => ({ icon: 'clock', label: o.label, hint: fmtShort(o.at),
              run: () => undoable(() => client.snooze([th.id], o.at), t('done.snooze', { when: fmtFull(o.at) }), th.id) }))} />;
          }
          if (sheet.kind === 'move') {
            const fs = folders.filter((f) => f.account_id === th.account_id && f.role !== 'inbox');
            return <OptionSheet key="move" title={t('act.move')} onClosed={close} options={fs.map((f) => ({ icon: 'folder', label: f.name,
              run: () => undoable(() => client.move([th.id], f.id), t('done.move'), th.id) }))} />;
          }
          const inbox = th.folder_roles.includes('inbox');
          return <OptionSheet key="more" title={th.subject || t('nosubject')} onClosed={close} options={[
            ...(inbox ? [{ icon: 'clock', label: t('act.snooze'), run: () => setSheet({ kind: 'snooze', th }) }] : []),
            { icon: 'move', label: t('act.move'), run: () => setSheet({ kind: 'move', th }) },
            { icon: 'star', label: t(th.flagged ? 'act.unstar' : 'act.star'), run: () => act(th.flagged ? 'unstar' : 'star', [th.id]) },
            th.folder_roles.includes('spam') ? { icon: 'inbox', label: t('act.not_spam'), run: () => act('not_spam', [th.id]) }
              : { icon: 'spam', label: t('act.spam'), danger: true, run: () => act('spam', [th.id]) },
          ]} />;
        })() : null}
        {compose ? (
          <Appear from={phone ? 'bottom' : 'fade'} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 50, backgroundColor: phone ? c.raised : c.scrim, alignItems: 'center', justifyContent: 'center' }}>
            <View style={phone ? { flex: 1, alignSelf: 'stretch' } : { width: Math.min(720, width - 48), height: '86%', borderRadius: 22, overflow: 'hidden' }}>
              <Compose client={client} req={compose} accounts={accounts} onClose={() => { setCompose(null); setReloadKey((k) => k + 1); refreshMeta().catch(() => {}); }}
                onSent={onSent} notify={notify} />
            </View>
          </Appear>
        ) : null}
      </View>
    );
  }
  return (
    <ThemeContext.Provider value={theme}><AvatarBase.Provider value={engine.baseUrl}>
      <MotionRoot>
        <SafeAreaView style={{ flex: 1, backgroundColor: c.base }}>
          {/* Kilitliyken gövde yerinde kalır (yarım yazılan posta kaybolmasın) ama ekran okuyucudan da gizlenir. */}
          <View style={{ flex: 1 }} aria-hidden={!!device?.locked}>
            {body}
            <Toast msg={device?.locked ? null : toast} bottom={tabMode ? (openId != null ? 120 : 70) : phone && openId != null ? 84 : 24} />
          </View>
          {device?.locked ? <LockCover onUnlock={device.unlock} /> : null}
        </SafeAreaView>
      </MotionRoot>
    </AvatarBase.Provider></ThemeContext.Provider>
  );
}

type C = Colors;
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
