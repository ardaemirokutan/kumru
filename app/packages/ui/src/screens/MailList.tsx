// Konuşma listesi: büyük başlık, arama, sekmeler, satırlar, çoklu seçim, çek-yenile, sonsuz kaydırma, kaydırarak arşivle/sil.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { t, errText } from '../i18n';
import { useTheme, accDot, hair, rowShape, space, font } from '../theme';
import { ago, fmtShort, freshOtp, nameOf, people } from '../format';
import { Avatar, Chip, Empty, Icon, IconButton } from '../ui';
import { copyText } from '../clipboard';
import { Blur, Dot, List, SwipeRow, haptic, type SwipeAct } from '../motion';
import { nativeChrome, useNavHeader } from '../nav';
import { ApiError, type Account, type Counts, type Draft, type Folder, type KumruClient, type SavedSearch, type SearchFilter, type Thread } from '../api';
import { CATS, type Route } from '../App';
import { AskBox, TodayCard, type AiState } from './Ai';
import { BOXES } from './Sidebar';
import { OutboxRow, Pill, ScreenerSenders, type Notify, type OutboxItem, type Pending } from './Tools';

type Props = {
  client: KumruClient; route: Route; go: (r: Partial<Route>) => void; counts: Counts; accounts: Account[]; folders?: Folder[];
  /** Okul sekmesi görünsün mü (okul alan adı ya da okul postası var). onSync: çek-yenilede hesapları eşitle. */
  school?: boolean; onSync?: () => Promise<void>;
  openId: number | null; onOpen: (id: number) => void; onOpenDraft: (d: Draft) => void; onMenu?: () => void;
  act: (action: string, ids: number[]) => void; reloadKey: number; touch: boolean; phone: boolean; notify: Notify;
  /** Telefon: alt sekme düzeni. Hamburger yerine "Kutular", basılı tutunca önizleme, kaydırarak erteleme, açık listenin sırası. */
  /** AI: Gelen Kutusu (Önemli) başında "Bugün" kartı, arama sekmesinin başında "Gelen kutuna sor". */
  ai?: { state: AiState; onToday: () => void };
  tabs?: { search: boolean; onBoxes?: () => void; onCompose?: () => void; onPeek: (th: Thread) => void; onSnooze: (id: number) => void };
  /** Açık listenin sırası (önceki/sonraki, j/k). findKey artınca arama kutusuna odaklanılır (/ kısayolu). */
  onThreads?: (ids: number[]) => void; findKey?: number;
  /** Çevrimdışı şeridinin metni (posta sunucusuna ya da motora ulaşılamıyor); null: şerit yok. */
  offline?: string | null;
  /** Sayaçlar değişti (screener kararı, gönderim iptali): kenar çubuğu/rozet yenilensin. */
  onChanged?: () => void;
  /** Kayıtlı aramalar (Görünümler, API.md §17.5); onViews: kaydedildi/silindi, liste yeniden okunsun. */
  views?: SavedSearch[]; onViews?: () => void;
};
// Boş kutunun simgesi: kenar çubuğundaki simgesi.
const EMPTY_ICON: Record<string, string> = { ...Object.fromEntries(BOXES), outbox: 'outbox', folder: 'folder' };
export type SwipeKind = 'read' | 'unread' | 'snooze' | 'archive' | 'trash';

export function title(r: Route, folderName?: string) {
  if (r.q) return t('search.results');
  if (r.box === 'folder') return folderName || t('box.folder');
  return t(`box.${r.box}`);
}

export function MailList({ client, route, go, counts, accounts, folders = [], school, onSync, openId, onOpen, onOpenDraft, onMenu, act, reloadKey, touch, phone, notify, tabs, ai, onThreads, findKey, offline, onChanged, views = [], onViews }: Props) {
  const { c, dark, look } = useTheme();
  const sh = rowShape(look, phone);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [outbox, setOutbox] = useState<OutboxItem[] | null>(null);
  const [senders, setSenders] = useState<Pending[]>([]);   // Onay bekleyenler: ilk kez yazan göndericiler
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<number>>(new Set());
  // Kaydırarak arşivlenen/silinen satır sunucu yanıtını beklemeden düşer; liste yeniden yüklenince sıfırlanır.
  const [gone, setGone] = useState<Set<number>>(new Set());
  // Arama = yazılan metin (q) + süzgeç çiplerinin eklediği işleçler (ft). Ayrı tutulur: iOS'ta metin sistem çubuğunda,
  // oraya programdan yazılamaz; çipler metni ezmesin. Yazılan işleçler (from: vb.) motorun döndüğü filters ile çip olur.
  const [q, setQ] = useState(route.q);
  const [ft, setFt] = useState<string[]>([]);
  const [meta, setMeta] = useState<{ filters: SearchFilter[]; terms: string[] } | null>(null);
  const [sfOpen, setSfOpen] = useState<null | 'from' | 'folder' | 'date' | 'pick'>(null);
  const [pulled, setPulled] = useState(false);       // çek-yenile yapıldı: eşitleme durumu satırı görünür
  const query = [q.trim(), ...ft].filter(Boolean).join(' ');
  const [picking, setPicking] = useState(false);    // telefon "Seç": hiçbiri işaretli değilken de seçim kipi
  const [scrolled, setScrolled] = useState(false);  // büyük başlık üst çubuğa küçüldü mü
  const [findOpen, setFindOpen] = useState(false);  // telefon gelen kutusunda arama aşağı çekince açılır
  const [pulls, setPulls] = useState(0);            // çek-yenile: Bugün kartı da yeniden üretilir
  const findRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const mine = new Set(accounts.map((a) => a.email.toLowerCase()));
  const key = JSON.stringify(route);
  const seq = useRef(0);

  const params = useCallback(() => ({
    box: route.box, tab: route.box === 'inbox' && !route.q ? route.tab : undefined, q: route.q || undefined, sort: route.q ? route.sort : undefined,
    folder_id: route.box === 'folder' ? route.folderId : undefined, account_id: route.accountId, limit: 50,
  }), [key]);

  const load = useCallback(async (more = false) => {
    const my = ++seq.current;
    try {
      if (route.box === 'drafts' && !route.q) {
        // Yerel taslaklar ayrı uçta (API.md §9); sunucu Taslaklar klasörü bu turda gösterilmiyor.
        const d = await client.drafts();
        if (my === seq.current) { setDrafts(d.drafts); setOutbox(null); setThreads([]); setCursor(null); setError(null); }
        return;
      }
      if (route.box === 'outbox') {
        const o = await client.request<{ outbox: OutboxItem[] }>('GET', '/api/outbox');
        if (my === seq.current) { setOutbox(o.outbox); setDrafts(null); setThreads([]); setCursor(null); setError(null); }
        return;
      }
      if (route.box === 'screener' && !route.q && !more) client.request<{ senders: Pending[] }>('GET', '/api/screener').then((d) => { if (my === seq.current) setSenders(d.senders); }, () => {});
      else if (!more) setSenders([]);
      const p = { ...params(), cursor: more ? cursor : undefined };
      // Aramada /api/search (süzgeçler + vurgulanacak parçalar); eski motorda yoksa düz liste.
      const r = route.q ? await client.search(p).catch((e) => { if (e instanceof ApiError && e.status === 404) return client.threads(p); throw e; }) : await client.threads(p);
      if (my !== seq.current) return;
      const m = r as { filters?: SearchFilter[]; terms?: string[] };
      if (!more) setMeta(route.q ? { filters: m.filters || [], terms: m.terms || [] } : null);
      setDrafts(null); setOutbox(null); setThreads((old) => (more ? [...old, ...r.threads] : r.threads)); setCursor(r.next_cursor); setError(null); if (!more) setGone(new Set());
    } catch (e) { if (my === seq.current) setError((e as { code?: string })?.code === 'offline' ? 'offline' : 'error'); } finally { if (my === seq.current) { setLoading(false); setRefreshing(false); } }
  }, [client, params, cursor]);

  useEffect(() => {
    setLoading(true); setSel(new Set()); setPicking(false);
    if (route.q !== query) { setQ(route.q); setFt([]); setSfOpen(null); }   // dışarıdan değişti (sekme, temizle)
    load(false);
  }, [key]);
  useEffect(() => { onThreads?.(threads.filter((x) => !gone.has(x.id)).map((x) => x.id)); }, [threads, gone]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (reloadKey) load(false); }, [reloadKey]);
  // "/" kısayolu: arama kutusu görünür olur ve odak alır.
  useEffect(() => { if (!findKey) return; setFindOpen(true); const h = setTimeout(() => findRef.current?.focus(), 0); return () => clearTimeout(h); }, [findKey]);
  // Arama: yazmayı 350 ms bekler; arama "her yerde" (box=all) yapılır, web ile aynı.
  const search = (nq: string) => go(nq ? { box: 'all', q: nq, folderId: undefined } : tabs?.search ? { box: 'all', q: '' } : { box: 'inbox', q: '' });
  useEffect(() => {
    if ([q, ...ft].filter(Boolean).join(' ') === route.q || /\S:$/.test(q.trim())) return;   // "from:" yazılıyor: değer gelmeden aranmaz
    const h = setTimeout(() => search(query), 350);
    return () => clearTimeout(h);
  }, [q, ft]);

  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const bulk = (a: string) => { const ids = [...sel]; setSel(new Set()); setPicking(false); act(a, ids); };
  const selMode = sel.size > 0 || picking;
  const endSel = () => { setSel(new Set()); setPicking(false); };
  const anyUnread = threads.some((x) => sel.has(x.id) && x.unread);

  const native = nativeChrome && !!tabs;   // iOS: başlık, arama, Seç/Yeni posta ve toplu eylemler sistemin üst çubuğunda
  const showFind = !native && (!tabs || tabs.search || findOpen || !!q);
  const view = route.q ? views.find((v) => v.query === route.q) : undefined;
  const bigTitle = view ? view.name : tabs?.search ? t('search') : title(route);
  useNavHeader(native ? {
    title: selMode ? t('sel.count', { n: sel.size }) : bigTitle, large: !selMode,
    search: selMode ? undefined : { placeholder: t('search.ph'), onChange: setQ, autoFocus: tabs!.search },
    right: selMode ? [
      { key: 'acts', label: t('sel.actions'), sf: 'ellipsis.circle', menu: [
        ...(route.box === 'inbox' ? [{ label: t('act.archive'), sf: 'archivebox', run: () => bulk('archive') }] : []),
        { label: t(anyUnread ? 'act.read' : 'act.unread'), sf: anyUnread ? 'envelope.open' : 'envelope.badge', run: () => bulk(anyUnread ? 'read' : 'unread') },
        { label: t('act.star'), sf: 'star', run: () => bulk('star') },
        { label: t('sel.all'), sf: 'checkmark.circle', run: () => setSel(new Set(threads.map((x) => x.id))) },
        ...(route.box !== 'trash' ? [{ label: t('act.trash'), sf: 'trash', danger: true, run: () => bulk('trash') }] : []),
      ] },
      { key: 'done', label: t('ok'), onPress: endSel, prominent: true },
    ] : [
      ...(threads.length ? [{ key: 'sel', label: t('m.select'), onPress: () => setPicking(true) }] : []),
      ...(tabs!.onCompose ? [{ key: 'compose', label: t('compose'), sf: 'square.and.pencil', onPress: tabs!.onCompose }] : []),
    ],
  } : null);
  const header = (
    <View>
      {native ? null : tabs ? <View style={{ height: 44 }} /> : onMenu ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 6 }}>
          <IconButton name="menu" label={t('nav')} onPress={onMenu} />
        </View>
      ) : <View style={{ height: 16 }} />}
      {offline ? (
        <View accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 4, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: c.warnSoft }}>
          <Icon name="alert" size={16} color={c.warn} />
          <Text style={{ flex: 1, fontSize: 14, color: c.text }}>{offline}</Text>
        </View>
      ) : null}
      {native ? null : <Text accessibilityRole="header" numberOfLines={1}
        style={{ fontSize: phone ? 34 : 30, fontWeight: '700', letterSpacing: phone ? -0.75 : -0.66, color: c.text, paddingHorizontal: 16, paddingBottom: 8 }}>{bigTitle}</Text>}
      {showFind ? <View style={{ marginHorizontal: 16, marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 10, borderRadius: 11, backgroundColor: c.surface2 }}>
        <Icon name="search" size={18} color={c.text3} />
        <TextInput ref={findRef} value={q} onChangeText={setQ} placeholder={t('search.ph')} placeholderTextColor={c.text3} accessibilityLabel={t('search')}
          returnKeyType="search" autoCorrect={false} autoCapitalize="none" autoFocus={!!tabs && findOpen && !q} onSubmitEditing={() => search(query)}
          style={{ flex: 1, minHeight: 38, fontSize: phone ? 17 : 15.5, color: c.text, outlineStyle: 'none' } as never} />
      </View> : null}
      {tabs?.search || route.q ? <SearchFilters q={q} setQ={setQ} ft={ft} setFt={setFt} open={sfOpen} setOpen={setSfOpen} meta={route.q ? meta : null}
        folders={folders} sort={route.q ? route.sort || 'date' : null} setSort={(v) => go({ sort: v === 'relevance' ? 'relevance' : undefined })} phone={phone} /> : null}
      {route.q ? <SaveView client={client} q={route.q} saved={view} onViews={onViews} notify={notify} /> : null}
      {tabs?.search && !route.q && views.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel={t('nav.views')} contentContainerStyle={{ gap: space.s, paddingHorizontal: space.l, paddingBottom: space.m }}>
          {views.map((v) => (
            <Pressable key={v.id} accessibilityRole="button" onPress={() => go({ box: 'all', q: v.query, folderId: undefined })}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 36, paddingHorizontal: space.m, borderRadius: 99, backgroundColor: pressed ? c.fill2 : c.surface2 })}>
              <Icon name="bookmark" size={15} color={c.accent} />
              <Text numberOfLines={1} style={{ fontSize: font.sub, fontWeight: '600', color: c.text2, maxWidth: 220 }}>{v.name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {pulled && route.box === 'inbox' && !route.q && accounts.length ? <SyncLine accounts={accounts} retry={() => { onSync?.(); }} /> : null}
      {ai && tabs?.search ? <AskBox client={client} q={route.q} ai={ai.state} onOpenThread={onOpen} /> : null}
      {ai && route.box === 'inbox' && !route.q && route.tab === 'important' ? <TodayCard client={client} ai={ai.state} onOpen={ai.onToday} refresh={pulls} /> : null}
      {route.box === 'inbox' && !route.q ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 10 }}>
          {(school ? [...CATS, 'school' as const] : CATS).map((cat) => {
            const on = route.tab === cat, n = counts.inbox?.[cat];
            return (
              <Pressable key={cat} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => { if (!on) haptic.tick(); go({ tab: cat }); }}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: phone ? 36 : 32, paddingHorizontal: 14, borderRadius: sh.chip,
                  backgroundColor: on ? c.accentFill : pressed ? c.fill2 : c.surface2, transform: [{ scale: pressed ? 0.94 : 1 }] })}>
                <Text style={{ fontSize: phone ? 15 : 14, fontWeight: '600', color: on ? c.onAccent : c.text2 }}>{t(`cat.${cat}`)}</Text>
                {n ? <Text style={{ fontSize: 12.5, fontWeight: '600', fontVariant: ['tabular-nums'], color: on ? c.onAccent : c.text3 }}>{n}</Text> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );

  const bulkBar = selMode && !native ? (
    <View style={{ backgroundColor: c.base, borderBottomWidth: hair, borderBottomColor: c.line, paddingHorizontal: 8, paddingVertical: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <IconButton name="close" label={t('sel.clear')} onPress={endSel} />
        <Text style={{ flex: 1, fontSize: 19, fontWeight: '700', color: c.text }}>{t('sel.count', { n: sel.size })}</Text>
        <Pressable accessibilityRole="button" onPress={() => setSel(new Set(threads.map((x) => x.id)))} hitSlop={8}>
          <Text style={{ color: c.accent, fontSize: 15, paddingHorizontal: 8 }}>{t('sel.all')}</Text>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
        {route.box === 'inbox' ? <IconButton name="archive" label={t('act.archive')} onPress={() => bulk('archive')} /> : null}
        {route.box !== 'trash' ? <IconButton name="trash" label={t('act.trash')} onPress={() => bulk('trash')} /> : null}
        <IconButton name={anyUnread ? 'mailOpen' : 'mail'} label={t(anyUnread ? 'act.read' : 'act.unread')} onPress={() => bulk(anyUnread ? 'read' : 'unread')} />
        <IconButton name="star" label={t('act.star')} onPress={() => bulk('star')} />
      </View>
    </View>
  ) : null;

  const retry = () => { setLoading(true); setError(null); load(false); };
  // Gelen kutusu boşken: ilk eşitleme sürüyorsa "postaların geliyor", değilse "her şey okundu".
  const firstSync = accounts.length > 0 && accounts.every((a) => !a.status?.last_sync && (a.status?.state === 'syncing' || a.status?.state === 'connecting'));
  const emptyKey = route.box === 'inbox' ? (firstSync ? 'empty.first' : 'empty.inbox.done') : `empty.${route.box}`;
  const emptyIcon = route.box === 'inbox' ? (firstSync ? 'download' : 'check') : EMPTY_ICON[route.box] || 'inbox';
  const footer = loading ? <ListSkeleton phone={phone} />
    : error ? <Empty icon="alert" warn title={t(error === 'offline' ? 'list.offline' : 'list.error')} detail={error === 'offline' ? t('err.offline') : undefined} action={{ label: t('retry'), run: retry }} />
    : drafts ? (drafts.length ? null : <Empty icon="draft" title={t('empty.drafts.t')} detail={t('empty.drafts.d')} />)
    : outbox ? (outbox.length ? null : <Empty icon="outbox" title={t('empty.outbox.t')} detail={t('empty.outbox.d')} />)
    : !threads.length && senders.length ? null
    : !threads.length ? (route.q
      ? <Empty icon="search" title={t('empty.search.q', { q: route.q })} detail={t('empty.search.d')}
          action={{ label: t('search.clear'), run: () => { setQ(''); go(tabs?.search ? { box: 'all', q: '' } : { box: 'inbox', q: '' }); } }} />
      : <Empty icon={emptyIcon} title={t(`${emptyKey}.t`)} detail={t(`${emptyKey}.d`)} />)
    : !cursor ? <Text style={{ textAlign: 'center', color: c.text3, paddingTop: 18, paddingBottom: 110 }}>{t('list.end')}</Text> : null;

  // Screener kararı: "Geri al" kararı siler (pending), gönderici yeniden onay bekler (API.md §11).
  const decide = async (s: Pending, d: 'accept' | 'block') => {
    const who = s.name || s.email, again = () => { load(false); onChanged?.(); };
    try {
      await client.request('POST', '/api/screener', { email: s.email, decision: d });
      setSenders((o) => o.filter((x) => x.email !== s.email));
      notify(t(d === 'accept' ? 'screener.accepted' : 'screener.blocked', { who }), { label: t('undo'), run: () => {
        client.request('POST', '/api/screener', { email: s.email, decision: 'pending' }).then(() => { notify(t('undo.done')); again(); }, () => notify(t('undo.expired')));
      } });
      again();
    } catch (e) { notify(errText(e as Error)); }
  };
  // Giden kutusu: Vazgeç posta taslağa döner ve yazma ekranında açılır; Yeniden dene kuyruğa geri koyar.
  const cancelOut = async (o: OutboxItem) => {
    try {
      const r = await client.cancelSend(o.id);
      notify(t('outbox.cancelled')); load(false); onChanged?.();
      const d = (await client.drafts()).drafts.find((x) => x.id === r.draft_id);
      if (d) onOpenDraft(d);
    } catch (e) { notify(e instanceof ApiError && e.code === 'too_late' ? t('err.too_late') : errText(e as Error)); load(false); }
  };
  const retryOut = (o: OutboxItem) => client.request('POST', `/api/outbox/${o.id}/retry`, {}).then(() => { notify(t('outbox.retrying')); load(false); }, (e) => notify(errText(e as Error)));
  // Telefon üst çubuğu: en üstte saydam (büyük başlık görünür), kaydırınca buzlu cam + küçük başlık. Durum yalnız eşik
  // geçilince değişir (karede bir değil). Çok az aşağı çekmek aramayı açar; daha çok çekmek yenilemedir.
  const onScroll = tabs && !native ? (e: { nativeEvent: { contentOffset: { y: number } } }) => {
    const y = e.nativeEvent.contentOffset.y;
    if ((y > 40) !== scrolled) setScrolled(y > 40);
    if (y < -40 && !findOpen && !tabs.search) setFindOpen(true);
  } : undefined;
  const topBar = tabs && !selMode && !native ? (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 5 }}>
      {scrolled ? <Blur dark={dark} fallback={c.barBg} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderBottomWidth: hair, borderBottomColor: c.line }} /> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 4 }}>
        <View style={{ flex: 1, alignItems: 'flex-start' }}>
          {tabs.onBoxes ? (
            <Pressable accessibilityRole="button" onPress={tabs.onBoxes} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44 }}>
              <Icon name="back" size={24} color={c.accent} />
              <Text style={{ fontSize: 17, color: c.accent }}>{t('m.boxes')}</Text>
            </Pressable>
          ) : null}
        </View>
        <Text numberOfLines={1} style={{ fontSize: 17, fontWeight: '600', color: c.text, opacity: scrolled ? 1 : 0, maxWidth: '50%' }}>{bigTitle}</Text>
        <View style={{ flex: 1, alignItems: 'flex-end' }}>
          {threads.length ? (
            <Pressable accessibilityRole="button" onPress={() => setPicking(true)} hitSlop={8} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 }}>
              <Text style={{ fontSize: 17, color: c.accent }}>{t('m.select')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  ) : null;
  if (drafts) {
    return (
      <View style={{ flex: 1, backgroundColor: c.base }}>
        {topBar}
        <FlatList data={drafts} keyExtractor={(d) => `d${d.id}`} ListHeaderComponent={native ? undefined : header} contentInsetAdjustmentBehavior={native ? 'automatic' : undefined} ListFooterComponent={footer ?? undefined}
          renderItem={({ item: d }) => <DraftRow d={d} onPress={() => onOpenDraft(d)} phone={phone} />} />
      </View>
    );
  }
  if (outbox) {
    return (
      <View style={{ flex: 1, backgroundColor: c.base }}>
        {topBar}
        <FlatList data={outbox} keyExtractor={(o) => `o${o.id}`} ListHeaderComponent={native ? undefined : header} contentInsetAdjustmentBehavior={native ? 'automatic' : undefined} ListFooterComponent={footer ?? undefined}
          renderItem={({ item: o }) => <OutboxRow o={o} onCancel={() => cancelOut(o)} onRetry={() => retryOut(o)} />} />
      </View>
    );
  }
  const swiped = (th: Thread, k: SwipeKind) => {
    if (k === 'snooze') { tabs?.onSnooze(th.id); return; }
    if (k === 'archive' || k === 'trash') setGone((g) => new Set(g).add(th.id));
    act(k, [th.id]);
  };
  return (
    <View style={{ flex: 1, backgroundColor: c.base }}>
      {bulkBar}
      {topBar}
      <List
        onScroll={onScroll} scrollEventThrottle={16} keyboardDismissMode="on-drag" contentInsetAdjustmentBehavior={native ? 'automatic' : undefined}
        data={gone.size ? threads.filter((x) => !gone.has(x.id)) : threads} keyExtractor={(x) => String(x.id)} ListHeaderComponent={selMode ? undefined : <>{native && !offline && !(route.box === 'inbox' && !route.q) && !tabs?.search && !route.q ? null : header}{senders.length && route.box === 'screener' ? <ScreenerSenders senders={senders} decide={decide} /> : null}</>} ListFooterComponent={footer ?? undefined}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); setPulls((n) => n + 1); setPulled(true); onSync?.(); load(false); }} tintColor={c.text3} />}
        onEndReachedThreshold={0.5} onEndReached={() => { if (cursor && !loading) load(true); }}
        renderItem={({ item }) => (
          <Row th={item} route={route} terms={route.q ? meta?.terms : undefined} mine={mine} accounts={accounts} phone={phone} open={openId === item.id} picked={sel.has(item.id)} selMode={selMode}
            swipe={touch && !selMode} notify={notify}
            onPress={() => (selMode ? toggle(item.id) : onOpen(item.id))} onLongPress={() => (tabs && !selMode ? tabs.onPeek(item) : toggle(item.id))}
            onSwipe={(k) => swiped(item, k)} />
        )} />
    </View>
  );
}

/** Aramanın altı: "Bu aramayı görünüm olarak kaydet" (ad sorulur) ya da kayıtlıysa "Görünümü sil" (geri alınabilir). */
function SaveView({ client, q, saved, onViews, notify }: { client: KumruClient; q: string; saved?: SavedSearch; onViews?: () => void; notify: Notify }) {
  const { c } = useTheme();
  const [name, setName] = useState<string | null>(null);   // null: ad kutusu kapalı
  useEffect(() => { setName(null); }, [q]);
  const save = async () => {
    try { await client.request('POST', '/api/searches', { name: name!.trim(), query: q }); setName(null); notify(t('view.saved')); onViews?.(); }
    catch (e) { notify(errText(e as Error)); }
  };
  const remove = async (v: SavedSearch) => {
    try {
      await client.request('DELETE', `/api/searches/${v.id}`); onViews?.();
      notify(t('view.deleted'), { label: t('undo'), run: () => {
        client.request('POST', '/api/searches', { name: v.name, query: v.query }).then(() => { notify(t('undo.done')); onViews?.(); }, (e) => notify(errText(e)));
      } });
    } catch (e) { notify(errText(e as Error)); }
  };
  if (name !== null) {
    return (
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s, marginHorizontal: space.l, marginBottom: space.m }}>
        <TextInput value={name} onChangeText={setName} placeholder={t('view.name')} placeholderTextColor={c.text3} accessibilityLabel={t('view.name')} autoFocus
          returnKeyType="done" onSubmitEditing={() => { if (name.trim()) save(); }} maxLength={100}
          style={{ flex: 1, minWidth: 160, minHeight: 36, paddingHorizontal: space.m, borderRadius: 10, backgroundColor: c.surface2, color: c.text, fontSize: font.sub, outlineStyle: 'none' } as never} />
        <Pill primary label={t('save')} a11y={t('view.save')} disabled={!name.trim()} onPress={save} />
        <Pill label={t('cancel')} onPress={() => setName(null)} />
      </View>
    );
  }
  return (
    <Pressable accessibilityRole="button" onPress={() => (saved ? remove(saved) : setName(q))} hitSlop={space.xs}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'flex-start', minHeight: 36, marginHorizontal: space.l, marginBottom: space.s }}>
      <Icon name="bookmark" size={16} color={c.accent} filled={!!saved} />
      <Text style={{ fontSize: font.sub, fontWeight: '600', color: c.accent }}>{t(saved ? 'view.del' : 'view.save')}</Text>
    </Pressable>
  );
}

/** Yüklenirken satır iskeleti (hareketsiz: liste sık açılır). */
function ListSkeleton({ phone }: { phone: boolean }) {
  const { c, look } = useTheme();
  const sh = rowShape(look, phone);
  return (
    <View accessibilityLabel={t('loading')} accessibilityLiveRegion="polite">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 12, paddingVertical: sh.padV + 4, paddingLeft: phone ? 20 : 24, paddingRight: 16 }}>
          <View style={{ width: sh.avatar, height: sh.avatar, borderRadius: sh.avatar / 2, backgroundColor: c.fill2 }} />
          <View style={{ flex: 1, gap: 8, paddingTop: 4 }}>
            <View style={{ height: 12, width: '45%', borderRadius: 6, backgroundColor: c.fill2 }} />
            <View style={{ height: 12, width: i % 2 ? '70%' : '85%', borderRadius: 6, backgroundColor: c.fill2 }} />
          </View>
        </View>
      ))}
    </View>
  );
}

function DraftRow({ d, onPress, phone }: { d: Draft; onPress: () => void; phone: boolean }) {
  const { c } = useTheme();
  const to = (d.to || []).map((x) => (typeof x === 'string' ? x : nameOf(x))).join(', ');
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ flexDirection: 'row', gap: 10, paddingVertical: 10, paddingLeft: 20, paddingRight: 16, backgroundColor: pressed ? c.surface2 : c.base })}>
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' }}><Icon name="draft" size={18} color={c.text2} /></View>
      <View style={{ flex: 1, minWidth: 0, borderBottomWidth: hair, borderBottomColor: c.line, paddingBottom: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text numberOfLines={1} style={{ flex: 1, fontSize: phone ? 17 : 15.5, fontWeight: '500', color: c.text }}>{to || t('draft.norecipient')}</Text>
          <Chip text={t('draft.local')} />
          <Text style={{ fontSize: 13.5, color: c.text3 }}>{fmtShort(d.updated_at)}</Text>
        </View>
        <Text numberOfLines={1} style={{ fontSize: 15, color: c.text }}>{d.subject || t('nosubject')}</Text>
        <Text numberOfLines={1} style={{ fontSize: 15, color: c.text3 }}>{d.text || ''}</Text>
      </View>
    </Pressable>
  );
}

type RowProps = {
  th: Thread; route: Route; terms?: string[]; mine: Set<string>; accounts: Account[]; phone: boolean; open: boolean; picked: boolean; selMode: boolean; swipe: boolean;
  onPress: () => void; onLongPress: () => void; onSwipe: (k: SwipeKind) => void; notify: (s: string) => void;
};

export function Row({ th, route, terms, mine, accounts, phone, open, picked, selMode, swipe, onPress, onLongPress, onSwipe, notify }: RowProps) {
  const { c, look } = useTheme();
  const sh = rowShape(look, phone);
  const p = people(th, mine);

  const otp = freshOtp(th);
  const accIdx = accounts.findIndex((a) => a.id === th.account_id);
  // Seçili (açık) konuşma vurgu zemininde; çoklu seçimde işaretlenenler yumuşak vurgu alır (web ile aynı), Canlı'da tam vurgu.
  const hl = open || (picked && sh.strongPick);
  const ink = hl ? c.selInk : c.text, ink3 = hl ? c.selInk : c.text3;
  const chips = [
    th.woke ? <Chip key="w" text={t('row.woke')} tone="accent" /> : null,
    th.needs_reply ? <Chip key="r" text={t('row.needs_reply')} tone="reply" /> : null,
    th.reminded ? <Chip key="rm" text={t('row.reminded')} tone="reply" /> : null,
    route.box !== 'inbox' && th.category && th.category !== 'important' && th.category !== 'other' ? <Chip key="c" text={t(`cat.${th.category}`)} /> : null,
  ].filter(Boolean);
  // Sağa: kısa okundu/okunmadı (mavi), uzun ertele (turuncu, yalnız gelen kutusu). Sola: kısa arşiv (yeşil), uzun sil (kırmızı).
  const sw = (k: SwipeKind, color: string, icon: string, remove?: boolean): SwipeAct => ({
    color, label: t(k === 'read' ? 'act.read' : k === 'unread' ? 'act.unread' : `act.${k}`), remove, run: () => onSwipe(k),
    icon: <View style={{ alignItems: 'center', gap: 2 }}><Icon name={icon} size={24} color="#ffffff" /><Text style={{ color: '#ffffff', fontWeight: '600', fontSize: 13 }}>{t(k === 'read' ? 'act.read' : k === 'unread' ? 'act.unread' : `act.${k}`)}</Text></View>,
  });
  const inbox = th.folder_roles.includes('inbox');
  const right = [sw(th.unread ? 'read' : 'unread', c.swArchive, th.unread ? 'mailOpen' : 'mail'), ...(inbox ? [sw('snooze', c.swSnooze, 'clock')] : [])];
  const left = route.box === 'trash' ? [] : inbox ? [sw('archive', c.okFill, 'archive', true), sw('trash', c.dangerFill, 'trash', true)] : [sw('trash', c.dangerFill, 'trash', true)];
  // Aramada eşleşen ifade: seçili satırda (vurgu zemini) altı çizili, diğerlerinde yumuşak vurgu zemini.
  const mark = hl ? { textDecorationLine: 'underline' as const } : { backgroundColor: c.accentSoft, color: c.text };
  const label = `${th.unread ? `${t('unread')}. ` : ''}${p.text}. ${th.subject || t('nosubject')}. ${fmtShort(th.date)}`;
  return (
    <SwipeRow enabled={swipe} right={right} left={left}>
        <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: picked }} onPress={onPress} onLongPress={onLongPress} delayLongPress={480}
          style={({ pressed }) => ({ flexDirection: 'row', gap: 8, paddingVertical: sh.padV, paddingLeft: phone ? 4 : 2, paddingRight: phone ? 16 : 12,
            marginHorizontal: phone ? 0 : 8, borderRadius: phone ? 0 : sh.radius, backgroundColor: hl ? c.selBg : picked ? c.accentSoft : pressed ? c.surface2 : c.base })}>
          <View style={{ width: phone ? 16 : 14, alignItems: 'center', paddingTop: 15 }}>
            {th.unread ? <Dot style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: hl ? c.selInk : c.accentFill }} /> : null}
          </View>
          {selMode ? (
            <View style={{ width: sh.avatar, height: sh.avatar, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={picked ? 'boxOn' : 'box'} size={24} color={picked ? (hl ? c.selInk : c.accent) : c.text3} />
            </View>
          ) : <Avatar who={p.first} size={sh.avatar} />}
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: phone ? 17 : 15.5, lineHeight: phone ? 22 : 21, fontWeight: th.unread ? '700' : '500', color: ink }}>{p.text}</Text>
              {th.count > 1 ? <Text style={{ fontSize: 11.5, fontWeight: '600', color: hl ? c.selInk : c.text2, backgroundColor: hl ? 'rgba(255,255,255,.22)' : c.surface2, borderRadius: 99, paddingHorizontal: 6, lineHeight: 17, overflow: 'hidden' }}>{th.count}</Text> : null}
              <View style={{ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 6 }}>
                {accounts.length > 1 && !route.accountId ? <View style={{ width: 7, height: 7, borderRadius: 2.5, backgroundColor: accDot(c, accIdx) }} /> : null}
                {th.has_attachments ? <Icon name="attach" size={14} color={ink3} /> : null}
                {th.flagged ? <Icon name="star" size={14} color={hl ? c.selInk : c.warn} filled /> : null}
                <Text style={{ fontSize: phone ? 15 : 13.5, fontVariant: ['tabular-nums'], color: th.unread && !hl ? c.accent : ink3, fontWeight: th.unread ? '600' : '400' }}>{fmtShort(th.date)}</Text>
              </View>
            </View>
            <Text numberOfLines={1} style={{ fontSize: phone ? 15 : 14.5, lineHeight: 20, fontWeight: th.unread ? '600' : '400', color: ink }}>{marked(th.subject || t('nosubject'), terms, mark)}</Text>
            <Text numberOfLines={sh.lines} style={{ fontSize: phone ? 15 : 14.5, lineHeight: 20, color: ink3 }}>
              {chips.length ? <>{chips.map((ch, i) => <React.Fragment key={i}>{ch}{' '}</React.Fragment>)}</> : null}
              {marked(th.snippet, terms, mark)}
            </Text>
          </View>
        </Pressable>
        {otp ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: sh.avatar + (phone ? 36 : 32), paddingBottom: 10, marginTop: -4, marginHorizontal: phone ? 0 : 8, borderBottomLeftRadius: phone ? 0 : sh.radius, borderBottomRightRadius: phone ? 0 : sh.radius, backgroundColor: hl ? c.selBg : c.base }}>
                <Text accessibilityLabel={`${t('otp.label')}: ${otp.code}`} style={{ fontSize: 17, fontWeight: '600', letterSpacing: 2.4, color: ink, fontFamily: 'monospace' }}>{otp.code}</Text>
                <Pressable accessibilityRole="button" onPress={() => copyText(otp.code).then((ok) => notify(t(ok ? 'otp.copied' : 'otp.failed')))}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, minHeight: 30, borderRadius: 99, backgroundColor: hl ? 'rgba(255,255,255,.22)' : c.accentSoft, opacity: pressed ? 0.6 : 1 })}>
                  <Icon name="copy" size={15} color={hl ? c.selInk : c.accent} />
                  <Text style={{ fontSize: 13.5, fontWeight: '600', color: hl ? c.selInk : c.accent }}>{t('otp.copy')}</Text>
                </Pressable>
              </View>
            ) : null}
        {phone || !hl ? <View style={{ height: hair, backgroundColor: c.line, marginLeft: sh.avatar + (phone ? 36 : 34), marginRight: phone ? 0 : 20 }} /> : null}
    </SwipeRow>
  );
}

// --- Arama süzgeçleri (API.md §6 v0.6) ---
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Motor ı/i/İ/I'yı eşit sayar; vurgu da öyle bulsun.
const loose = (x: string) => esc(x).replace(/[iıİI]/g, '[iıİI]');
/** Metindeki arama parçalarını vurgulu <Text> olarak böler (parça yoksa metnin kendisi). */
export function marked(text: string, terms: string[] | undefined, style: object): React.ReactNode {
  const parts = (terms || []).map((x) => x.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!parts.length || !text) return text;
  const re = new RegExp(`(${parts.map(loose).join('|')})`, 'giu');
  return text.split(re).map((seg, i) => (i % 2 ? <Text key={i} style={style}>{seg}</Text> : seg));
}
/** Süzgecin sorgudaki biçimi (boşluk içeren değer tırnaklı). */
export const token = (key: string, value: string) => `${key}:${/\s/.test(value) ? `"${value}"` : value}`;
/** Sorgudan bir süzgeci çıkarır (tırnaklı ya da tırnaksız, büyük/küçük harf duyarsız). */
export function dropFilter(q: string, f: SearchFilter): string {
  const re = new RegExp(`(^|\\s)${esc(f.key)}:("${loose(f.value)}"|${loose(f.value)})(?=\\s|$)`, 'iu');
  return q.replace(re, ' ').replace(/\s+/g, ' ').trim();
}
const ATTACH = ['attachment', 'ek'], UNREAD = ['unread', 'okunmamış', 'okunmamis'];
const isOn = (fs: SearchFilter[], key: string, vals: string[]) => fs.find((f) => f.key === key && vals.includes(f.value.toLocaleLowerCase('tr')));
const DATE_WORDS: Record<string, string> = { today: 'sf.today', 'bugün': 'sf.today', yesterday: 'sf.yesterday', 'dün': 'sf.yesterday', week: 'sf.week', hafta: 'sf.week' };
function filterLabel(f: SearchFilter): string {
  const v = f.value, d = DATE_WORDS[v.toLocaleLowerCase('tr')];
  if (f.key === 'after' || f.key === 'before') return t(`sf.k.${f.key}`, { v: d ? t(d) : v });
  if (f.key === 'in') return `${t('sf.k.in')}: ${t(`box.${v}`, null, v)}`;
  if (f.key === 'category') return `${t('sf.k.category')}: ${t(`cat.${v}`, null, v)}`;
  if (f.key === 'is') return t(v === 'starred' || v === 'yıldızlı' ? 'box.starred' : v === 'unread' ? 'unread' : `sf.k.is`, null, v);
  return `${t(`sf.k.${f.key}`, null, f.key)}: ${v}`;
}

type SFProps = {
  q: string; setQ: (s: string) => void; ft: string[]; setFt: (f: string[]) => void;
  open: null | 'from' | 'folder' | 'date' | 'pick'; setOpen: (o: SFProps['open']) => void;
  meta: { filters: SearchFilter[]; terms: string[] } | null; folders: Folder[];
  sort: 'date' | 'relevance' | null; setSort: (s: 'date' | 'relevance') => void; phone: boolean;
};
/** Arama çubuğunun altı: öneri çipleri (Kimden, Ekli, Okunmamış, Klasör, Tarih), açılan seçenekler, uygulanan süzgeçler (x ile kalkar), sıralama. */
function SearchFilters({ q, setQ, ft, setFt, open, setOpen, meta, folders, sort, setSort, phone }: SFProps) {
  const { c } = useTheme();
  const [val, setVal] = useState('');
  const fs = meta?.filters || [];
  const attach = isOn(fs, 'has', ATTACH), unread = isOn(fs, 'is', UNREAD);
  // Çipin eklediği işleç ft'de; yazılarak gelen q'da. Kaldırırken ikisinden de silinir.
  const drop = (f: SearchFilter) => { setFt(ft.filter((x) => dropFilter(x, f) !== '')); setQ(dropFilter(q, f)); };
  const add = (tok: string) => { setFt([...ft, tok]); setOpen(null); setVal(''); };
  const setDate = (toks: string[]) => { setFt([...ft.filter((x) => !/^(after|before):/i.test(x)), ...toks]); setQ(fs.filter((f) => f.key === 'after' || f.key === 'before').reduce(dropFilter, q)); setOpen(null); };
  const toggle = (on: SearchFilter | undefined, tok: string) => (on ? drop(on) : add(tok));
  const pane = (k: NonNullable<SFProps['open']>) => setOpen(open === k ? null : k);
  // Klasörler: rolü olanlar dilde adıyla (in:inbox), diğerleri yoluyla; birden çok hesapta aynı ad bir kez.
  const fl = [...new Map(folders.filter((f) => f.synced !== false && f.role !== 'drafts').map((f) => {
    const tok = f.role ? `in:${f.role}` : token('in', f.path);
    return [tok, { tok, label: f.role ? t(`box.${f.role}`, null, f.name) : f.name }] as const;
  })).values()];
  const today = new Date(), iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const shown = fs.filter((f) => f !== attach && f !== unread);
  const chip = (key: string, label: string, onPress: () => void, on?: boolean, drop?: boolean) => (
    <Pressable key={key} accessibilityRole="button" accessibilityLabel={drop ? t('sf.remove', { f: label }) : label} accessibilityState={{ selected: !!on, expanded: drop ? undefined : open === key ? true : undefined }}
      onPress={onPress} hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32, paddingHorizontal: 12, borderRadius: 99,
        backgroundColor: on ? c.accentFill : drop ? c.accentSoft : pressed ? c.fill2 : c.surface2 })}>
      <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '600', color: on ? c.onAccent : drop ? c.accent : c.text2, maxWidth: 220 }}>{label}</Text>
      {drop ? <Icon name="close" size={13} color={c.accent} /> : null}
    </Pressable>
  );
  const input = (ph: string, kb: 'default' | 'numbers-and-punctuation', ok: (v: string) => boolean, tok: (v: string) => string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16 }}>
      <TextInput value={val} onChangeText={setVal} placeholder={ph} placeholderTextColor={c.text3} accessibilityLabel={ph} autoFocus autoCapitalize="none" autoCorrect={false} keyboardType={kb}
        returnKeyType="done" onSubmitEditing={() => { if (ok(val.trim())) add(tok(val.trim())); }}
        style={{ flex: 1, minHeight: 36, paddingHorizontal: 10, borderRadius: 10, backgroundColor: c.surface2, color: c.text, fontSize: 15, outlineStyle: 'none' } as never} />
      <Pressable accessibilityRole="button" disabled={!ok(val.trim())} onPress={() => add(tok(val.trim()))} hitSlop={8}
        style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: 8, opacity: ok(val.trim()) ? 1 : 0.4 }}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: c.accent }}>{t('sch.add')}</Text>
      </Pressable>
    </View>
  );
  return (
    <View accessibilityLabel={t('sf.title')} style={{ gap: 8, paddingBottom: 10 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
        {chip('from', t('sf.from'), () => { setVal(''); pane('from'); }, open === 'from')}
        {chip('attach', t('sf.attach'), () => toggle(attach, 'has:attachment'), !!attach)}
        {chip('unread', t('sf.unread'), () => toggle(unread, 'is:unread'), !!unread)}
        {fl.length ? chip('folder', t('sf.folder'), () => pane('folder'), open === 'folder') : null}
        {chip('date', t('sf.date'), () => pane('date'), open === 'date' || open === 'pick')}
      </ScrollView>
      {open === 'from' ? input(t('sf.from.ph'), 'default', (v) => !!v, (v) => token('from', v)) : null}
      {open === 'pick' ? input('YYYY-AA-GG', 'numbers-and-punctuation', (v) => /^\d{4}-\d{2}-\d{2}$/.test(v), (v) => `after:${v}`) : null}
      {open === 'folder' || open === 'date' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
          {open === 'folder' ? fl.map((f) => chip(f.tok, f.label, () => add(f.tok)))
            : [chip('d-today', t('sf.today'), () => setDate(['after:today'])), chip('d-yday', t('sf.yesterday'), () => setDate(['after:yesterday', 'before:today'])),
              chip('d-week', t('sf.week'), () => setDate(['after:week'])), chip('d-pick', t('sf.pick'), () => { setVal(iso); setOpen('pick'); })]}
        </ScrollView>
      ) : null}
      {shown.length || sort ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingHorizontal: 16 }}>
          {shown.map((f, i) => chip(`f${i}`, filterLabel(f), () => drop(f), false, true))}
          {sort ? (
            <View accessibilityRole="radiogroup" accessibilityLabel={t('sort.label')} style={{ flexDirection: 'row', marginLeft: 'auto', padding: 2, borderRadius: 99, backgroundColor: c.surface2 }}>
              {(['date', 'relevance'] as const).map((v) => (
                <Pressable key={v} accessibilityRole="radio" accessibilityState={{ checked: sort === v }} aria-checked={sort === v} onPress={() => setSort(v)} hitSlop={{ top: 8, bottom: 8 }}
                  style={{ minHeight: 28, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 99, backgroundColor: sort === v ? c.raised : 'transparent' }}>
                  <Text style={{ fontSize: phone ? 13 : 12.5, fontWeight: sort === v ? '600' : '400', color: sort === v ? c.text : c.text3 }}>{t(`sort.${v}`)}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Çek-yenile sonrası ince eşitleme satırı: son eşitleme zamanı, sürüyorsa "Eşitleniyor", hata varsa kısa neden + Tekrar dene. */
function SyncLine({ accounts, retry }: { accounts: Account[]; retry: () => void }) {
  const { c } = useTheme();
  const bad = accounts.find((a) => ['auth_error', 'offline', 'error'].includes(a.status?.state || ''));
  const busy = accounts.some((a) => a.status?.state === 'syncing' || a.status?.state === 'connecting');
  const times = accounts.map((a) => a.status?.last_sync).filter((x): x is number => !!x);
  let text: string;
  if (bad) {
    const st = bad.status!.state!, code = bad.status?.error?.code;
    const why = t(`acc.short.${code === 'over_quota' || code === 'too_many_connections' ? code : st}`, null, '');
    text = `${accounts.length > 1 ? `${bad.email}: ` : ''}${t(`acc.st.${st}`)}${why ? `. ${why}` : ''}`;
  } else text = busy ? t('acc.st.syncing') : times.length ? t('sync.line', { when: ago(Math.min(...times)) }) : t('sync.never');
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 28, marginHorizontal: 16, marginBottom: 6 }}>
      {bad ? <Icon name="alert" size={14} color={c.warn} /> : null}
      <Text numberOfLines={2} style={{ flex: 1, fontSize: 13, color: bad ? c.text2 : c.text3 }}>{text}</Text>
      {bad ? (
        <Pressable accessibilityRole="button" onPress={retry} hitSlop={10} style={{ minHeight: 28, justifyContent: 'center' }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: c.accent }}>{t('retry')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
