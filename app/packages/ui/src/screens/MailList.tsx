// Konuşma listesi: büyük başlık, arama, sekmeler, satırlar, çoklu seçim, çek-yenile, sonsuz kaydırma, kaydırarak arşivle/sil.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, FlatList, PanResponder, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { t } from '../i18n';
import { useTheme, accDot, hair } from '../theme';
import { fmtShort, freshOtp, nameOf, people } from '../format';
import { Avatar, Chip, Empty, Icon, IconButton } from '../ui';
import { copyText } from '../clipboard';
import type { Account, Counts, Draft, KumruClient, Thread } from '../api';
import { CATS, type Route } from '../App';

type Props = {
  client: KumruClient; route: Route; go: (r: Partial<Route>) => void; counts: Counts; accounts: Account[];
  openId: number | null; onOpen: (id: number) => void; onOpenDraft: (d: Draft) => void; onMenu?: () => void;
  act: (action: string, ids: number[]) => void; reloadKey: number; touch: boolean; phone: boolean; notify: (s: string) => void;
};

export function title(r: Route, folderName?: string) {
  if (r.q) return t('search.results');
  if (r.box === 'folder') return folderName || t('box.folder');
  return t(`box.${r.box}`);
}

export function MailList({ client, route, go, counts, accounts, openId, onOpen, onOpenDraft, onMenu, act, reloadKey, touch, phone, notify }: Props) {
  const { c } = useTheme();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [q, setQ] = useState(route.q);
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
      setDrafts(null); setThreads((old) => (more ? [...old, ...r.threads] : r.threads)); setCursor(r.next_cursor); setError(null);
    } catch { if (my === seq.current) setError(t('list.error')); } finally { if (my === seq.current) { setLoading(false); setRefreshing(false); } }
  }, [client, params, cursor]);

  useEffect(() => { setLoading(true); setSel(new Set()); setQ(route.q); load(false); }, [key]);
  useEffect(() => { if (reloadKey) load(false); }, [reloadKey]);
  // Arama: yazmayı 350 ms bekler; arama "her yerde" (box=all) yapılır, web ile aynı.
  useEffect(() => {
    if (q === route.q) return;
    const h = setTimeout(() => go(q.trim() ? { box: 'all', q: q.trim(), folderId: undefined } : { box: 'inbox', q: '' }), 350);
    return () => clearTimeout(h);
  }, [q]);

  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const bulk = (a: string) => { const ids = [...sel]; setSel(new Set()); act(a, ids); };
  const selMode = sel.size > 0;
  const anyUnread = threads.some((x) => sel.has(x.id) && x.unread);

  const header = (
    <View>
      {onMenu ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 6 }}>
          <IconButton name="menu" label={t('nav')} onPress={onMenu} />
        </View>
      ) : <View style={{ height: 16 }} />}
      <Text accessibilityRole="header" numberOfLines={1}
        style={{ fontSize: phone ? 34 : 30, fontWeight: '700', letterSpacing: phone ? -0.75 : -0.66, color: c.text, paddingHorizontal: 16, paddingBottom: 8 }}>{title(route)}</Text>
      <View style={{ marginHorizontal: 16, marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 10, borderRadius: 11, backgroundColor: c.surface2 }}>
        <Icon name="search" size={18} color={c.text3} />
        <TextInput value={q} onChangeText={setQ} placeholder={t('search.ph')} placeholderTextColor={c.text3} accessibilityLabel={t('search')}
          returnKeyType="search" autoCorrect={false} autoCapitalize="none" onSubmitEditing={() => go(q.trim() ? { box: 'all', q: q.trim() } : { box: 'inbox', q: '' })}
          style={{ flex: 1, minHeight: 38, fontSize: phone ? 17 : 15.5, color: c.text, outlineStyle: 'none' } as never} />
      </View>
      {route.box === 'inbox' && !route.q ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 10 }}>
          {CATS.map((cat) => {
            const on = route.tab === cat, n = counts.inbox?.[cat];
            return (
              <Pressable key={cat} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => go({ tab: cat })}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: phone ? 36 : 32, paddingHorizontal: 14, borderRadius: 99,
                  backgroundColor: on ? c.accentFill : pressed ? c.fill2 : c.surface2, transform: [{ scale: pressed ? 0.94 : 1 }] })}>
                <Text style={{ fontSize: phone ? 15 : 14, fontWeight: '600', color: on ? c.onAccent : c.text }}>{t(`cat.${cat}`)}</Text>
                {n ? <Text style={{ fontSize: 12.5, fontWeight: '600', color: on ? c.onAccent : c.text3 }}>{n}</Text> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );

  const bulkBar = selMode ? (
    <View style={{ backgroundColor: c.base, borderBottomWidth: hair, borderBottomColor: c.line, paddingHorizontal: 8, paddingVertical: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <IconButton name="close" label={t('sel.clear')} onPress={() => setSel(new Set())} />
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

  const footer = loading ? <Text style={{ textAlign: 'center', color: c.text3, padding: 24 }}>{t('loading')}</Text>
    : error ? <Empty title={error} />
    : drafts ? (drafts.length ? null : <Empty title={t('empty.drafts.t')} detail={t('empty.drafts.d')} />)
    : !threads.length ? <Empty title={t(route.q ? 'empty.search.t' : `empty.${route.box}.t`)} detail={t(route.q ? 'empty.search.d' : `empty.${route.box}.d`)} />
    : !cursor ? <Text style={{ textAlign: 'center', color: c.text3, paddingTop: 18, paddingBottom: 110 }}>{t('list.end')}</Text> : null;

  if (drafts) {
    return (
      <View style={{ flex: 1, backgroundColor: c.base }}>
        <FlatList data={drafts} keyExtractor={(d) => `d${d.id}`} ListHeaderComponent={header} ListFooterComponent={footer ?? undefined}
          renderItem={({ item: d }) => <DraftRow d={d} onPress={() => onOpenDraft(d)} phone={phone} />} />
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: c.base }}>
      {bulkBar}
      <FlatList
        data={threads} keyExtractor={(x) => String(x.id)} ListHeaderComponent={selMode ? undefined : header} ListFooterComponent={footer ?? undefined}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(false); }} tintColor={c.text3} />}
        onEndReachedThreshold={0.5} onEndReached={() => { if (cursor && !loading) load(true); }}
        renderItem={({ item }) => (
          <Row th={item} route={route} mine={mine} accounts={accounts} phone={phone} open={openId === item.id} picked={sel.has(item.id)} selMode={selMode}
            swipe={touch && !selMode} notify={notify}
            onPress={() => (selMode ? toggle(item.id) : onOpen(item.id))} onLongPress={() => toggle(item.id)}
            onSwipe={(dir) => act(dir === 'left' ? 'archive' : 'trash', [item.id])} />
        )} />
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
  onPress: () => void; onLongPress: () => void; onSwipe: (dir: 'left' | 'right') => void; notify: (s: string) => void;
};
const SWIPE_AT = 96;   // web ile aynı eşik (px)

export function Row({ th, route, mine, accounts, phone, open, picked, selMode, swipe, onPress, onLongPress, onSwipe, notify }: RowProps) {
  const { c } = useTheme();
  const p = people(th, mine);
  const x = useRef(new Animated.Value(0)).current;
  const [dir, setDir] = useState<'left' | 'right' | null>(null);
  // PanResponder bir kez kurulur; güncel değerleri ref'ten okur.
  const live = useRef({ swipe, canLeft: false, canRight: false, onSwipe });
  live.current = { swipe, canLeft: route.box === 'inbox', canRight: route.box !== 'trash', onSwipe };
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => live.current.swipe && Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderMove: (_, g) => {
      const { canLeft, canRight } = live.current;
      const dx = (g.dx < 0 && !canLeft) || (g.dx > 0 && !canRight) ? 0 : g.dx;
      setDir(dx < 0 ? 'left' : dx > 0 ? 'right' : null); x.setValue(dx);
    },
    onPanResponderRelease: (_, g) => {
      const { canLeft, canRight, onSwipe } = live.current;
      const go = Math.abs(g.dx) > SWIPE_AT && ((g.dx < 0 && canLeft) || (g.dx > 0 && canRight));
      if (go) Animated.timing(x, { toValue: g.dx < 0 ? -600 : 600, duration: 180, useNativeDriver: false }).start(() => { onSwipe(g.dx < 0 ? 'left' : 'right'); x.setValue(0); setDir(null); });
      else Animated.spring(x, { toValue: 0, useNativeDriver: false }).start(() => setDir(null));
    },
    onPanResponderTerminate: () => { x.setValue(0); setDir(null); },
  })).current;

  const otp = freshOtp(th);
  const accIdx = accounts.findIndex((a) => a.id === th.account_id);
  const hl = open;   // seçili (açık) konuşma vurgu zemininde; çoklu seçimde işaretlenenler yumuşak vurgu alır (web ile aynı)
  const ink = hl ? c.selInk : c.text, ink3 = hl ? c.selInk : c.text3;
  const chips = [
    th.woke ? <Chip key="w" text={t('row.woke')} tone="accent" /> : null,
    th.needs_reply ? <Chip key="r" text={t('row.needs_reply')} tone="reply" /> : null,
    route.box !== 'inbox' && th.category && th.category !== 'important' && th.category !== 'other' ? <Chip key="c" text={t(`cat.${th.category}`)} /> : null,
  ].filter(Boolean);
  const label = `${th.unread ? `${t('unread')}. ` : ''}${p.text}. ${th.subject || t('nosubject')}. ${fmtShort(th.date)}`;
  return (
    <View style={{ overflow: 'hidden' }}>
      {dir ? (
        <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 22, gap: 8,
          justifyContent: dir === 'left' ? 'flex-end' : 'flex-start', backgroundColor: dir === 'left' ? c.swArchive : c.dangerFill }}>
          <Icon name={dir === 'left' ? 'archive' : 'trash'} size={22} color="#ffffff" />
          <Text style={{ color: '#ffffff', fontWeight: '600', fontSize: 14 }}>{t(dir === 'left' ? 'act.archive' : 'act.trash')}</Text>
        </View>
      ) : null}
      <Animated.View {...pan.panHandlers} style={{ transform: [{ translateX: x }] }}>
        <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: picked }} onPress={onPress} onLongPress={onLongPress} delayLongPress={480}
          style={({ pressed }) => ({ flexDirection: 'row', gap: 8, paddingVertical: 10, paddingLeft: phone ? 4 : 2, paddingRight: phone ? 16 : 12,
            marginHorizontal: phone ? 0 : 8, borderRadius: phone ? 0 : 12, backgroundColor: hl ? c.selBg : picked ? c.accentSoft : pressed ? c.surface2 : c.base })}>
          <View style={{ width: phone ? 16 : 14, alignItems: 'center', paddingTop: 15 }}>
            {th.unread ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: hl ? c.selInk : c.accentFill }} /> : null}
          </View>
          {selMode ? (
            <View style={{ width: phone ? 42 : 40, height: phone ? 42 : 40, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={picked ? 'boxOn' : 'box'} size={24} color={picked ? (hl ? c.selInk : c.accent) : c.text3} />
            </View>
          ) : <Avatar who={p.first} size={phone ? 42 : 40} />}
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: phone ? 17 : 15.5, lineHeight: phone ? 22 : 21, fontWeight: th.unread ? '700' : '500', color: ink }}>{p.text}</Text>
              {th.count > 1 ? <Text style={{ fontSize: 11.5, fontWeight: '600', color: hl ? c.selInk : c.text2, backgroundColor: hl ? 'rgba(255,255,255,.22)' : c.surface2, borderRadius: 99, paddingHorizontal: 6, lineHeight: 17, overflow: 'hidden' }}>{th.count}</Text> : null}
              <View style={{ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 6 }}>
                {accounts.length > 1 && !route.accountId ? <View style={{ width: 7, height: 7, borderRadius: 2.5, backgroundColor: accDot(c, accIdx) }} /> : null}
                {th.has_attachments ? <Icon name="attach" size={14} color={ink3} /> : null}
                {th.flagged ? <Icon name="star" size={14} color={hl ? c.selInk : c.warn} filled /> : null}
                <Text style={{ fontSize: phone ? 15 : 13.5, color: th.unread && !hl ? c.accent : ink3, fontWeight: th.unread ? '600' : '400' }}>{fmtShort(th.date)}</Text>
              </View>
            </View>
            <Text numberOfLines={1} style={{ fontSize: phone ? 15 : 14.5, lineHeight: 20, fontWeight: th.unread ? '600' : '400', color: ink }}>{th.subject || t('nosubject')}</Text>
            <Text numberOfLines={phone ? 2 : 1} style={{ fontSize: phone ? 15 : 14.5, lineHeight: 20, color: ink3 }}>
              {chips.length ? <>{chips.map((ch, i) => <React.Fragment key={i}>{ch}{' '}</React.Fragment>)}</> : null}
              {th.snippet}
            </Text>
          </View>
        </Pressable>
        {otp ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: phone ? 78 : 72, paddingBottom: 10, marginTop: -4, marginHorizontal: phone ? 0 : 8, borderBottomLeftRadius: phone ? 0 : 12, borderBottomRightRadius: phone ? 0 : 12, backgroundColor: hl ? c.selBg : c.base }}>
                <Text accessibilityLabel={`${t('otp.label')}: ${otp.code}`} style={{ fontSize: 17, fontWeight: '600', letterSpacing: 2.4, color: ink, fontFamily: 'monospace' }}>{otp.code}</Text>
                <Pressable accessibilityRole="button" onPress={() => copyText(otp.code).then((ok) => notify(t(ok ? 'otp.copied' : 'otp.failed')))}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, minHeight: 30, borderRadius: 99, backgroundColor: hl ? 'rgba(255,255,255,.22)' : c.accentSoft, opacity: pressed ? 0.6 : 1 })}>
                  <Icon name="copy" size={15} color={hl ? c.selInk : c.accent} />
                  <Text style={{ fontSize: 13.5, fontWeight: '600', color: hl ? c.selInk : c.accent }}>{t('otp.copy')}</Text>
                </Pressable>
              </View>
            ) : null}
        {phone || !hl ? <View style={{ height: hair, backgroundColor: c.line, marginLeft: phone ? 78 : 74, marginRight: phone ? 0 : 20 }} /> : null}
      </Animated.View>
    </View>
  );
}
