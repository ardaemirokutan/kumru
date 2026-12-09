// Konuşma listesi: büyük başlık, arama, sekmeler, satırlar, çoklu seçim, çek-yenile, sonsuz kaydırma, kaydırarak arşivle/sil.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { t } from '../i18n';
import { useTheme, accDot, hair, rowShape } from '../theme';
import { fmtShort, freshOtp, nameOf, people } from '../format';
import { Avatar, Chip, Empty, Icon, IconButton } from '../ui';
import { copyText } from '../clipboard';
import { Blur, Dot, List, SwipeRow, haptic, type SwipeAct } from '../motion';
import { nativeChrome, useNavHeader } from '../nav';
import type { Account, Counts, Draft, KumruClient, Thread } from '../api';
import { CATS, type Route } from '../App';
import { AskBox, TodayCard, type AiState } from './Ai';
import { BOXES } from './Sidebar';

type Props = {
  client: KumruClient; route: Route; go: (r: Partial<Route>) => void; counts: Counts; accounts: Account[];
  openId: number | null; onOpen: (id: number) => void; onOpenDraft: (d: Draft) => void; onMenu?: () => void;
  act: (action: string, ids: number[]) => void; reloadKey: number; touch: boolean; phone: boolean; notify: (s: string) => void;
  /** Telefon: alt sekme düzeni. Hamburger yerine "Kutular", basılı tutunca önizleme, kaydırarak erteleme, açık listenin sırası. */
  /** AI: Gelen Kutusu (Önemli) başında "Bugün" kartı, arama sekmesinin başında "Gelen kutuna sor". */
  ai?: { state: AiState; onToday: () => void };
  tabs?: { search: boolean; onBoxes?: () => void; onCompose?: () => void; onPeek: (th: Thread) => void; onSnooze: (id: number) => void };
  /** Açık listenin sırası (önceki/sonraki, j/k). findKey artınca arama kutusuna odaklanılır (/ kısayolu). */
  onThreads?: (ids: number[]) => void; findKey?: number;
  /** Çevrimdışı şeridinin metni (posta sunucusuna ya da motora ulaşılamıyor); null: şerit yok. */
  offline?: string | null;
};
// Boş kutunun simgesi: kenar çubuğundaki simgesi.
const EMPTY_ICON: Record<string, string> = { ...Object.fromEntries(BOXES), outbox: 'outbox', folder: 'folder' };
export type SwipeKind = 'read' | 'unread' | 'snooze' | 'archive' | 'trash';

export function title(r: Route, folderName?: string) {
  if (r.q) return t('search.results');
  if (r.box === 'folder') return folderName || t('box.folder');
  return t(`box.${r.box}`);
}

export function MailList({ client, route, go, counts, accounts, openId, onOpen, onOpenDraft, onMenu, act, reloadKey, touch, phone, notify, tabs, ai, onThreads, findKey, offline }: Props) {
  const { c, dark, look } = useTheme();
  const sh = rowShape(look, phone);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<number>>(new Set());
  // Kaydırarak arşivlenen/silinen satır sunucu yanıtını beklemeden düşer; liste yeniden yüklenince sıfırlanır.
  const [gone, setGone] = useState<Set<number>>(new Set());
  const [q, setQ] = useState(route.q);
  const [picking, setPicking] = useState(false);    // telefon "Seç": hiçbiri işaretli değilken de seçim kipi
  const [scrolled, setScrolled] = useState(false);  // büyük başlık üst çubuğa küçüldü mü
  const [findOpen, setFindOpen] = useState(false);  // telefon gelen kutusunda arama aşağı çekince açılır
  const [pulls, setPulls] = useState(0);            // çek-yenile: Bugün kartı da yeniden üretilir
  const findRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const mine = new Set(accounts.map((a) => a.email.toLowerCase()));
  const key = JSON.stringify(route);
  const seq = useRef(0);

  const params = useCallback(() => ({
    box: route.box, tab: route.box === 'inbox' && !route.q ? route.tab : undefined, q: route.q || undefined,
    folder_id: route.box === 'folder' ? route.folderId : undefined, account_id: route.accountId, limit: 50,
  }), [key]);

  const load = useCallback(async (more = false) => {
    const my = ++seq.current;
    try {
      if (route.box === 'drafts' && !route.q) {
        // Yerel taslaklar ayrı uçta (API.md §9); sunucu Taslaklar klasörü bu turda gösterilmiyor.
        const d = await client.drafts();
        if (my === seq.current) { setDrafts(d.drafts); setThreads([]); setCursor(null); setError(null); }
        return;
      }
      const r = await client.threads({ ...params(), cursor: more ? cursor : undefined });
      if (my !== seq.current) return;
      setDrafts(null); setThreads((old) => (more ? [...old, ...r.threads] : r.threads)); setCursor(r.next_cursor); setError(null); if (!more) setGone(new Set());
    } catch (e) { if (my === seq.current) setError((e as { code?: string })?.code === 'offline' ? 'offline' : 'error'); } finally { if (my === seq.current) { setLoading(false); setRefreshing(false); } }
  }, [client, params, cursor]);

  useEffect(() => { setLoading(true); setSel(new Set()); setPicking(false); setQ(route.q); load(false); }, [key]);
  useEffect(() => { onThreads?.(threads.filter((x) => !gone.has(x.id)).map((x) => x.id)); }, [threads, gone]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (reloadKey) load(false); }, [reloadKey]);
  // "/" kısayolu: arama kutusu görünür olur ve odak alır.
  useEffect(() => { if (!findKey) return; setFindOpen(true); const h = setTimeout(() => findRef.current?.focus(), 0); return () => clearTimeout(h); }, [findKey]);
  // Arama: yazmayı 350 ms bekler; arama "her yerde" (box=all) yapılır, web ile aynı.
  useEffect(() => {
    if (q === route.q) return;
    const h = setTimeout(() => go(q.trim() ? { box: 'all', q: q.trim(), folderId: undefined } : tabs?.search ? { box: 'all', q: '' } : { box: 'inbox', q: '' }), 350);
    return () => clearTimeout(h);
  }, [q]);

  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const bulk = (a: string) => { const ids = [...sel]; setSel(new Set()); setPicking(false); act(a, ids); };
  const selMode = sel.size > 0 || picking;
  const endSel = () => { setSel(new Set()); setPicking(false); };
  const anyUnread = threads.some((x) => sel.has(x.id) && x.unread);

  const native = nativeChrome && !!tabs;   // iOS: başlık, arama, Seç/Yeni posta ve toplu eylemler sistemin üst çubuğunda
  const showFind = !native && (!tabs || tabs.search || findOpen || !!q);
  const bigTitle = tabs?.search ? t('search') : title(route);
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
          returnKeyType="search" autoCorrect={false} autoCapitalize="none" autoFocus={!!tabs && findOpen && !q} onSubmitEditing={() => go(q.trim() ? { box: 'all', q: q.trim() } : { box: 'inbox', q: '' })}
          style={{ flex: 1, minHeight: 38, fontSize: phone ? 17 : 15.5, color: c.text, outlineStyle: 'none' } as never} />
      </View> : null}
      {ai && tabs?.search ? <AskBox client={client} q={route.q} ai={ai.state} onOpenThread={onOpen} /> : null}
      {ai && route.box === 'inbox' && !route.q && route.tab === 'important' ? <TodayCard client={client} ai={ai.state} onOpen={ai.onToday} refresh={pulls} /> : null}
      {route.box === 'inbox' && !route.q ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 10 }}>
          {CATS.map((cat) => {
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
    : !threads.length ? (route.q
      ? <Empty icon="search" title={t('empty.search.q', { q: route.q })} detail={t('empty.search.d')}
          action={{ label: t('search.clear'), run: () => { setQ(''); go(tabs?.search ? { box: 'all', q: '' } : { box: 'inbox', q: '' }); } }} />
      : <Empty icon={emptyIcon} title={t(`${emptyKey}.t`)} detail={t(`${emptyKey}.d`)} />)
    : !cursor ? <Text style={{ textAlign: 'center', color: c.text3, paddingTop: 18, paddingBottom: 110 }}>{t('list.end')}</Text> : null;

  if (drafts) {
    return (
      <View style={{ flex: 1, backgroundColor: c.base }}>
        <FlatList data={drafts} keyExtractor={(d) => `d${d.id}`} ListHeaderComponent={native ? undefined : header} contentInsetAdjustmentBehavior={native ? 'automatic' : undefined} ListFooterComponent={footer ?? undefined}
          renderItem={({ item: d }) => <DraftRow d={d} onPress={() => onOpenDraft(d)} phone={phone} />} />
      </View>
    );
  }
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
        data={gone.size ? threads.filter((x) => !gone.has(x.id)) : threads} keyExtractor={(x) => String(x.id)} ListHeaderComponent={selMode || (native && !offline && !(route.box === 'inbox' && !route.q) && !(ai && tabs?.search)) ? undefined : header} ListFooterComponent={footer ?? undefined}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); setPulls((n) => n + 1); load(false); }} tintColor={c.text3} />}
        onEndReachedThreshold={0.5} onEndReached={() => { if (cursor && !loading) load(true); }}
        renderItem={({ item }) => (
          <Row th={item} route={route} mine={mine} accounts={accounts} phone={phone} open={openId === item.id} picked={sel.has(item.id)} selMode={selMode}
            swipe={touch && !selMode} notify={notify}
            onPress={() => (selMode ? toggle(item.id) : onOpen(item.id))} onLongPress={() => (tabs && !selMode ? tabs.onPeek(item) : toggle(item.id))}
            onSwipe={(k) => swiped(item, k)} />
        )} />
    </View>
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
  th: Thread; route: Route; mine: Set<string>; accounts: Account[]; phone: boolean; open: boolean; picked: boolean; selMode: boolean; swipe: boolean;
  onPress: () => void; onLongPress: () => void; onSwipe: (k: SwipeKind) => void; notify: (s: string) => void;
};

export function Row({ th, route, mine, accounts, phone, open, picked, selMode, swipe, onPress, onLongPress, onSwipe, notify }: RowProps) {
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
            <Text numberOfLines={1} style={{ fontSize: phone ? 15 : 14.5, lineHeight: 20, fontWeight: th.unread ? '600' : '400', color: ink }}>{th.subject || t('nosubject')}</Text>
            <Text numberOfLines={sh.lines} style={{ fontSize: phone ? 15 : 14.5, lineHeight: 20, color: ink3 }}>
              {chips.length ? <>{chips.map((ch, i) => <React.Fragment key={i}>{ch}{' '}</React.Fragment>)}</> : null}
              {th.snippet}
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
