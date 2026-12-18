// Araç listeleri (liste sütununda açılır; web/js/tools.js karşılığı): Abonelikler (API.md §17.1), Ekler (§17.2).
// Ayrıca liste içi satırlar: onay bekleyen göndericiler (Screener, §11) ve gönderim kuyruğu (§9).
// Gönderen adı, dosya adı, konu hep metin olarak basılır.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Linking, Pressable, ScrollView, View } from 'react-native';
import { Text } from '../text';
import { t, errText } from '../i18n';
import { useTheme, card, radius, screenBg, size, space, type } from '../theme';
import { fmtFull, fmtShort, fmtSize, nameOf } from '../format';
import { Avatar, Empty, Haps, Icon, IconButton } from '../ui';
import { useNavHeader } from '../nav';
import { qs, type Addr, type KumruClient } from '../api';

export type Notify = (s: string, action?: { label: string; run: () => void }) => void;
export const TOOL_BOXES = ['subs', 'files'];

// unsubscribe: API.md "null olmaz" der ama motor çıkış başlığını ayrıştıramazsa (köşeli parantezsiz adres, bozuk mailto) null döner.
export type Sub = { email: string; name: string; count: number; latest_date: number | null; in_inbox: number; unread: number; unsubscribe: Unsub | null; newsletter_rule_id: number | null };
export type FileItem = { id: number; filename: string; size: number; type: string; state?: string; thread_id: number; subject: string; from: Addr; date: number };
export type Pending = { email: string; name: string; count: number; latest_date: number; latest_subject: string };
export type OutboxItem = { id: number; send_at: number; status: 'queued' | 'sending' | 'failed'; error: string | null; to: Addr[]; subject: string };

/**
 * Gönderenden gelen bağlantı (List-Unsubscribe). Yalnız sade https adresi kabul edilir: kullanıcı adı/parola (@), ters eğik
 * çizgi, boşluk/denetim karakteri, % kodlu ya da Unicode ana bilgisayar reddedilir; yoksa gösterilen ana bilgisayar ile açılan
 * farklı olabilir (https://banka.example@kotu.example). Ana bilgisayar URL ayrıştırıcısıyla da doğrulanır: gösterilen = açılan.
 */
export function safeHttps(u?: string | null): { url: string; host: string } | null {
  if (!u || /[\\\s\x00-\x1f\x7f]/.test(u)) return null;
  const m = /^https:\/\/([a-z0-9.-]+)(:\d{1,5})?(?=[/?#]|$)/i.exec(u);
  if (!m || /^[.-]|\.\.|[.-]$/.test(m[1])) return null;
  const host = m[1].toLowerCase();
  try {
    const p = new URL(u);
    if (p.protocol !== 'https:' || p.username || p.password || p.hostname.toLowerCase() !== host) return null;
  } catch { return null; }
  return { url: u, host };
}
export const openHttps = (u?: string | null) => { const s = safeHttps(u); if (s) Linking.openURL(s.url).catch(() => {}); };
export const hostOf = (u?: string | null) => safeHttps(u)?.host || '';

export type Unsub = { message_id: number; one_click: boolean; url: string | null; mailto: { to: string } | null };
/** Çıkış sorusu (onaydan önce gösterilir). Yalnız güvensiz bağlantı varsa null: düğme gösterilmez. */
export function unsubQuestion(u: Unsub | null | undefined, who: string): string | null {
  if (!u) return null;
  if (u.one_click) return t('unsub.oneclick', { who });
  if (u.mailto) return t('unsub.mailto.any', { who, to: u.mailto.to || '' });
  return safeHttps(u.url) ? t('unsub.link', { who, host: hostOf(u.url) }) : null;
}
/** Onaydan sonra abonelikten çık (API.md §11): tek tık / posta ile (geri alınabilir) / yalnız bağlantı (tarayıcıda açılır). */
export async function unsubscribe(client: KumruClient, u: Unsub, who: string, notify: Notify) {
  if (!u.one_click && !u.mailto) { openHttps(u.url); return; }
  try {
    const r = await client.request<{ ok: boolean; method: string; outbox_id?: number }>('POST', '/api/unsubscribe', { message_id: u.message_id, method: u.one_click ? 'one_click' : 'mailto' });
    if (r.method === 'mailto' && r.outbox_id) {
      const id = r.outbox_id;
      notify(t('send.sending'), { label: t('undo'), run: () => { client.cancelSend(id).then(() => notify(t('outbox.cancelled'))).catch((e) => notify(errText(e))); } });
    } else if (r.ok) notify(t('unsub.done', { who }));
    else if (safeHttps(u.url)) notify(t('unsub.refused', { host: hostOf(u.url) }), { label: t('unsub.open'), run: () => openHttps(u.url) });
    else notify(t('err.unsubscribe_failed'));
  } catch (e) { notify(errText(e as Error)); }
}

/** Küçük satır düğmesi: 36 pt görünür, hitSlop ile 44 pt dokunma alanı. */
export function Pill({ label, onPress, primary, a11y, disabled }: { label: string; onPress: () => void; primary?: boolean; a11y?: string; disabled?: boolean }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y || label} accessibilityState={{ disabled: !!disabled }} onPress={onPress} disabled={disabled} hitSlop={4}
      style={({ pressed }) => [primary ? { backgroundColor: c.ink } : { backgroundColor: c.tile }, { minHeight: 36, paddingHorizontal: space.l, borderRadius: radius.full, justifyContent: 'center', opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
      <Text numberOfLines={1} style={{ ...type.sub, fontWeight: '600', color: primary ? c.onInk : c.text }}>{label}</Text>
    </Pressable>
  );
}

/** Süzgeç çipleri (gelen kutusu sekmeleriyle aynı hap seçici). */
function Chips({ items, value, onChange }: { items: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ paddingBottom: space.m }}>
      <Haps scroll label={t('sf.title')} value={value} onChange={onChange} options={items.map(([k, label]) => ({ key: k, label }))} />
    </View>
  );
}

type ToolProps = {
  client: KumruClient; box: string; phone: boolean; notify: Notify; onOpen: (threadId: number) => void; onChanged?: () => void;
  /** Gezinme: dar ekranda çekmece, telefon sekme düzeninde "Kutular"a dönüş. native: başlık sistem çubuğunda (iOS). */
  onMenu?: () => void; onBoxes?: () => void; native?: boolean; reloadKey?: number;
  /** Görünen konuşma kimlikleri (Ekler); okuyucudaki önceki/sonraki bu sırayı izler. */
  onThreads?: (ids: number[]) => void;
};

const FILE_TYPES = ['image', 'pdf', 'document', 'spreadsheet', 'calendar', 'other'];
const FILE_ICON: Record<string, string> = { image: 'image', calendar: 'calendar', pdf: 'draft', document: 'draft', spreadsheet: 'summary', archive: 'archive' };

/** Abonelikler ve Ekler listesi. Ekran düzeni posta listesiyle aynı: büyük başlık, çipler, satırlar. Kutu değişince key ile yeniden kurulur. */
export function ToolList({ client, box, phone, notify, onOpen, onChanged, onMenu, onBoxes, native, reloadKey, onThreads }: ToolProps) {
  const { c } = useTheme();
  const subs = box === 'subs';
  const [filter, setFilter] = useState('');
  const [items, setItems] = useState<(Sub | FileItem)[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [ask, setAsk] = useState<string | null>(null);   // onay bekleyen "Çık" (gönderici adresi)

  const seq = useRef(0);   // yalnız en son istek sonucu yazar: hızlı süzgeç değişiminde eski yanıt ezmesin
  const load = useCallback(async (more = false) => {
    const mine = ++seq.current;
    try {
      if (subs) { const d = await client.request<{ subscriptions: Sub[] }>('GET', '/api/subscriptions'); if (mine !== seq.current) return; setItems(d.subscriptions); setCursor(null); }
      else {
        const q = qs({ limit: 50, type: filter || undefined, cursor: more ? cursor : undefined });
        const d = await client.request<{ attachments: FileItem[]; next_cursor: string | null }>('GET', `/api/attachments?${q}`);
        if (mine !== seq.current) return;
        setItems((o) => (more && o ? [...o, ...d.attachments] : d.attachments)); setCursor(d.next_cursor);
      }
      setError(null);
    } catch (e) { if (mine === seq.current) setError(e as Error); }
  }, [client, subs, filter, cursor]);
  useEffect(() => { onThreads?.(subs || !items ? [] : [...new Set((items as FileItem[]).map((a) => a.thread_id))]); }, [items]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setItems(null); load(false); }, [subs ? '' : filter]);   // eslint-disable-line react-hooks/exhaustive-deps -- abonelik süzgeci yerelde
  useEffect(() => { if (reloadKey) load(false); }, [reloadKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  const title = t(`box.${box}`);
  useNavHeader(native ? { title, large: true } : null);

  const leave = (s: Sub) => { setAsk(null); if (s.unsubscribe) unsubscribe(client, s.unsubscribe, s.name || s.email, notify); };
  const archiveAll = async (s: Sub) => {
    try {
      const r = await client.request<{ affected: number; undo_token: string | null }>('POST', '/api/subscriptions/archive', { email: s.email });
      const tok = r.undo_token;
      notify(t('subs.archived', { n: r.affected }), tok ? { label: t('undo'), run: () => { client.undo(tok).then(() => { notify(t('undo.done')); load(false); onChanged?.(); }).catch(() => notify(t('undo.expired'))); } } : undefined);
      load(false); onChanged?.();
    } catch (e) { notify(errText(e as Error)); }
  };

  // "Hep Bülten'e koy" (API.md §17.1): kural kurulur ya da (açıksa) silinir.
  const news = async (s: Sub) => {
    const who = s.name || s.email;
    try {
      if (s.newsletter_rule_id) { await client.request('DELETE', `/api/rules/${s.newsletter_rule_id}`); notify(t('subs.news.off', { who })); }
      else { await client.request('POST', '/api/rules', { description: `${who} → ${t('cat.newsletter')}`, rule: { match: { from: s.email }, category: 'newsletter' } }); notify(t('subs.news.on', { who })); }
      load(false); onChanged?.();
    } catch (e) { notify(errText(e as Error)); }
  };

  const chipItems: [string, string][] = subs
    ? [['', t('subs.all')], ['inbox', t('subs.inbox')], ['unread', t('subs.unread')]]
    : [['', t('subs.all')], ...FILE_TYPES.map((k) => [k, t(`files.t.${k}`)] as [string, string])];
  const shown = subs && items ? (items as Sub[]).filter((s) => (filter === 'inbox' ? s.in_inbox > 0 : filter === 'unread' ? s.unread > 0 : true)) : items;

  const header = (
    <View>
      {native ? null : onBoxes ? (
        <View style={{ paddingHorizontal: space.l, paddingTop: space.s, alignItems: 'flex-start' }}><IconButton circle name="folder" label={t('m.boxes')} onPress={onBoxes} /></View>
      ) : onMenu ? <View style={{ paddingHorizontal: space.l, paddingTop: space.s, alignItems: 'flex-start' }}><IconButton circle name="menu" label={t('nav')} onPress={onMenu} /></View>
        : <View style={{ height: space.l }} />}
      {native ? null : <Text accessibilityRole="header" numberOfLines={1}
        style={{ ...(phone ? type.large : type.title1), color: c.text, paddingHorizontal: space.edge, paddingTop: space.s, paddingBottom: space.s }}>{title}</Text>}
      {subs ? <Text style={{ ...type.sub, color: c.text3, paddingHorizontal: space.l, paddingBottom: space.m }}>{t('subs.note')}</Text> : null}
      <Chips items={chipItems} value={filter} onChange={setFilter} />
    </View>
  );
  const footer = error ? <Empty icon="alert" warn title={t('list.error')} detail={errText(error)} action={{ label: t('retry'), run: () => { setError(null); load(false); } }} />
    : !shown ? <Text style={{ textAlign: 'center', color: c.text3, padding: space.xxl }}>{t('loading')}</Text>
    : !shown.length ? (filter ? <Empty icon="search" title={t('empty.search.t')} detail={t('tool.nomatch')} />
      : <Empty icon={subs ? 'news' : 'attach'} title={t(subs ? 'subs.empty.t' : 'files.empty.t')} detail={t(subs ? 'subs.empty.d' : 'files.empty.d')} />)
    : <Text style={{ textAlign: 'center', color: c.text3, paddingTop: space.l, paddingBottom: 110 }}>{cursor ? t('loading') : t(subs ? 'subs.total' : 'files.total', { n: shown.length })}</Text>;

  return (
    <View style={{ flex: 1, ...screenBg(c) }}>
      <FlatList data={error ? [] : shown || []} keyExtractor={(x) => (subs ? (x as Sub).email : String((x as FileItem).id))}
        contentInsetAdjustmentBehavior={native ? 'automatic' : undefined} ListHeaderComponent={header} ListFooterComponent={footer}
        onEndReachedThreshold={0.5} onEndReached={() => { if (!subs && cursor) load(true); }}
        renderItem={({ item }) => (subs
          ? <SubRow s={item as Sub} asking={ask === (item as Sub).email} onAsk={() => setAsk((item as Sub).email)} onCancel={() => setAsk(null)} onLeave={() => leave(item as Sub)} onArchive={() => archiveAll(item as Sub)} onNews={() => news(item as Sub)} />
          : <FileRow a={item as FileItem} onPress={() => onOpen((item as FileItem).thread_id)} />)} />
    </View>
  );
}

const rowBox = (_c: ReturnType<typeof useTheme>['c']) => ({ flex: 1, minWidth: 0, gap: 2 });
// Satır kartı (gelen kutusu satırlarıyla aynı yüzey)
const rowCard = (c: ReturnType<typeof useTheme>['c']) => ({ ...card(c, radius.card), flexDirection: 'row' as const, gap: space.m, padding: space.l, marginHorizontal: space.l, marginBottom: space.s });

function SubRow({ s, asking, onAsk, onCancel, onLeave, onArchive, onNews }: { s: Sub; asking: boolean; onAsk: () => void; onCancel: () => void; onLeave: () => void; onArchive: () => void; onNews: () => void }) {
  const { c } = useTheme();
  const who = s.name || s.email, u = s.unsubscribe;
  const meta = [t('subs.count', { n: s.count }), s.in_inbox ? t('subs.in_inbox', { n: s.in_inbox }) : '', s.unread ? t('n.unread', { n: s.unread }) : ''].filter(Boolean).join(' · ');
  const question = unsubQuestion(u, who);
  return (
    <View style={rowCard(c)}>
      <Avatar who={s} size={40} />
      <View style={rowBox(c)}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
          <Text numberOfLines={1} style={{ ...type.body, flex: 1, fontWeight: '600', color: c.text }}>{who}</Text>
          <Text style={{ ...type.foot, color: c.text3 }}>{fmtShort(s.latest_date)}</Text>
        </View>
        {s.name ? <Text numberOfLines={1} style={{ ...type.sub, color: c.text3 }}>{s.email}</Text> : null}
        <Text numberOfLines={2} style={{ ...type.foot, color: c.text2 }}>{meta}</Text>
        {asking ? (
          <View accessibilityLiveRegion="polite" style={{ marginTop: space.s, padding: space.m, gap: space.s, borderRadius: radius.tile, backgroundColor: c.tile }}>
            <Text style={{ ...type.sub, color: c.text }}>{question}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
              <Pill primary label={t(!u?.one_click && !u?.mailto ? 'unsub.open' : 'unsub.ok')} onPress={onLeave} />
              <Pill label={t('cancel')} onPress={onCancel} />
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.s }}>
            {question ? <Pill label={t('subs.leave')} a11y={t('subs.leave.h', { who })} onPress={onAsk} /> : null}
            <Pill primary={!!s.newsletter_rule_id} label={t('subs.news')} a11y={t('subs.news.h')} onPress={onNews} />
            {s.in_inbox ? <Pill label={t('subs.archive')} a11y={t('subs.archive.h', { n: s.in_inbox })} onPress={onArchive} /> : null}
          </View>
        )}
      </View>
    </View>
  );
}

function FileRow({ a, onPress }: { a: FileItem; onPress: () => void }) {
  const { c } = useTheme();
  const sub = `${nameOf(a.from)} · ${fmtSize(a.size)}${a.state === 'remote' ? ` · ${t('file.remote')}` : ''}`;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${a.filename}. ${nameOf(a.from)}. ${t('files.goto')}`} onPress={onPress}
      style={({ pressed }) => [rowCard(c), { transform: [{ scale: pressed ? 0.985 : 1 }] }]}>
      <View style={{ width: size.icon, height: size.icon, borderRadius: size.icon / 2, backgroundColor: c.tile, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={FILE_ICON[a.type] || 'attach'} size={20} color={c.text2} />
      </View>
      <View style={rowBox(c)}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
          <Text numberOfLines={1} style={{ ...type.body, flex: 1, fontWeight: '600', color: c.text }}>{a.filename}</Text>
          <Text style={{ ...type.foot, color: c.text3 }}>{fmtShort(a.date)}</Text>
        </View>
        <Text numberOfLines={1} style={{ ...type.sub, color: c.text2 }}>{sub}</Text>
        <Text numberOfLines={1} style={{ ...type.sub, color: c.text3 }}>{a.subject || t('nosubject')}</Text>
      </View>
    </Pressable>
  );
}

/** "Onay bekleyenler" kutusunun başı: ilk kez yazan göndericiler, Kabul et / Reddet. Karar "Geri al" ile pending'e döner. */
export function ScreenerSenders({ senders, decide }: { senders: Pending[]; decide: (s: Pending, d: 'accept' | 'block') => void }) {
  const { c } = useTheme();
  if (!senders.length) return null;
  return (
    <View style={{ paddingBottom: space.s }}>
      <Text style={{ ...type.sub, color: c.text3, paddingHorizontal: space.l, paddingBottom: space.xs }}>{t('screener.note')}</Text>
      {senders.map((s) => (
        <View key={s.email} style={rowCard(c)}>
          <Avatar who={s} size={40} />
          <View style={rowBox(c)}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
              <Text numberOfLines={1} style={{ ...type.body, flex: 1, fontWeight: '600', color: c.text }}>{s.name || s.email}</Text>
              <Text style={{ ...type.foot, color: c.text3 }}>{fmtShort(s.latest_date)}</Text>
            </View>
            {s.name ? <Text numberOfLines={1} style={{ ...type.sub, color: c.text3 }}>{s.email}</Text> : null}
            <Text numberOfLines={1} style={{ ...type.sub, color: c.text2 }}>{s.latest_subject || t('nosubject')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.s }}>
              <Pill primary label={t('screener.accept')} a11y={`${t('screener.accept')}: ${s.name || s.email}`} onPress={() => decide(s, 'accept')} />
              <Pill label={t('screener.block')} a11y={`${t('screener.block')}: ${s.name || s.email}`} onPress={() => decide(s, 'block')} />
            </View>
          </View>
        </View>
      ))}
      <Text style={{ ...type.foot, fontWeight: '600', color: c.text3, paddingHorizontal: space.l, paddingTop: space.l }}>{t('screener.mails')}</Text>
    </View>
  );
}

export function outboxError(err: string | null): string {
  const e = String(err || '');
  if (e.startsWith('rejected:')) return t('outbox.err.rejected', { who: e.slice(9).trim() });
  if (e === 'attachment_missing') return t('outbox.err.attachment');
  if (e === 'interrupted') return t('outbox.err.interrupted');
  return t('outbox.err.other', { err: e });
}

/** Giden kutusu satırı: zamanlanan / gönderilemeyen posta; Vazgeç (taslağa döner), Yeniden dene. */
export function OutboxRow({ o, onCancel, onRetry }: { o: OutboxItem; onCancel: () => void; onRetry: () => void }) {
  const { c } = useTheme();
  const failed = o.status === 'failed';
  // Gönderim sırasında kapanan posta gitmiş olabilir: yeniden denemeden önce kısa onay (iki kez gitmesin).
  const [asking, setAsking] = useState(false);
  return (
    <View style={rowCard(c)}>
      <View style={{ width: size.icon, height: size.icon, borderRadius: size.icon / 2, backgroundColor: failed ? c.dangerSoft : c.tile, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={failed ? 'alert' : 'clock'} size={18} color={failed ? c.danger : c.text2} />
      </View>
      <View style={rowBox(c)}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
          <Text numberOfLines={1} style={{ ...type.body, flex: 1, fontWeight: '500', color: c.text }}>{o.to.map(nameOf).join(', ') || t('draft.norecipient')}</Text>
          <Text style={{ ...type.foot, color: c.text3 }}>{fmtShort(o.send_at)}</Text>
        </View>
        <Text numberOfLines={1} style={{ ...type.sub, color: c.text }}>{o.subject || t('nosubject')}</Text>
        <Text style={{ ...type.sub, color: failed ? c.danger : c.text3 }}>
          {failed ? outboxError(o.error) : o.status === 'sending' ? t('outbox.sending') : t('outbox.scheduled', { when: fmtFull(o.send_at) })}
        </Text>
        {asking ? (
          <View accessibilityLiveRegion="polite" style={{ marginTop: space.s, padding: space.m, gap: space.s, borderRadius: radius.tile, backgroundColor: c.tile }}>
            <Text style={{ ...type.sub, color: c.text }}>{t('outbox.retry.q')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
              <Pill primary label={t('outbox.retry.ok')} onPress={() => { setAsking(false); onRetry(); }} />
              <Pill label={t('cancel')} onPress={() => setAsking(false)} />
            </View>
          </View>
        ) : o.status !== 'sending' ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.s }}>
            {failed ? <Pill primary label={t('outbox.retry')} onPress={o.error === 'interrupted' ? () => setAsking(true) : onRetry} /> : null}
            <Pill label={t(failed ? 'outbox.todraft' : 'outbox.cancel')} onPress={onCancel} />
          </View>
        ) : null}
      </View>
    </View>
  );
}
