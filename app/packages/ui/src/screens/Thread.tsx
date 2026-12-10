// Konuşma okuma: konu, çipler, güvenlik uyarısı, postalar (eski kapalı, son/okunmamış açık), ekler, doğrulama kodu, eylemler.
import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { t, errText } from '../i18n';
import { useTheme, hair, card, space, font } from '../theme';
import { fmtFull, fmtShort, fmtSize, nameOf } from '../format';
import { Avatar, Chip, Empty, Icon, IconButton } from '../ui';
import { Pager } from '../motion';
import { nativeChrome, useNavHeader } from '../nav';
import { QuickReply, type Option } from './Mobile';
import { MailBody } from './MailBody';
import { Pill, unsubQuestion, unsubscribe, type Notify } from './Tools';
import { ThreadAi, useThreadAi, type AiAct, type AiState } from './Ai';
import { copyText } from '../clipboard';
import { ApiError, type Account, type AiSource, type KumruClient, type Message, type Thread as Th } from '../api';

type Props = {
  client: KumruClient; id: number; phone: boolean; accounts: Account[]; backLabel?: string; onBack?: () => void;
  act: (action: string, ids: number[]) => void; onReply: (mode: 'reply' | 'reply_all' | 'forward', m: Message) => void; notify: Notify; reloadKey: number;
  /** Telefon: alttan hızlı yanıt, "Diğer eylemler" alt sayfası, yana kaydırarak önceki/sonraki konuşma. */
  /** AI durumu: konuşmanın AI çubuğu (özet, yanıt öner, çevir, sor) ya da kapalıyken "AI'yı aç". */
  ai?: AiState; onAsk?: () => void;
  mobile?: { aiDraft: boolean; onMore: (th: Th) => void; onAiMenu?: (acts: AiAct[]) => void; options: (th: Th) => Option[]; onSent: (id: number) => void; onPrev?: () => void; onNext?: () => void };
};

export function ThreadView({ client, id, phone, accounts, backLabel, onBack, act, onReply, notify, reloadKey, mobile, ai, onAsk }: Props) {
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
  // Otomatik/bildirim postasına (no-reply, Bildirim/Bülten, doğrulama kodu) hızlı yanıt ve yanıt önerisi anlamsız; yanıt üst çubuktan yine mümkün.
  const canReply = !!last && !mine.has(last.from.email.toLowerCase()) && !last.otp && !th?.otp && th?.category !== 'notification' && th?.category !== 'newsletter'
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
    { icon: 'mail', label: t('act.unread'), run: () => act('unread', [id]) },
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
      { label: t('act.unread'), sf: 'envelope.badge', run: () => act('unread', [id]) },
      ...mobile!.options(th).map((o) => ({ label: o.label, sf: o.sf, danger: o.danger, run: o.run })),
    ] },
  ] : [] } : null);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {native ? null : <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 4, backgroundColor: c.barBg, borderBottomWidth: hair, borderBottomColor: c.line }}>
        {onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('back')} onPress={onBack} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingRight: 8, flexShrink: 1 }}>
            <Icon name="back" size={24} color={c.accent} />
            <Text numberOfLines={1} style={{ fontSize: 17, color: c.accent }}>{backLabel}</Text>
          </Pressable>
        ) : null}
        <View style={{ flex: 1 }} />
        {!phone || mobile ? tools.map((x) => <IconButton key={x.icon} name={x.icon} label={x.label} onPress={x.run} />) : null}
      </View>}
      {err ? <Empty icon="alert" warn title={err} /> : !data ? <Text style={{ color: c.text3, textAlign: 'center', padding: 32 }}>{t('loading')}</Text> : (
        <Pager onPrev={mobile?.onPrev} onNext={mobile?.onNext}>
        <ScrollView ref={scroll} keyboardDismissMode="interactive" contentContainerStyle={{ padding: phone ? 12 : 24, paddingBottom: mobile ? 24 : phone ? 110 : 72, maxWidth: 800, width: '100%', alignSelf: 'center' }}>
          <OtpCard messages={data.messages} phone={phone} notify={notify} />
          <Text accessibilityRole="header" selectable style={{ fontSize: phone ? 24 : 26, fontWeight: '700', letterSpacing: -0.5, color: c.text, paddingHorizontal: 4 }}>{th!.subject || t('nosubject')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12, marginBottom: 6, paddingHorizontal: 2 }}>
            {th!.category ? <Chip text={t(`cat.${th!.category}`)} /> : null}
            {th!.needs_reply ? <Chip text={t('row.needs_reply')} tone="reply" /> : null}
            {th!.muted ? <Chip text={t('row.muted')} /> : null}
          </View>
          {th!.reminded ? (
            <View accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, marginVertical: space.s, padding: space.m, borderRadius: 12, backgroundColor: c.warnSoft }}>
              <Icon name="bell" size={18} color={c.warn} />
              <Text style={{ flex: 1, fontSize: font.sub, color: c.text }}>{t('remind.due')}</Text>
              <Pill label={t('ok')} a11y={`${t('ok')}: ${t('remind.due')}`} onPress={dismiss} />
            </View>
          ) : null}
          {ai ? <ThreadAi client={client} th={th!} messages={data.messages} ai={ai} state={aiS} onQuote={showQuote} onMenu={mobile?.onAiMenu ? () => mobile.onAiMenu!(aiS.acts) : undefined} /> : null}
          {data.messages.map((m) => (
            <MessageCard key={m.id} m={m} me={mine.has(m.from.email.toLowerCase())} open={open.has(m.id)} phone={phone}
              onLayoutY={(y) => { cardY.current[m.id] = y; }} quote={quote?.message_id === m.id ? quote : null} clearQuote={() => setQuote(null)}
              onQuoteY={(y) => scroll.current?.scrollTo({ y: Math.max(0, (cardY.current[m.id] || 0) + y - 96), animated: true })}
              toggle={() => setOpen((s) => { const n = new Set(s); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })}
              onReply={onReply} notify={notify} onUnsub={() => unsub(m)} onUnblock={() => unblock(m)}
              showImages={() => load(true)}
              alwaysImages={() => client.allowImages(m.from.email).then(() => { notify(t('img.always.done', { who: nameOf(m.from) })); load(); }).catch(() => notify(t('err.internal')))} />
          ))}
        </ScrollView>
        </Pager>
      )}
      {mobile && last && canReply ? (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <QuickReply key={last.id} client={client} last={last} aiDraft={mobile.aiDraft} suggest={suggest}
            auto={!!th?.needs_reply} setup={ai?.setup} onSent={mobile.onSent} notify={notify} />
        </KeyboardAvoidingView>
      ) : null}
      {phone && !mobile && data ? (
        <View style={{ position: 'absolute', left: 16, right: 16, bottom: 12, flexDirection: 'row', justifyContent: 'space-around', borderRadius: 99, backgroundColor: c.glass,
          borderWidth: hair, borderColor: c.line, shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 6 }}>
          {tools.map((x) => <IconButton key={x.icon} name={x.icon} label={x.label} onPress={x.run} size={25} style={{ minHeight: 56 }} />)}
        </View>
      ) : null}
    </View>
  );
}

function MessageCard({ m, me, open, phone, toggle, onReply, notify, showImages, alwaysImages, quote, clearQuote, onLayoutY, onQuoteY, onUnsub, onUnblock }: {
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
    <View onLayout={(e) => onLayoutY?.(e.nativeEvent.layout.y)} style={{ ...card(c, 18), paddingVertical: 10, paddingHorizontal: phone ? 12 : 14, marginTop: 8, paddingBottom: open ? 16 : 10 }}>
      {m.warning ? (
        <View accessibilityRole="alert" style={{ backgroundColor: m.warning.level === 'danger' ? c.dangerSoft : c.warnSoft, borderRadius: 12, padding: 12, marginBottom: 10, gap: 4 }}>
          <Text style={{ fontWeight: '700', color: m.warning.level === 'danger' ? c.danger : c.warn }}>{t(m.warning.level === 'danger' ? 'warn.title.danger' : 'warn.title')}</Text>
          {m.warning.reasons.map((r) => <Text key={r} style={{ color: c.text, fontSize: 14 }}>{t(`warn.${r}`, { claimed: m.warning?.claimed || '', email: m.from.email })}</Text>)}
          <Text style={{ color: c.text2, fontSize: 13.5 }}>{t('warn.advice')}</Text>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Avatar who={m.from} size={phone ? 42 : 40} />
        <Pressable accessibilityRole="button" accessibilityLabel={t('thread.msgFrom', { who })} accessibilityState={{ expanded: open }} onPress={toggle} style={{ flex: 1, minWidth: 0, minHeight: 44, justifyContent: 'center' }}>
          <Text numberOfLines={1} style={{ fontSize: 15.5, fontWeight: '600', color: c.text }}>{who}</Text>
          <Text numberOfLines={1} style={{ fontSize: 13.5, color: c.text3 }}>{open ? m.from.email : m.text.replace(/\s+/g, ' ').slice(0, 140)}</Text>
          <Text style={{ fontSize: 13, color: c.text3 }}>{open ? fmtFull(m.date) : fmtShort(m.date)}</Text>
        </Pressable>
        {open ? <IconButton name="reply" label={t('act.reply')} onPress={() => onReply('reply', m)} size={20} /> : null}
        {open && m.to.length + m.cc.length > 1 ? <IconButton name="replyAll" label={t('act.reply_all')} onPress={() => onReply('reply_all', m)} size={20} /> : null}
        {open ? <IconButton name="forward" label={t('act.forward')} onPress={() => onReply('forward', m)} size={20} /> : null}
      </View>
      {open ? (
        <View onLayout={(e) => { bodyY.current = e.nativeEvent.layout.y; }} style={{ gap: 10, marginTop: 10 }}>
          <Text numberOfLines={2} style={{ fontSize: 13.5, color: c.text3 }}>{t('thread.to', { who: [...m.to, ...m.cc].map(nameOf).join(', ') })}</Text>
          {!me && m.sender_status === 'blocked' ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s, backgroundColor: c.surface2, borderRadius: 12, padding: space.m }}>
              <Icon name="block" size={16} color={c.text2} />
              <Text style={{ flex: 1, minWidth: 160, fontSize: font.sub, color: c.text2 }}>{t('block.note')}</Text>
              <Pill label={t('block.undo')} onPress={onUnblock} />
            </View>
          ) : null}
          {question ? (asking ? (
            <View accessibilityLiveRegion="polite" style={{ padding: space.m, gap: space.s, borderRadius: 12, backgroundColor: c.surface2 }}>
              <Text style={{ fontSize: font.sub, color: c.text }}>{question}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
                <Pill primary label={t(m.list_unsubscribe!.one_click || m.list_unsubscribe!.mailto ? 'unsub.ok' : 'unsub.open')} onPress={() => { setAsking(false); onUnsub(); }} />
                <Pill label={t('cancel')} onPress={() => setAsking(false)} />
              </View>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.s }}>
              <Text style={{ fontSize: font.sub, color: c.text3 }}>{t('unsub.listmail')}</Text>
              <Pressable accessibilityRole="button" onPress={() => setAsking(true)} hitSlop={space.m} style={{ minHeight: 32, justifyContent: 'center' }}>
                <Text style={{ fontSize: font.sub, fontWeight: '600', color: c.accent }}>{t('unsub.title')}</Text>
              </Pressable>
            </View>
          )) : null}
          {m.remote_images > 0 && !m.images_shown ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, backgroundColor: c.surface2, borderRadius: 12, padding: 10 }}>
              <Icon name="eyeOff" size={16} color={c.text2} />
              <Text style={{ flex: 1, minWidth: 160, fontSize: 13.5, color: c.text2 }}>
                {t('img.hidden', { n: m.remote_images })}{m.trackers ? ` ${t('img.trackers', { n: m.trackers })}` : ''}
              </Text>
              <Pressable accessibilityRole="button" onPress={showImages} hitSlop={6}><Text style={{ color: c.accent, fontWeight: '600', fontSize: 13.5 }}>{t('img.show')}</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={alwaysImages} hitSlop={6}><Text style={{ color: c.accent, fontSize: 13.5 }}>{t('img.always')}</Text></Pressable>
            </View>
          ) : null}
          {quote ? <QuoteBody text={m.text} q={quote} onY={(y) => onQuoteY?.(bodyY.current + y)} onFull={() => clearQuote?.()} /> : <MailBody html={m.html_view} text={m.text} />}
          {files.length ? (
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: c.text3 }}>{t('attachments')}</Text>
              {files.map((a) => (
                <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.surface2, borderRadius: 12, paddingHorizontal: 12, minHeight: 44 }}>
                  <Icon name={a.mime.startsWith('image/') ? 'image' : 'attach'} size={18} color={c.text2} />
                  <Text numberOfLines={1} style={{ flex: 1, color: c.text, fontSize: 14.5 }}>{a.filename}</Text>
                  <Text style={{ color: c.text3, fontSize: 13 }}>{fmtSize(a.size)}</Text>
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
      style={({ pressed }) => ({ flexDirection: phone ? 'column' : 'row', alignItems: phone ? 'stretch' : 'center', gap: 12, backgroundColor: c.accentSoft, borderRadius: 16, padding: 16, marginBottom: 16, opacity: pressed ? 0.8 : 1 })}>
      <View style={{ flex: phone ? undefined : 1 }}>
        <Text style={{ fontSize: 14, color: c.text2 }}>{t('otp.label')}</Text>
        <Text selectable style={{ fontSize: 36, fontWeight: '700', letterSpacing: 6, color: c.text, fontFamily: 'monospace', fontVariant: ['tabular-nums'] }}>{m.otp}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, minHeight: 44, borderRadius: 99, backgroundColor: c.accentFill }}>
        <Icon name={done ? 'check' : 'copy'} size={18} color={c.onAccent} />
        <Text style={{ color: c.onAccent, fontWeight: '600', fontSize: 16 }}>{t(done ? 'otp.copied' : 'otp.copy')}</Text>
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
  const body = { fontSize: 15.5, lineHeight: 24, color: c.text };
  const report = () => onY(y.current.box + y.current.mark);
  return (
    <View onLayout={(e) => { y.current.box = e.nativeEvent.layout.y; report(); }} style={{ gap: 8 }}>
      {at < 0 ? <Text selectable style={body}>{text}</Text> : (
        <>
          {at > 0 ? <Text selectable style={body}>{text.slice(0, at).trimEnd()}</Text> : null}
          <Text selectable accessibilityLabel={`${t('quote.t')}: ${q.quote}`} onLayout={(e) => { y.current.mark = e.nativeEvent.layout.y; report(); }}
            style={{ ...body, backgroundColor: c.warnSoft, borderLeftWidth: 3, borderLeftColor: c.warn, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 4 }}>{q.quote}</Text>
          {text.slice(at + q.quote.length).trim() ? <Text selectable style={body}>{text.slice(at + q.quote.length).trimStart()}</Text> : null}
        </>
      )}
      <Pressable accessibilityRole="button" onPress={onFull} hitSlop={8} style={{ alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' }}>
        <Text style={{ color: c.accent, fontSize: 14.5 }}>{t('quote.full')}</Text>
      </Pressable>
    </View>
  );
}
