// Konuşma okuma: konu, çipler, güvenlik uyarısı, postalar (eski kapalı, son/okunmamış açık), ekler, doğrulama kodu, eylemler.
import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { Text } from '../text';
import { t, errText } from '../i18n';
import { useTheme, card, radius, screenBg, size, space, type } from '../theme';
import { fmtFull, fmtShort, fmtSize, nameOf } from '../format';
import { Avatar, Chip, Empty, Icon, IconButton } from '../ui';
import { Pager, Sheet } from '../motion';
import { ContactCard, InviteCard, VipBadge } from './People';
import { nativeChrome, useNavHeader } from '../nav';
import { QuickReply, type Option } from './Mobile';
import { MailBody } from './MailBody';
import { Pill, unsubQuestion, unsubscribe, type Notify } from './Tools';
import { ThreadAi, useThreadAi, type AiAct, type AiState } from './Ai';
import { copyText } from '../clipboard';
import { ApiError, type Account, type Addr, type AiSource, type KumruClient, type Message, type Thread as Th } from '../api';

type Props = {
  client: KumruClient; id: number; phone: boolean; accounts: Account[]; backLabel?: string; onBack?: () => void;
  act: (action: string, ids: number[]) => void; onReply: (mode: 'reply' | 'reply_all' | 'forward', m: Message) => void; notify: Notify; reloadKey: number;
  /** Telefon: alttan hızlı yanıt, "Diğer eylemler" alt sayfası, yana kaydırarak önceki/sonraki konuşma. */
  /** AI durumu: konuşmanın AI çubuğu (özet, yanıt öner, çevir, sor) ya da kapalıyken "AI'yı aç". */
  ai?: AiState; onAsk?: () => void;
  /** Kişi kartındaki "Postalarını göster": arama sorgusuyla listeye döner. */
  onSearch?: (q: string) => void;
  mobile?: { aiDraft: boolean; onMore: (th: Th) => void; onAiMenu?: (acts: AiAct[]) => void; options: (th: Th) => Option[]; onSent: (id: number) => void; onPrev?: () => void; onNext?: () => void };
};

export function ThreadView({ client, id, phone, accounts, backLabel, onBack, act, onReply, notify, reloadKey, mobile, ai, onAsk, onSearch }: Props) {
  const { c } = useTheme();
  const [data, setData] = useState<{ thread: Th; messages: Message[]; auto_summary?: boolean } | null>(null);
  // Özet dayanağı: o posta düz metin olarak açılır, alıntı vurgulanır ve oraya kaydırılır.
  const [quote, setQuote] = useState<AiSource | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const cardY = useRef<Record<number, number>>({});
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [suggest, setSuggest] = useState(0);   // "Yanıt öner" basıldı: alttaki yanıt kutusu önerileri yükler
  const mine = new Set(accounts.map((a) => a.email.toLowerCase()));
  const [who, setWho] = useState<Addr | null>(null);   // kişi kartı açık

  const load = async (images = false) => {
    try {
      const d = await client.thread(id, images);
      setData(d); setErr(null);
      if (!images) {
        const last = d.messages[d.messages.length - 1];
        setOpen(new Set(d.messages.filter((m) => !m.seen || m === last).map((m) => m.id)));
        // Sunucu kendiliğinden okundu yapmaz (API.md §7): açınca biz işaretleriz.
        if (d.thread.unread) client.act('read', { thread_ids: [id] }).catch(() => {});
      }
    } catch (e) { setErr(t(e instanceof ApiError && e.code === 'not_found' ? 'thread.gone' : 'thread.error')); }
  };
  useEffect(() => { setData(null); setErr(null); load(); }, [id]);
  useEffect(() => { if (reloadKey) load(); }, [reloadKey]);

  const th = data?.thread;
  const last = data?.messages[data.messages.length - 1];
  // Otomatik/bildirim postasına (no-reply, Bildirim/Bülten, doğrulama kodu) ve takvim davetine (davet kartı yanıtlar) hızlı yanıt ve
  // yanıt önerisi anlamsız; yanıt üst çubuktan yine mümkün.
  const canReply = !!last && !last.calendar && !mine.has(last.from.email.toLowerCase()) && !last.otp && !th?.otp && th?.category !== 'notification' && th?.category !== 'newsletter'
    && !/(^|[._-])(no-?reply|do-?not-?reply|bildirim|notifications?)([._-]|@)/i.test(last.from.email);
  const aiS = useThreadAi(data?.messages, ai, canReply && mobile?.aiDraft ? () => setSuggest((n) => n + 1) : undefined, onAsk, !!data?.auto_summary);
  // Yanıt gelmedi hatırlatmasını kapat ("Tamam", API.md §17.6); engeli kaldır (§17.3); abonelikten çık (§11, onaydan sonra).
  const dismiss = () => client.request('POST', '/api/threads/remind/dismiss', { thread_ids: [id] }).then(() => load(), (e) => notify(errText(e)));
  const unblock = (m: Message) => client.request('POST', '/api/senders/block', { email: m.from.email, blocked: false })
    .then(() => { notify(t('block.undone', { who: nameOf(m.from) })); load(); }, (e) => notify(errText(e)));
  const unsub = (m: Message) => { if (m.list_unsubscribe) unsubscribe(client, { message_id: m.id, ...m.list_unsubscribe }, nameOf(m.from), notify); };
  const showQuote = (s: AiSource) => { setOpen((o) => new Set(o).add(s.message_id)); setQuote({ ...s }); };
  const tools = th ? [
    th.folder_roles.includes('inbox') ? { icon: 'archive', label: t('act.archive'), run: () => act('archive', [id]) } : null,
    { icon: 'trash', label: t('act.trash'), run: () => act('trash', [id]) },
    // Telefonda "Okunmadı yap" ⋯ menüsünde (App moreOptions); üst çubukta yalnız geri, arşiv, çöp, ⋯.
    mobile ? null : { icon: 'mail', label: t('act.unread'), run: () => act('unread', [id]) },
    mobile ? { icon: 'more', label: t('m.more'), run: () => mobile.onMore(th) }
      : last ? { icon: 'reply', label: t('act.reply'), run: () => onReply('reply', last) } : null,
  ].filter(Boolean) as { icon: string; label: string; run: () => void }[] : [];

  // iOS telefon: geri (önceki ekranın adıyla), arşiv, sil ve "Diğer" menüsü sistemin üst çubuğunda; menü yerel UIMenu.
  const native = nativeChrome && !!mobile;
  useNavHeader(native ? { right: th ? [
    ...(th.folder_roles.includes('inbox') ? [{ key: 'archive', label: t('act.archive'), sf: 'archivebox', onPress: () => act('archive', [id]) }] : []),
    { key: 'trash', label: t('act.trash'), sf: 'trash', onPress: () => act('trash', [id]) },
    // Tek "AI tuşu": sistem menüsünde Özetle / Yanıt öner / Çevir / Sor.
    ...(aiS.acts.length ? [{ key: 'ai', label: t('ai.mark'), sf: 'sparkles', menu: aiS.acts.map((a) => ({ label: a.label, sf: 'sparkles', run: a.run })) }] : []),
    { key: 'more', label: t('m.more'), sf: 'ellipsis.circle', menu: [
      ...mobile!.options(th).map((o) => ({ label: o.label, sf: o.sf, danger: o.danger, run: o.run })),
    ] },
  ] : [] } : null);

  return (
    <View style={{ flex: 1, ...screenBg(c) }}>
      {/* Üst satır (Iconly): solda geri dairesi + önceki ekranın adı, sağda 44 pt nötr daire eylemler. */}
      {native ? null : <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: size.hit + space.l, paddingHorizontal: space.l }}>
        {onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('back')} onPress={onBack} hitSlop={space.s} style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, flexShrink: 1 }}>
            <View style={{ width: size.hit, height: size.hit, borderRadius: size.hit / 2, alignItems: 'center', justifyContent: 'center', ...card(c, radius.full), boxShadow: c.btnShadow } as never}>
              <Icon name="back" size={20} color={c.text} />
            </View>
            {/* Önceki ekranın adı (test: "geri düğmesi önceki ekranın adını taşır"); dar ekranda kısalır. */}
            <Text numberOfLines={1} style={{ ...type.sub, color: c.text3, flexShrink: 1 }}>{backLabel}</Text>
          </Pressable>
        ) : null}
        <View style={{ flex: 1 }} />
        {!phone || mobile ? tools.map((x) => <IconButton circle key={x.icon} name={x.icon} label={x.label} onPress={x.run} />) : null}
      </View>}
      {err ? <Empty icon="alert" warn title={err} /> : !data ? <Text style={{ ...type.sub, color: c.text3, textAlign: 'center', padding: space.xxl }}>{t('loading')}</Text> : (
        <Pager onPrev={mobile?.onPrev} onNext={mobile?.onNext}>
        <ScrollView ref={scroll} keyboardDismissMode="interactive" contentContainerStyle={{ paddingHorizontal: phone ? space.l : space.xl, paddingTop: space.s, paddingBottom: mobile ? space.xl : phone ? 110 : 72, maxWidth: 800, width: '100%', alignSelf: 'center' }}>
          <OtpCard messages={data.messages} phone={phone} notify={notify} />
          {/* Çipler başlığın üstünde küçük satır (Iconly: soluk üst satır + kalın başlık). */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space.s, paddingHorizontal: space.xs }}>
            {th!.category ? <Chip text={t(`cat.${th!.category}`)} /> : null}
            {th!.needs_reply ? <Chip text={t('row.needs_reply')} tone="reply" /> : null}
            {th!.muted ? <Chip text={t('row.muted')} /> : null}
            {th!.vip ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}><VipBadge /><Chip text={t('vip')} /></View> : null}
          </View>
          <Text accessibilityRole="header" selectable style={{ ...type.title1, color: c.text, paddingHorizontal: space.xs, marginBottom: space.m }}>{th!.subject || t('nosubject')}</Text>
          {th!.reminded ? (
            <View accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, marginVertical: space.s, padding: space.m, borderRadius: radius.tile, backgroundColor: c.warnSoft }}>
              <Icon name="bell" size={18} color={c.warn} />
              <Text style={{ ...type.sub, flex: 1, color: c.text }}>{t('remind.due')}</Text>
              <Pill label={t('ok')} a11y={`${t('ok')}: ${t('remind.due')}`} onPress={dismiss} />
            </View>
          ) : null}
          {ai ? <ThreadAi client={client} th={th!} messages={data.messages} ai={ai} state={aiS} onQuote={showQuote} onMenu={mobile?.onAiMenu ? () => mobile.onAiMenu!(aiS.acts) : undefined} /> : null}
          {data.messages.map((m) => (
            <MessageCard key={m.id} m={m} me={mine.has(m.from.email.toLowerCase())} open={open.has(m.id)} phone={phone}
              onLayoutY={(y) => { cardY.current[m.id] = y; }} quote={quote?.message_id === m.id ? quote : null} clearQuote={() => setQuote(null)}
              onQuoteY={(y) => scroll.current?.scrollTo({ y: Math.max(0, (cardY.current[m.id] || 0) + y - 96), animated: true })}
              toggle={() => setOpen((s) => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })}
              onReply={onReply} notify={notify} onUnsub={() => unsub(m)} onUnblock={() => unblock(m)} client={client} onContact={mine.has(m.from.email.toLowerCase()) ? undefined : () => setWho(m.from)}
              showImages={() => load(true)}
              alwaysImages={() => client.allowImages(m.from.email).then(() => { notify(t('img.always.done', { who: nameOf(m.from) })); load(); }).catch(() => notify(t('err.internal')))} />
          ))}
        </ScrollView>
        </Pager>
      )}
      {who ? (
        <Sheet onClosed={() => setWho(null)} scrim={c.scrim} style={{ backgroundColor: c.raised, borderTopLeftRadius: radius.block, borderTopRightRadius: radius.block, maxHeight: '86%' }}>
          <ContactCard client={client} who={who} notify={notify} onChanged={() => load()} onSearch={onSearch ? (q) => { setWho(null); onSearch(q); } : undefined} />
        </Sheet>
      ) : null}
      {mobile && last && canReply ? (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <QuickReply key={last.id} client={client} last={last} aiDraft={mobile.aiDraft} suggest={suggest}
            auto={!!th?.needs_reply} setup={ai?.setup} onSent={mobile.onSent} notify={notify} />
        </KeyboardAvoidingView>
      ) : null}
      {phone && !mobile && data ? (
        <View style={[card(c, radius.full), { position: 'absolute', left: space.edge, right: space.edge, bottom: space.m, flexDirection: 'row', justifyContent: 'space-around', backgroundColor: c.surface }] as never}>
          {tools.map((x) => <IconButton key={x.icon} name={x.icon} label={x.label} onPress={x.run} size={24} style={{ minHeight: size.fab }} />)}
        </View>
      ) : null}
    </View>
  );
}

function MessageCard({ m, me, open, phone, toggle, onReply, notify, showImages, alwaysImages, quote, clearQuote, onLayoutY, onQuoteY, onUnsub, onUnblock, client, onContact }: {
  client: KumruClient; onContact?: () => void;
  m: Message; me: boolean; open: boolean; phone: boolean; toggle: () => void; onReply: Props['onReply']; notify: Notify; onUnsub: () => void; onUnblock: () => void;
  showImages: () => void; alwaysImages: () => void;
  quote?: AiSource | null; clearQuote?: () => void; onLayoutY?: (y: number) => void; onQuoteY?: (y: number) => void;
}) {
  const { c } = useTheme();
  const bodyY = useRef(0);
  const files = m.attachments.filter((a) => !a.inline);
  const who = me ? t('me') : nameOf(m.from);
  const [asking, setAsking] = useState(false);   // "Abonelikten çık" onayı açık
  const question = !me && m.list_unsubscribe ? unsubQuestion({ message_id: m.id, ...m.list_unsubscribe }, nameOf(m.from)) : null;
  return (
    <View onLayout={(e) => onLayoutY?.(e.nativeEvent.layout.y)} style={{ ...card(c, radius.card), paddingVertical: space.m, paddingHorizontal: space.l, marginTop: space.s, paddingBottom: open ? space.l : space.m }}>
      {m.warning ? (
        <View accessibilityRole="alert" style={{ backgroundColor: m.warning.level === 'danger' ? c.dangerSoft : c.warnSoft, borderRadius: radius.tile, padding: space.m, marginBottom: space.m, gap: space.xs }}>
          <Text style={{ ...type.headline, fontWeight: '700', color: m.warning.level === 'danger' ? c.danger : c.warn }}>{t(m.warning.level === 'danger' ? 'warn.title.danger' : 'warn.title')}</Text>
          {m.warning.reasons.map((r) => <Text key={r} style={{ ...type.sub, color: c.text }}>{t(`warn.${r}`, { claimed: m.warning?.claimed || '', email: m.from.email })}</Text>)}
          <Text style={{ ...type.foot, color: c.text2 }}>{t('warn.advice')}</Text>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m }}>
        {onContact ? <Pressable accessibilityRole="button" accessibilityLabel={`${t('contact.open')}: ${who}`} onPress={onContact} hitSlop={space.xs}><Avatar who={m.from} size={size.avatar} /></Pressable> : <Avatar who={m.from} size={size.avatar} />}
        <Pressable accessibilityRole="button" accessibilityLabel={t('thread.msgFrom', { who })} accessibilityState={{ expanded: open }} onPress={toggle} style={{ flex: 1, minWidth: 0, minHeight: size.hit, justifyContent: 'center' }}>
          <Text numberOfLines={1} style={{ ...type.headline, color: c.text }}>{who}</Text>
          <Text numberOfLines={1} style={{ ...type.foot, color: c.text3 }}>{open ? m.from.email : m.text.replace(/\s+/g, ' ').slice(0, 140)}</Text>
          <Text style={{ ...type.foot, color: c.text3 }}>{open ? fmtFull(m.date) : fmtShort(m.date)}</Text>
        </Pressable>
        {open ? <IconButton name="reply" label={t('act.reply')} onPress={() => onReply('reply', m)} size={20} /> : null}
        {open && m.to.length + m.cc.length > 1 ? <IconButton name="replyAll" label={t('act.reply_all')} onPress={() => onReply('reply_all', m)} size={20} /> : null}
        {open ? <IconButton name="forward" label={t('act.forward')} onPress={() => onReply('forward', m)} size={20} /> : null}
      </View>
      {open ? (
        <View onLayout={(e) => { bodyY.current = e.nativeEvent.layout.y; }} style={{ gap: space.m, marginTop: space.m }}>
          <Text numberOfLines={2} style={{ ...type.foot, color: c.text3 }}>{t('thread.to', { who: [...m.to, ...m.cc].map(nameOf).join(', ') })}</Text>
          {!me && m.sender_status === 'blocked' ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s, backgroundColor: c.tile, borderRadius: radius.tile, padding: space.m }}>
              <Icon name="block" size={16} color={c.text2} />
              <Text style={{ ...type.sub, flex: 1, minWidth: 160, color: c.text2 }}>{t('block.note')}</Text>
              <Pill label={t('block.undo')} onPress={onUnblock} />
            </View>
          ) : null}
          {question ? (asking ? (
            <View accessibilityLiveRegion="polite" style={{ padding: space.m, gap: space.s, borderRadius: radius.tile, backgroundColor: c.tile }}>
              <Text style={{ ...type.sub, color: c.text }}>{question}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
                <Pill primary label={t(m.list_unsubscribe!.one_click || m.list_unsubscribe!.mailto ? 'unsub.ok' : 'unsub.open')} onPress={() => { setAsking(false); onUnsub(); }} />
                <Pill label={t('cancel')} onPress={() => setAsking(false)} />
              </View>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s }}>
              <Text style={{ ...type.sub, color: c.text3 }}>{t('unsub.listmail')}</Text>
              <Pressable accessibilityRole="button" onPress={() => setAsking(true)} hitSlop={space.m} style={{ minHeight: 32, justifyContent: 'center' }}>
                <Text style={{ ...type.sub, fontWeight: '600', color: c.accent }}>{t('unsub.title')}</Text>
              </Pressable>
            </View>
          )) : null}
          {m.remote_images > 0 && !m.images_shown ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s, backgroundColor: c.tile, borderRadius: radius.tile, padding: space.m }}>
              <Icon name="eyeOff" size={16} color={c.text2} />
              <Text style={{ ...type.foot, flex: 1, minWidth: 160, color: c.text2 }}>
                {t('img.hidden', { n: m.remote_images })}{m.trackers ? ` ${t('img.trackers', { n: m.trackers })}` : ''}
              </Text>
              <Pressable accessibilityRole="button" onPress={showImages} hitSlop={6}><Text style={{ ...type.foot, color: c.accent, fontWeight: '600' }}>{t('img.show')}</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={alwaysImages} hitSlop={6}><Text style={{ ...type.foot, color: c.accent }}>{t('img.always')}</Text></Pressable>
            </View>
          ) : null}
          {m.calendar ? <InviteCard client={client} messageId={m.id} cal={m.calendar} notify={notify} /> : null}
          {quote ? <QuoteBody text={m.text} q={quote} onY={(y) => onQuoteY?.(bodyY.current + y)} onFull={() => clearQuote?.()} /> : <MailBody html={m.html_view} text={m.text} />}
          {files.length ? (
            <View style={{ gap: space.s }}>
              <Text style={{ ...type.label, color: c.text3 }}>{t('attachments')}</Text>
              {files.map((a) => (
                <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, backgroundColor: c.tile, borderRadius: radius.tile, paddingHorizontal: space.m, minHeight: size.hit + 8 }}>
                  <Icon name={a.mime.startsWith('image/') ? 'image' : 'attach'} size={18} color={c.text2} />
                  <Text numberOfLines={1} style={{ ...type.sub, flex: 1, color: c.text }}>{a.filename}</Text>
                  <Text style={{ ...type.foot, color: c.text3 }}>{fmtSize(a.size)}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Doğrulama kodu: konuşmanın en üstünde büyük kart (en yeni postadaki kod; motor yerelde, AI'sız bulur). Tek dokunuşla kopyalar. */
function OtpCard({ messages, phone, notify }: { messages: Message[]; phone: boolean; notify: (s: string) => void }) {
  const { c } = useTheme();
  const [done, setDone] = useState(false);
  const m = [...messages].reverse().find((x) => x.otp);
  useEffect(() => { if (!done) return; const h = setTimeout(() => setDone(false), 2000); return () => clearTimeout(h); }, [done]);
  if (!m?.otp) return null;
  const copy = () => copyText(m.otp!).then((ok) => { if (ok) setDone(true); notify(t(ok ? 'otp.copied' : 'otp.failed')); });
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${t('otp.label')}: ${m.otp}. ${t('otp.copy')}`} onPress={copy}
      style={({ pressed }) => [card(c, radius.card), { flexDirection: phone ? 'column' : 'row', alignItems: phone ? 'stretch' : 'center', gap: space.m, padding: space.edge, marginBottom: space.l, transform: [{ scale: pressed ? 0.98 : 1 }] }] as never}>
      <View style={{ flex: phone ? undefined : 1 }}>
        <Text style={{ ...type.sub, color: c.text3 }}>{t('otp.label')}</Text>
        <Text selectable style={{ ...type.hero, letterSpacing: 6, color: c.text }}>{m.otp}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.s, paddingHorizontal: space.l, minHeight: size.hit + 8, borderRadius: radius.full, backgroundColor: c.ink }}>
        <Icon name={done ? 'check' : 'copy'} size={18} color={c.onInk} />
        <Text style={{ ...type.headline, color: c.onInk }}>{t(done ? 'otp.copied' : 'otp.copy')}</Text>
      </View>
    </Pressable>
  );
}

/** Özet dayanağı: postanın düz metni, alıntı vurgulu blokta (kaydırılabilsin diye ayrı blok). offset tutmazsa metinde aranır. */
export function quoteAt(text: string, q: { quote: string; offset: number }): number {
  return text.slice(q.offset, q.offset + q.quote.length) === q.quote ? q.offset : text.indexOf(q.quote);
}
function QuoteBody({ text, q, onY, onFull }: { text: string; q: AiSource; onY: (y: number) => void; onFull: () => void }) {
  const { c } = useTheme();
  const at = quoteAt(text, q), y = useRef({ box: 0, mark: 0 });
  const body = { ...type.read, color: c.text };
  const report = () => onY(y.current.box + y.current.mark);
  return (
    <View onLayout={(e) => { y.current.box = e.nativeEvent.layout.y; report(); }} style={{ gap: 8 }}>
      {at < 0 ? <Text selectable style={body}>{text}</Text> : (
        <>
          {at > 0 ? <Text selectable style={body}>{text.slice(0, at).trimEnd()}</Text> : null}
          <Text selectable accessibilityLabel={`${t('quote.t')}: ${q.quote}`} onLayout={(e) => { y.current.mark = e.nativeEvent.layout.y; report(); }}
            style={{ ...body, backgroundColor: c.warnSoft, borderLeftWidth: 3, borderLeftColor: c.warn, paddingHorizontal: space.s, paddingVertical: space.xs, borderRadius: space.xs }}>{q.quote}</Text>
          {text.slice(at + q.quote.length).trim() ? <Text selectable style={body}>{text.slice(at + q.quote.length).trimStart()}</Text> : null}
        </>
      )}
      <Pressable accessibilityRole="button" onPress={onFull} hitSlop={8} style={{ alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' }}>
        <Text style={{ ...type.sub, color: c.accent }}>{t('quote.full')}</Text>
      </Pressable>
    </View>
  );
}
