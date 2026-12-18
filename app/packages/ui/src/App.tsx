// KumruApp: kök bileşen. Telefon (< 821 px): yığın (liste -> konuşma), kenar çubuğu çekmece.
// Orta (821-1180): liste + okuma, kenar çubuğu çekmece. Geniş (>= 1181): kenar çubuğu + liste + okuma (web/css/app.css kırılımları).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Appearance, BackHandler, Platform as RNPlatform, Pressable, SafeAreaView, Share, View, useColorScheme, useWindowDimensions } from 'react-native';
import { Text, TextInput } from './text';
import { KumruClient, type Account, type Addr, type Counts, type Folder, type Message, type SavedSearch, type Session, type Category, type Thread } from './api';
import { SettingsScreen, WizardScreen, AiToolsScreen, makeTheme } from '@kumru/ui-ayarlar';
import { setLang, lang as curLang, t, errText } from './i18n';
import { ThemeContext, card, size, hair, parseLook, radius, screenBg, space, type, type Colors, type Look } from './theme';
import { AvatarBase, Button, Icon, IconDot, Stat, Toast, type ToastMsg } from './ui';
import { Appear, MotionRoot, Press, haptic } from './motion';
import { NavStack, NavTabs, Overlay, nativeChrome, type NavScreen } from './nav';
import { useShortcuts, type KeyAct } from './keys';
import { Sidebar } from './screens/Sidebar';
import { MailList, title } from './screens/MailList';
import { ThreadView } from './screens/Thread';
import { Compose, type ComposeReq } from './screens/Compose';
import { ToolList, TOOL_BOXES } from './screens/Tools';
import { LockCover, OptionSheet, Peek, PhoneSettings, TabBar, WhenPicker, snoozeTimes, type DeviceKit, type Option, type Tab } from './screens/Mobile';
import { fmtFull, fmtShort, nameOf, people, shareText } from './format';
import { Guard, catchGlobal, setErrStore } from './guard';
import type { AiAct, AiState } from './screens/Ai';

export type Platform = 'ios' | 'android' | 'windows' | 'macos';
/** store: cihazda kalıcı küçük ayarlar (görünüm). Telefon: güvenli depo, tarayıcı: localStorage. Verilmezse yalnız bellekte. */
export type LookStore = { get(k: string): string | null; set(k: string, v: string): void };
export type KumruAppProps = { engine: { baseUrl: string; token?: string }; platform: Platform; device?: DeviceKit; store?: LookStore };
export type { DeviceKit };
export type Route = { box: string; tab: Category; q: string; folderId?: number; accountId?: number; sort?: 'relevance' };
export const CATS: Category[] = ['important', 'other', 'newsletter', 'notification', 'invoice'];

const LOOK_KEY = 'kumru.gorunum';   // {"style","accent","density"}
// Açık tema varsayılan (v2): motorun varsayılanı 'auto' ve kullanıcının bilerek "Sistem" seçmesinden ayırt edilemez. Bu cihazda
// tema hiç seçilmediyse (işaret yok) 'auto' açık sayılır; Ayarlar'da bir seçim yapılınca işaret yazılır ve motor değeri izlenir.
const THEME_KEY = 'kumru.tema.secildi';
export const effectiveTheme = (pref: string, chosen: boolean) => (!chosen && pref === 'auto' ? 'light' : pref);

/** Kök: son çare sınırı (bir ekranın hatası uygulamayı kapatmasın) + hata günlüğünün kalıcı deposu. */
export function KumruApp(p: KumruAppProps) {
  useState(() => { setErrStore(p.store); catchGlobal(); });
  return <Guard name="app" retry><KumruAppBody {...p} /></Guard>;
}

function KumruAppBody({ engine, platform, device, store }: KumruAppProps) {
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
  const [themeChosen, setThemeChosen] = useState(() => { try { return store?.get(THEME_KEY) === '1'; } catch { return false; } });
  const pref = effectiveTheme(themePref, themeChosen);
  const onThemePick = useCallback(() => { setThemeChosen(true); try { store?.set(THEME_KEY, '1'); } catch { /* bellekte kalır */ } }, [store]);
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
  const [ai, setAi] = useState<Record<string, boolean | undefined>>({});
  const [aiOn, setAiOn] = useState<boolean | null>(null);   // null: AI durumu okunamadı (AI öğeleri gizli kalır)
  const [aiWho, setAiWho] = useState<{ provider?: string | null; local?: boolean }>({});
  const [setPage, setSetPage] = useState({ page: 'root', n: 0 });   // Ayarlar'ı belirli sayfada açmak için (AI'yı aç)
  // Kısayol tek seferlik: Ayarlar sayfayı açılışta okur; sonra kök sayfaya dönülür (key aynı kalır, yeniden kurulmaz).
  useEffect(() => { if (setPage.page !== 'root') setSetPage((o) => ({ ...o, page: 'root' })); }, [setPage]);
  const [tab, setTab] = useState<Tab>('inbox');
  const [peek, setPeek] = useState<Thread | null>(null);
  const [sheet, setSheet] = useState<null | { kind: 'snooze' | 'when' | 'move' | 'more' | 'ai' | 'cat' | 'block'; th: Thread; acts?: AiAct[]; who?: Addr }>(null);
  const [searches, setSearches] = useState<SavedSearch[]>([]);   // kayıtlı aramalar (Görünümler)
  const listIds = useRef<number[]>([]);
  const composeClose = useRef<(() => void) | null>(null);   // yazma ekranının kaydet-ve-kapat yolu
  const [firstRun, setFirstRun] = useState(false);
  // Okul sekmesi yalnız okul alan adı tanımlıysa ya da okul postası varsa görünür (açılışta bir kez yoklanır).
  const [schoolDomains, setSchoolDomains] = useState(0);
  const [schoolSeen, setSchoolSeen] = useState(false);
  const [look, setLookState] = useState<Look>(() => { try { return parseLook(store?.get(LOOK_KEY)); } catch { return parseLook(null); } });
  const setLook = useCallback((l: Look) => { setLookState(l); try { store?.set(LOOK_KEY, JSON.stringify(l)); } catch { /* depo yoksa bellekte kalır */ } }, [store]);
  const settings = panel === 'settings';
  const [navOpen, setNavOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Telefonda konuşma / AI yığına itilir (nav): kapatmak durumu temizlemektir, geçişi yığın oynatır.
  const popReader = useCallback(() => { setOpenId(null); setPanel(null); }, []);
  // iOS telefon yığını: Kutular -> liste -> konuşma (Posta uygulaması gibi). true: liste kapandı, Kutular üstte.
  const [boxesTop, setBoxesTop] = useState(false);

  const dark = pref === 'dark' || (pref !== 'light' && sys === 'dark');
  const ayarTheme = useMemo(() => {
    return makeTheme(dark ? 'dark' : 'light', look.style, look.accent);
  }, [dark, look.style, look.accent]);
  // Uygulamanın açık/koyu seçimi sistem bileşenlerine (üst çubuk, sekme çubuğu, sayfa) ve sistem renklerine de geçsin.
  useEffect(() => {
    if (touch && typeof Appearance.setColorScheme === 'function') Appearance.setColorScheme(pref === 'dark' || pref === 'light' ? pref : 'auto');
  }, [touch, pref]);
  const theme = useMemo(() => ({ c: ayarTheme.colors, dark, look }), [ayarTheme, dark, look]);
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
    const [f, a, st] = await Promise.all([client.folders(), client.accounts(), client.request<{ configured?: boolean; enabled?: boolean; features?: Record<string, boolean>; provider?: string | null; local?: boolean }>('GET', '/api/ai/status').catch(() => null)]);
    setFolders(f.folders); setCounts(f.counts); setAccounts(a.accounts);
    client.request<{ searches: SavedSearch[] }>('GET', '/api/searches').then((r) => setSearches(r.searches), () => {});   // eski motor: görünüm yok
    // Ana anahtar kapalı (enabled: false): kullanıcı AI istemiyor; "AI'yı aç" çağrıları dahil hiçbir AI öğesi görünmez (on: null).
    setAi(st?.configured ? st.features || {} : {}); setAiOn(st && st.enabled !== false ? !!st.configured : null); setAiWho({ provider: st?.provider, local: !!st?.local });
    return a.accounts;
  }, [client]);

  const boot = useCallback(async () => {
    try {
      setFatal(null);
      client.onUnauthorized = () => setSession((s) => (s ? { ...s, authenticated: false } : s));
      const s = await client.start();
      if (s.authenticated) {
        const st = await client.settings().catch(() => ({} as { language?: string; theme?: string; undo_send_seconds?: number; school_domains?: string[] }));
        setLang(st.language); setThemePref(st.theme || 'auto'); setUndoSec(st.undo_send_seconds ?? 10); setLangTick((x) => x + 1); setSchoolDomains(st.school_domains?.length || 0);
        if (!(await refreshMeta()).length) setFirstRun(true);   // hesap yoksa sihirbaz
        else client.threads({ box: 'inbox', tab: 'school', limit: 1 }).then((r) => setSchoolSeen(r.threads.length > 0), () => {});
      } else setLang(null);
      setSession(s);
    } catch (e) { setLang(null); setFatal(errText(e as Error)); }
  }, [client, refreshMeta]);
  useEffect(() => { boot(); }, [boot]);
  // Hesap durumu (çevrimdışı şeridi) ve sayaçlar yarım dakikada bir tazelenir; motora ulaşılamazsa şerit onu söyler.
  const [down, setDown] = useState(false);
  const authed = !!session?.authenticated && !firstRun;
  useEffect(() => {
    if (!authed) return;
    const h = setInterval(() => { refreshMeta().then(() => setDown(false), (e) => setDown((e as { code?: string })?.code === 'offline')); }, 30000);
    return () => clearInterval(h);
  }, [authed, refreshMeta]);
  const offline = down ? t('err.offline') : accounts.some((a) => a.status?.state === 'offline') ? t('offline.strip') : null;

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
      if (['archive', 'trash', 'spam'].includes(action)) haptic.act(action);   // işin sonucu: arşiv success, çöp/istenmeyen warning (kaydırmanın eşiği ayrı: selection)
      if (done || ['archive', 'trash', 'spam'].includes(action)) {
        show(done || t('undo'), { label: t('undo'), run: () => {
          client.undo(r.undo_token).then(() => { show(t('undo.done')); setReloadKey((k) => k + 1); refreshMeta().catch(() => {}); })
            .catch(() => show(t('undo.expired')));
        } });
      }
    } catch (e) { haptic.error(); show(errText(e as Error)); setReloadKey((k) => k + 1); }   // liste iyimser düşürdüğü satırı geri alsın
  }, [client, openId, refreshMeta, show, phone, popReader]);

  // Erteleme ve taşıma da geri alınabilir (API.md §8, §10).
  // id verilmezse açık konuşma kapanmaz (sekme değiştirme: konuşma yerinde kalır).
  const undoable = useCallback(async (run: () => Promise<{ undo_token: string }>, done: string, id?: number) => {
    try {
      const r = await run();
      if (id != null && openId === id) { if (phone) popReader(); else setOpenId(null); }
      setReloadKey((k) => k + 1); refreshMeta().catch(() => {});
      haptic.success();
      show(done, { label: t('undo'), run: () => { client.undo(r.undo_token).then(() => { show(t('undo.done')); setReloadKey((k) => k + 1); }).catch(() => show(t('undo.expired'))); } });
    } catch (e) { haptic.error(); show(errText(e as Error)); setReloadKey((k) => k + 1); }
  }, [client, openId, phone, popReader, refreshMeta, show]);
  const closeIf = useCallback((id: number) => { if (openId === id) { if (phone) popReader(); else setOpenId(null); } }, [openId, phone, popReader]);
  // Sessize al (API.md §17.3): konuşma arşivlenir. Sunucunun jetonu yalnız arşivi geri alır; sessiz bayrağı ayrıca kaldırılır.
  const mute = useCallback(async (th: Thread) => {
    const on = !th.muted, again = () => { setReloadKey((k) => k + 1); refreshMeta().catch(() => {}); };
    try {
      const r = await client.request<{ undo_token: string | null }>('POST', '/api/threads/mute', { thread_ids: [th.id], muted: on });
      if (on) closeIf(th.id);
      again(); haptic.success();
      if (!on) { show(t('done.unmute')); return; }
      show(t('done.mute'), { label: t('undo'), run: () => {
        (r.undo_token ? client.undo(r.undo_token) : Promise.resolve()).then(() => client.request('POST', '/api/threads/mute', { thread_ids: [th.id], muted: false }))
          .then(() => { show(t('undo.done')); again(); }, () => show(t('undo.expired')));
      } });
    } catch (e) { haptic.error(); show(errText(e as Error)); }
  }, [client, closeIf, refreshMeta, show]);
  // Göndereni engelle (onaydan sonra; §17.3). Geri al: engeli kaldırmak göndericiyi önceki durumuna döndürür.
  const block = useCallback(async (who: Addr, id: number) => {
    const name = nameOf(who), again = () => { setReloadKey((k) => k + 1); refreshMeta().catch(() => {}); };
    try {
      await client.request('POST', '/api/senders/block', { email: who.email, blocked: true });
      closeIf(id); again(); haptic.act('block');
      show(t('block.done', { who: name }), { label: t('undo'), run: () => {
        client.request('POST', '/api/senders/block', { email: who.email, blocked: false }).then(() => { show(t('block.undone', { who: name })); again(); }, (e) => show(errText(e)));
      } });
    } catch (e) { haptic.error(); show(errText(e as Error)); }
  }, [client, closeIf, refreshMeta, show]);
  // "AI'yı aç": Ayarlar > Yapay zekâ (telefonda Ayarlar sekmesinin yığınına itilir).
  const aiSetup = useCallback(() => {
    setCompose(null); setOpenId(null); setPeek(null); setSheet(null); setNavOpen(false);
    setSetPage((o) => ({ page: 'ai', n: o.n + 1 }));
    if (tabMode) { setPanel(null); setTab('settings'); } else setPanel('settings');
  }, [tabMode]);
  const aiState = useMemo<AiState>(() => ({ on: aiOn, f: ai, setup: aiSetup, ...aiWho }), [aiOn, ai, aiSetup, aiWho]);
  const openToday = useCallback(() => { setOpenId(null); if (tabMode && ai.today) { setTab('today'); return; } setAiTab('today'); setPanel('ai'); }, [tabMode, ai.today]);
  const openAsk = useCallback(() => {
    setOpenId(null); setPanel(null);
    if (tabMode) { setTab('search'); go({ box: 'all', q: '', folderId: undefined, accountId: undefined }); } else { setAiTab('ask'); setPanel('ai'); }
  }, [tabMode, go]);
  const school = schoolDomains > 0 || !!counts.inbox?.school || schoolSeen;
  // Çek-yenile: her hesap için elle eşitleme (API.md §4); durum satırı yeni durumu birkaç saniye sonra okur.
  const syncAll = useCallback(async () => {
    await Promise.all(accounts.map((a) => client.request('POST', `/api/accounts/${a.id}/sync`, {}).catch(() => {})));
    refreshMeta().catch(() => {});
    setTimeout(() => { refreshMeta().catch(() => {}); }, 4000);
  }, [client, accounts, refreshMeta]);
  const unread = counts.badge ?? counts.inbox?.important ?? 0;   // sekme ve simge rozeti: motorun tek sayısı (badge_scope); eski motorda Önemli
  useEffect(() => { device?.setBadge(unread); }, [device, unread]);

  // at: "Sonra gönder" zamanı (yoksa olağan geri alma süresiyle hemen kuyrukta).
  const onSent = useCallback((id: number, at?: number) => {
    setCompose(null);
    haptic.success();
    show(at ? t('send.scheduled', { when: fmtFull(at) }) : t('send.sending'), { label: t('undo'), run: () => {
      client.cancelSend(id).then(() => { show(t('outbox.cancelled')); setReloadKey((k) => k + 1); refreshMeta().catch(() => {}); }).catch((e) => show(errText(e)));
    } }, at ? 8000 : Math.max(3000, undoSec * 1000));
    refreshMeta().catch(() => {});
  }, [client, show, undoSec, refreshMeta]);

  // Geri (Android geri tuşu, klavyede Esc): önce yazma, sonra çekmece, sonra konuşma kapanır. kb: Esc geniş ekranda okumayı da kapatır.
  const goBack = (kb = false) => {
    if (compose) { if (composeClose.current) composeClose.current(); else setCompose(null); return true; }   // kayıt düşerse açık kalır
    if (peek) { setPeek(null); return true; }
    if (sheet) { setSheet(null); return true; }
    if (navOpen) { setNavOpen(false); return true; }
    if (panel) { if (phone) popReader(); else setPanel(null); return true; }
    if (openId != null && (phone || kb)) { popReader(); return true; }
    return false;
  };
  const backRef = useRef(goBack); backRef.current = goBack;
  useEffect(() => {
    if (RNPlatform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => backRef.current());
    return () => sub.remove();
  }, []);

  // Donanım klavyesi (iPad/masaüstü): j/k gezinme, e arşiv, # sil, r yanıt, c yeni, / arama, Esc kapat.
  const [findKey, setFindKey] = useState(0);
  const keyDown = useShortcuts((a: KeyAct) => {
    if (a === 'close') return goBack(true);
    if (compose || peek || sheet) return false;
    if (a === 'compose') { setCompose({ mode: 'new' }); return true; }
    if (a === 'search') {
      if (tabMode) { setTab('search'); setOpenId(null); setPanel(null); go({ box: 'all', q: '', folderId: undefined, accountId: undefined }); }
      else { setPanel(null); setFindKey((n) => n + 1); }
      return true;
    }
    if (a === 'next' || a === 'prev') {
      const ids = listIds.current, i = openId == null ? -1 : ids.indexOf(openId);
      const j = a === 'next' ? i + 1 : Math.max(0, i - 1);
      if (j < ids.length && ids[j] !== openId) { setPanel(null); setOpenId(ids[j]); }
      return true;
    }
    if (openId == null) return false;
    if (a === 'reply') {
      client.thread(openId).then((d) => { const m = d.messages[d.messages.length - 1]; if (m) setCompose({ mode: 'reply', messageId: m.id }); }).catch((e) => show(errText(e)));
      return true;
    }
    act(a, [openId]);   // archive | trash (geri alınabilir, toast)
    return true;
  }, !!session?.authenticated && !firstRun && !fatal && !device?.locked);

  const { c } = theme;
  let body: React.ReactNode;
  // Yazma düğmesi (FAB) görünürken bildirim onun üstünde durur (örtmesin).
  const fabBottom = tabMode ? 92 : space.edge, FAB = size.fab;
  let fabOn = false;
  if (fatal) body = <Center c={c} text={fatal} action={{ label: t('retry'), run: boot }} />;
  else if (!session) body = <Center c={c} text={t('loading')} />;
  else if (!session.authenticated) body = <Login client={client} session={session} onDone={boot} c={c} />;
  else if (firstRun) {
    const done = () => { setFirstRun(false); refreshMeta().catch(() => {}); };
    body = <WizardScreen api={api} theme={ayarTheme} t={(k, v) => t(k, v)} lang={curLang()} phone={device?.phone} first onAdded={() => { refreshMeta().catch(() => {}); }} onClose={done} />;
  } else {
    const folderName = folders.find((f) => f.id === route.folderId)?.name;
    const sidebar = (drawer: boolean) => (
      <Sidebar route={route} counts={counts} folders={folders} accounts={accounts} demo={session.demo} drawer={drawer} go={go} views={searches}
        onCompose={() => { setNavOpen(false); setCompose({ mode: 'new' }); }} onSettings={() => { if (tabMode) { setTab('settings'); setNavOpen(false); setOpenId(null); } else { setPanel('settings'); setNavOpen(false); setOpenId(null); } }}
        ai={ai} onAi={(tb) => { if (tabMode && tb === 'today') { setTab('today'); setNavOpen(false); setOpenId(null); return; } setAiTab(tb); setPanel('ai'); setNavOpen(false); setOpenId(null); }} panelOn={panel !== null} aiOn={panel === 'ai' ? aiTab : null}
        onClose={drawer ? () => setNavOpen(false) : undefined} settingsOn={settings} />
    );
    // Konuşmanın "Diğer" eylemleri: iOS'ta üst çubuktaki yerel menü, düz sürümde alt sayfa.
    // Konuşmanın göndericisi (benim dışımdaki ilk katılımcı): engelleme yalnız başkası için.
    const mine = new Set(accounts.map((a) => a.email.toLowerCase()));
    const sender = (th: Thread) => { const p = people(th, mine).first; return p && !mine.has(p.email.toLowerCase()) ? p : null; };
    // Sekme değiştir, sessize al, engelle: Diğer menüsü ve basılı tutma önizlemesi ortak.
    const extraOptions = (th: Thread): Option[] => {
      const who = sender(th);
      return [
        ...(th.folder_roles.includes('inbox') ? [{ icon: 'tag', sf: 'tag', label: t('cat.move'), run: () => setSheet({ kind: 'cat', th }) }] : []),
        { icon: th.muted ? 'bell' : 'bellOff', sf: th.muted ? 'bell' : 'bell.slash', label: t(th.muted ? 'act.unmute' : 'act.mute'), run: () => mute(th) },
        ...(who ? [{ icon: 'block', sf: 'hand.raised', label: t('block.title'), danger: true, run: () => setSheet({ kind: 'block', th, who }) }] : []),
      ];
    };
    // Paylaş: konu + son postanın metni, sistemin paylaşım sayfasıyla (RN Share).
    const share = (th: Thread) => client.thread(th.id).then((d) => { const m = d.messages[d.messages.length - 1]; if (m) return Share.share({ title: th.subject, message: `${th.subject || t('nosubject')}\n${shareText(m)}` }); }).then(() => {}, (e) => show(errText(e)));
    const moreOptions = (th: Thread): Option[] => [
      { icon: 'mail', sf: 'envelope.badge', label: t('act.unread'), run: () => act('unread', [th.id]) },
      ...(th.folder_roles.includes('inbox') ? [{ icon: 'clock', sf: 'clock', label: t('act.snooze'), run: () => setSheet({ kind: 'snooze', th }) }] : []),
      { icon: 'move', sf: 'folder', label: t('act.move'), run: () => setSheet({ kind: 'move', th }) },
      { icon: 'star', sf: th.flagged ? 'star.slash' : 'star', label: t(th.flagged ? 'act.unstar' : 'act.star'), run: () => act(th.flagged ? 'unstar' : 'star', [th.id]) },
      th.folder_roles.includes('spam') ? { icon: 'inbox', sf: 'tray', label: t('act.not_spam'), run: () => act('not_spam', [th.id]) }
        : { icon: 'spam', sf: 'xmark.bin', label: t('act.spam'), danger: true, run: () => act('spam', [th.id]) },
      { icon: 'share', sf: 'square.and.arrow.up', label: t('act.share'), run: () => share(th) },
      ...extraOptions(th),
    ];
    const onChanged = () => { refreshMeta().catch(() => {}); };
    const list = <Guard key={`list-${route.box}`} name={route.box} onBack={() => go({ box: 'inbox', q: '' })}>{TOOL_BOXES.includes(route.box) ? (
      <ToolList key={route.box} client={client} box={route.box} phone={phone} notify={show} onOpen={(id) => { setPanel(null); setOpenId(id); }} onChanged={onChanged} reloadKey={reloadKey} onThreads={(ids) => { listIds.current = ids; }}
        onMenu={layout === 'wide' || tabMode ? undefined : () => setNavOpen(true)} native={nativeChrome && tabMode}
        onBoxes={tabMode && !nativeChrome && tab !== 'search' ? () => setNavOpen(true) : undefined} />
    ) : (
      <MailList client={client} route={route} go={go} counts={counts} accounts={accounts} folders={folders} school={school} onSync={syncAll} openId={openId} onOpen={(id) => { setPanel(null); setOpenId(id); }}
        onOpenDraft={(d) => setCompose({ mode: 'new', draft: d })} onMenu={layout === 'wide' || tabMode ? undefined : () => setNavOpen(true)}
        act={act} reloadKey={reloadKey} touch={touch} phone={phone} notify={show} onChanged={onChanged} ai={{ state: aiState, onToday: openToday }} findKey={findKey} offline={offline}
        onThreads={(ids) => { listIds.current = ids; }} views={searches} onViews={onChanged}
        tabs={tabMode ? { search: tab === 'search', onBoxes: tab === 'search' || nativeChrome ? undefined : () => setNavOpen(true), onPeek: setPeek, onCompose: () => setCompose({ mode: 'new' }),
          onSnooze: (id) => setSheet({ kind: 'snooze', th: { id } as Thread }) } : undefined} />
    )}</Guard>;
    const close = layout === 'wide' ? undefined : phone ? popReader : () => setPanel(null);
    // Ayar kaydedilince AI durumu da yeniden okunur: anahtar eklenince AI öğeleri yeniden açılışı beklemeden görünür.
    const onSettingsChange = (st: { language?: string; theme?: string; undo_send_seconds?: number; school_domains?: string[] }) => { setLang(st.language); setThemePref(st.theme || 'auto'); setUndoSec(st.undo_send_seconds ?? 10); setSchoolDomains(st.school_domains?.length || 0); setLangTick((x) => x + 1); refreshMeta().catch(() => {}); };
    const common = { api, theme: ayarTheme, t: (k: string, v?: Record<string, string | number>) => t(k, v), lang: curLang(), onClose: close };
    const readerNode = settings ? (
      <SettingsScreen key={setPage.n} initialPage={setPage.page} {...common} themePref={pref} onThemePick={onThemePick} look={look} onLookChange={setLook} phone={device?.phone} keys={RNPlatform.OS !== 'ios'}
        onSettingsChange={onSettingsChange} />
    ) : panel === 'ai' ? <AiToolsScreen key={aiTab} {...common} initialTab={aiTab} onOpenThread={(id) => { setPanel(null); setOpenId(id); }} />
      : openId != null ? (
        <ThreadView key={openId} client={client} id={openId} phone={phone} accounts={accounts} backLabel={tabMode && tab === 'today' ? t('m.today') : title(route, folderName)} onBack={phone ? popReader : undefined}
          act={act} notify={show} reloadKey={reloadKey} ai={aiState} onAsk={ai.ask ? openAsk : undefined}
          mobile={tabMode ? (() => {
            // Önceki/sonraki: açık listenin sırası (Bugün sekmesinden açılınca liste sırası yok).
            const ids = tab === 'today' ? [] : listIds.current, i = ids.indexOf(openId);
            return { aiDraft: !!ai.draft, onMore: (th: Thread) => setSheet({ kind: 'more', th }), onAiMenu: (acts: AiAct[]) => setSheet({ kind: 'ai', th: { id: openId } as Thread, acts }), options: moreOptions, onSent,
              onPrev: i > 0 ? () => setOpenId(ids[i - 1]) : undefined, onNext: i >= 0 && i < ids.length - 1 ? () => setOpenId(ids[i + 1]) : undefined };
          })() : undefined}
          onReply={(mode, m: Message) => setCompose({ mode, messageId: m.id })}
          onSearch={(q) => { setOpenId(null); setPanel(null); if (tabMode) setTab('search'); go({ box: 'all', q, folderId: undefined }); }} />
      ) : phone ? null : <Greeting c={c} counts={counts} />;
    const reader = readerNode ? <Guard key={settings ? 'settings' : panel === 'ai' ? `ai-${aiTab}` : `th-${openId}`} name={settings ? 'settings' : panel === 'ai' ? 'ai' : openId != null ? 'thread' : 'greeting'} onBack={popReader}>{readerNode}</Guard> : null;
    // iOS telefon: yeni posta düğmesi sistem üst çubuğunda; iPad sütun düzeninde (sekme yok) yüzen düğme gerekir.
    fabOn = (!nativeChrome || !tabMode) && (phone || layout === 'mid') && !compose && !peek && !sheet && !(phone && (openId != null || panel)) && !(tabMode && (tab === 'today' || tab === 'settings'));
    const fab = fabOn ? (
      <Press accessibilityRole="button" accessibilityLabel={t('compose')} onPress={() => setCompose({ mode: 'new' })}
        style={{ position: 'absolute', right: phone ? space.edge : undefined, left: phone ? undefined : Math.max(340, width * 0.38) - 76, bottom: fabBottom, width: FAB, height: FAB, borderRadius: FAB / 2,
          backgroundColor: c.ink, alignItems: 'center', justifyContent: 'center', boxShadow: c.shadow } as never}>
        <Icon name="compose" size={24} color={c.onInk} />
      </Press>
    ) : null;
    const composer = compose ? <Guard name="compose" onBack={() => setCompose(null)}>{(
      <Compose client={client} req={compose} accounts={accounts} onClose={() => { setCompose(null); setReloadKey((k) => k + 1); refreshMeta().catch(() => {}); }}
        onSent={onSent} notify={notify} ai={aiState} closeRef={composeClose} />
    )}</Guard> : null;
    let phoneBody: React.ReactNode = null;
    if (tabMode) {
      // Telefon (iOS: sistem sekme çubuğu + her sekmede yerel yığın; Android/Jest: düz yığın). Sayfalar etkin sekmenin yığınında.
      const sheetScreen = ((): NavScreen | null => {
        if (peek) {
          const close = () => setPeek(null);
          return { id: 'peek', present: 'sheet', node: (
            <OptionSheet title={t('reader')} onClose={close} options={[
              { icon: 'reply', label: t('act.reply'), run: () => { client.thread(peek.id).then((d) => { const m = d.messages[d.messages.length - 1]; if (m) setCompose({ mode: 'reply', messageId: m.id }); }).catch((e) => show(errText(e))); } },
              ...(peek.folder_roles.includes('inbox') ? [{ icon: 'archive', label: t('act.archive'), run: () => act('archive', [peek.id]) },
                { icon: 'clock', label: t('act.snooze'), run: () => setSheet({ kind: 'snooze', th: peek }) }] : []),
              { icon: peek.unread ? 'mailOpen' : 'mail', label: t(peek.unread ? 'act.read' : 'act.unread'), run: () => act(peek.unread ? 'read' : 'unread', [peek.id]) },
              ...(route.box !== 'trash' ? [{ icon: 'trash', label: t('act.trash'), danger: true, run: () => act('trash', [peek.id]) }] : []),
              ...extraOptions(peek),
            ] as Option[]}>
              <Peek client={client} th={peek} mine={new Set(accounts.map((a) => a.email.toLowerCase()))} />
            </OptionSheet>
          ) };
        }
        if (!sheet) return null;
        // Zincirli sayfada (Diğer -> Ertele) eski sayfanın geç gelen kapanışı yenisini kapatmasın.
        const { th } = sheet, close = () => setSheet((cur) => (cur === sheet ? null : cur));
        const node = sheet.kind === 'snooze'
          ? <OptionSheet title={t('snooze.title')} onClose={close} options={(snoozeTimes().map((o) => ({ icon: 'clock', label: o.label, hint: fmtShort(o.at),
              run: () => undoable(() => client.snooze([th.id], o.at), t('done.snooze', { when: fmtFull(o.at) }), th.id) })) as Option[]).concat([{ icon: 'calendar', label: t('time.custom'), run: () => setSheet({ kind: 'when', th }) }])} />
          : sheet.kind === 'when'
          ? <OptionSheet title={t('time.custom')} onClose={close} options={[]}>
              <WhenPicker label={t('act.snooze')} onCancel={close} onPick={(at) => { close(); undoable(() => client.snooze([th.id], at), t('done.snooze', { when: fmtFull(at) }), th.id); }} />
            </OptionSheet>
          : sheet.kind === 'move'
            ? <OptionSheet title={t('act.move')} onClose={close} options={folders.filter((f) => f.account_id === th.account_id && f.role !== 'inbox').map((f) => ({ icon: 'folder', label: f.name,
                run: () => undoable(() => client.move([th.id], f.id), t('done.move'), th.id) }))} />
            : sheet.kind === 'cat'
            ? <OptionSheet title={t('cat.move')} onClose={close} options={(school ? [...CATS, 'school' as const] : CATS).map((k) => ({ icon: 'tag', label: t(`cat.${k}`), on: th.category === k,
                run: () => undoable(() => client.request('POST', '/api/categorize', { thread_ids: [th.id], category: k }), t('done.categorize', { cat: t(`cat.${k}`) })) }))} />
            : sheet.kind === 'block' && sheet.who
            ? <OptionSheet title={t('block.title')} onClose={close} options={[{ icon: 'block', label: t('block.ok'), danger: true, run: () => block(sheet.who!, th.id) }]}>
                <Text style={{ ...type.sub, color: c.text2, paddingHorizontal: space.xl, paddingBottom: space.m, textAlign: 'center' }}>{t('block.q', { who: nameOf(sheet.who), email: sheet.who.email })}</Text>
              </OptionSheet>
            : sheet.kind === 'ai'
              ? <OptionSheet title={t('ai.mark')} onClose={close} options={(sheet.acts || []).map((a) => ({ icon: 'sparkles', label: a.label, run: a.run }))} />
              : <OptionSheet title={th.subject || t('nosubject')} onClose={close} options={moreOptions(th)} />;
        return { id: `sheet-${sheet.kind}`, present: 'sheet', node };
      })();
      const onPop = (id: string) => {
        if (id === 'list') setBoxesTop(true);
        else if (id === 'reader') popReader();
        else if (id === 'peek') setPeek(null);
        else if (id === 'compose') setCompose(null);
        else if (id.startsWith('sheet-')) setSheet((cur) => (cur && `sheet-${cur.kind}` === id ? null : cur));
      };
      const listScreen = (k: Tab): NavScreen => ({ id: 'list', scroll: true, bg: c.base, node: k === tab ? list : <View /> });
      const stack = (key: string) => {
        const k = key as Tab;
        const roots: NavScreen[] = k === 'inbox' ? (nativeChrome ? [
          { id: 'boxes', bg: c.side, header: { title: t('m.boxes'), large: true, right: [{ key: 'compose', label: t('compose'), sf: 'square.and.pencil', onPress: () => setCompose({ mode: 'new' }) }] },
            node: <Sidebar route={route} counts={counts} folders={folders} accounts={accounts} demo={session.demo} drawer stack views={searches}
              go={(r) => { go(r); setBoxesTop(false); }} onCompose={() => setCompose({ mode: 'new' })} onSettings={() => setTab('settings')}
              ai={ai} onAi={(tb) => { if (tb === 'today') { setTab('today'); return; } setAiTab(tb); setPanel('ai'); setBoxesTop(false); }}
              panelOn={panel !== null} aiOn={panel === 'ai' ? aiTab : null} settingsOn={false} /> },
          ...(boxesTop ? [] : [listScreen(k)]),
        ] : [listScreen(k)])
          : k === 'search' ? [listScreen(k)]
          : k === 'today' ? [{ id: 'today', bg: c.bg, header: { hidden: true }, node: <Guard name="today" onBack={() => setTab('inbox')}><AiToolsScreen key="today" {...common} onClose={undefined} initialTab="today" onOpenThread={(id) => { setPanel(null); setOpenId(id); }} /></Guard> }]
          : [];
        const top: NavScreen[] = [];
        if (k === tab) {
          if (reader) top.push({ id: 'reader', bg: c.bg, node: reader, header: { hidden: panel === 'ai' } });
          if (sheetScreen) top.push(sheetScreen);
          if (composer) top.push({ id: 'compose', present: 'modal', dismissable: false, bg: c.raised, node: composer });
        }
        // Ayarlar: her alt ayar yığına itilen ayrı ekran (iOS'ta sistem başlığı, geri adı ve kenardan geri jesti).
        if (k === 'settings') {
          return (
            <Guard key={`set-${setPage.n}`} name="settings" onBack={() => setTab('inbox')}><SettingsScreen key={setPage.n} initialPage={setPage.page} {...common} onClose={undefined} themePref={pref} onThemePick={onThemePick} look={look} onLookChange={setLook} onSettingsChange={onSettingsChange} phone={device?.phone}
              extra={device ? <PhoneSettings device={device} /> : undefined} native={nativeChrome}
              renderStack={(pages, pop) => (
                <NavStack onPop={(id) => (id.startsWith('set-') ? pop(id) : onPop(id))}
                  screens={[...pages.map((pg, i): NavScreen => ({ id: pg.id, bg: c.bg, scroll: !pg.own, header: pg.own ? { hidden: true } : undefined,
                    node: <Guard name={pg.id} onBack={i ? () => pop(pg.id) : () => setTab('inbox')}>{pg.node}</Guard> })), ...top]} />
              )} /></Guard>
          );
        }
        return <NavStack screens={[...roots, ...top]} onPop={onPop} />;
      };
      const onTab = (key: string) => {
        const k = key as Tab;
        if (k === tab) return;
        setTab(k); setOpenId(null); setPanel(null);
        if (k === 'search') go({ box: 'all', q: '', folderId: undefined, accountId: undefined });
        else if (tab === 'search') go({ box: 'inbox', q: '' });
      };
      phoneBody = (
        <NavTabs active={tab} onTab={onTab} render={stack} hidden={openId != null || panel !== null}
          tabs={[
            { key: 'inbox', title: t('box.inbox'), sf: 'tray', sfOn: 'tray.fill', badge: unread },
            { key: 'search', title: t('search'), sf: 'magnifyingglass', search: true },
            ...(ai.today ? [{ key: 'today', title: t('m.today'), sf: 'sparkles' }] : []),
            { key: 'settings', title: t('settings'), sf: 'gearshape', sfOn: 'gearshape.fill' },
          ]}
          bar={<TabBar tab={tab} today={!!ai.today} badge={unread} onTab={onTab} />} />
      );
    } else if (phone) {
      phoneBody = <NavStack screens={[{ id: 'list', node: list }, ...(reader ? [{ id: 'reader', node: reader }] : [])]} onPop={popReader} />;
    }
    body = (
      <View style={{ flex: 1, flexDirection: 'row' }}>
        {layout === 'wide' ? <View style={{ width: size.sideW, borderRightWidth: hair, borderRightColor: c.line }}>{sidebar(false)}</View> : null}
        {phone ? <View style={{ flex: 1 }}>{phoneBody}</View> : (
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
        {composer && !tabMode ? (
          <Appear from={phone ? 'bottom' : 'fade'} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 50, backgroundColor: phone ? c.raised : c.scrim, alignItems: 'center', justifyContent: 'center' }}>
            <View style={phone ? { flex: 1, alignSelf: 'stretch' } : { width: Math.min(720, width - 48), height: '86%', borderRadius: 22, overflow: 'hidden' }}>{composer}</View>
          </Appear>
        ) : null}
      </View>
    );
  }
  const RootView = nativeChrome && tabMode && session?.authenticated && !firstRun && !fatal ? View : SafeAreaView;
  return (
    <ThemeContext.Provider value={theme}><AvatarBase.Provider value={engine.baseUrl}>
      <MotionRoot>
        {/* iOS sekme düzeninde güvenli alanı sistem çubukları yönetir; kök onları içeri itmesin. */}
        <RootView style={{ flex: 1, ...screenBg(c) }}>
          {/* Kilitliyken gövde yerinde kalır (yarım yazılan posta kaybolmasın) ama ekran okuyucudan da gizlenir. */}
          <View style={{ flex: 1 }} aria-hidden={!!device?.locked} onKeyDown={keyDown}>
            {body}
            <Toast msg={device?.locked ? null : toast} bottom={fabOn ? fabBottom + FAB + 12 : tabMode ? (openId != null ? 120 : nativeChrome ? 100 : 70) : phone && openId != null ? 84 : 24} />
          </View>
          {device?.locked ? <Overlay><LockCover onUnlock={device.unlock} /></Overlay> : null}
        </RootView>
      </MotionRoot>
    </AvatarBase.Provider></ThemeContext.Provider>
  );
}

type C = Colors;
function Center({ c, text, action }: { c: C; text: string; action?: { label: string; run: () => void } }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.l }}>
      <Text style={{ ...type.body, color: c.text2, textAlign: 'center' }}>{text}</Text>
      {action ? <Button label={action.label} onPress={action.run} /> : null}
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
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl }}>
      <View style={{ width: '100%', maxWidth: 360, gap: space.m }}>
        <IconDot name="kumru" size={size.fab + 8} color={c.text} bg={c.glass} />
        <Text accessibilityRole="header" style={{ ...type.title1, color: c.text }}>{t('login.title')}</Text>
        <TextInput value={pw} onChangeText={setPw} secureTextEntry onSubmitEditing={submit} accessibilityLabel={t('login.password')} placeholder={t('login.password')} placeholderTextColor={c.text3}
          style={{ ...card(c, radius.full), ...type.body, minHeight: size.hit + 8, paddingHorizontal: space.edge, color: c.text } as never} />
        {err ? <Text style={{ ...type.sub, color: c.danger }}>{err}</Text> : null}
        <Button label={t('login.submit')} onPress={submit} />
      </View>
    </View>
  );
}

function Greeting({ c, counts }: { c: C; counts: Counts }) {
  const h = new Date().getHours();
  const g = h < 5 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'day' : h < 22 ? 'evening' : 'night';
  const n = counts.inbox?.important || 0;
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.m, ...screenBg(c) }}>
      <IconDot name="kumru" size={size.fab + 16} color={c.text} bg={c.glass} />
      <Text style={{ ...type.title1, color: c.text }}>{t(`greet.${g}`)}</Text>
      {n ? <Stat n={n} unit={t('unit.important')} /> : null}
      <Text style={{ ...type.body, color: c.text3 }}>{n ? t('greet.unread', { n }) : t('greet.clear')}</Text>
    </View>
  );
}
