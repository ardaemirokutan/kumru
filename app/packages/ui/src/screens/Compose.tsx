// Yazma / yanıtlama: alıcı, bilgi, konu, düz metin gövde; ~2 sn gecikmeyle taslak kaydı (POST sonra PUT), gönder (kuyruk + geri al).
import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from '../text';
import { t, errText } from '../i18n';
import { useTheme, card, hair, radius, screenBg, size, space, type } from '../theme';
import { addrText, fmtFull } from '../format';
import { Avatar, Button, Icon, IconButton } from '../ui';
import { AiError, AiSetup, Skeleton, type AiState } from './Ai';
import { WhenPicker, snoozeTimes } from './Mobile';
import { ApiError, type Account, type Addr, type ComposeBody, type Draft, type KumruClient } from '../api';

export type ComposeReq = { mode: 'new' | 'reply' | 'reply_all' | 'forward'; messageId?: number; draft?: Draft };
/** Alıcı kutusundaki son (yazılmakta olan) adres parçası; öneri buna göre istenir. */
export const lastToken = (v: string) => (v.split(',').pop() || '').trim();
/** Öneri seçilince son parça seçilen adresle değişir, ardından ", " gelir. */
export const pickToken = (v: string, a: Addr) => { const i = v.lastIndexOf(','); return `${i < 0 ? '' : `${v.slice(0, i + 1)} `}${addrText(a)}, `; };
let noContacts = false;   // eski motor (uç yok): öneri bu oturumda bir daha istenmez
const list = (v?: (string | Addr)[]) => (v || []).map((x) => (typeof x === 'string' ? x : addrText(x))).join(', ');

type Props = {
  client: KumruClient; req: ComposeReq; accounts: Account[]; onClose: () => void;
  onSent: (outboxId: number, sendAt?: number) => void; notify: (s: string) => void;
  /** "Yapay zekâ ile düzelt": sonuç önizlenir, yalnız "Uygula" ile taslağa yazılır (hiçbir şey gönderilmez). */
  ai?: AiState;
  /** Kabuğun "kaydet ve kapat" yolu (Android geri tuşu): kayıt düşerse ekran açık kalır. */
  closeRef?: { current: (() => void) | null };
};
type RwMode = 'fix' | 'shorten' | 'formal' | 'friendly';
type Template = { id: number; name: string; subject: string; text: string };
const REMIND = [0, 1, 3, 7];
/** Hazır yanıtı imleç konumuna koyar; konu boşsa şablonun konusu yazılır (API.md §17.4). */
export function insertTemplate(f: { subject: string; text: string }, tp: Template, at: { start: number; end: number }) {
  const s = Math.min(at.start, f.text.length), e = Math.min(Math.max(at.end, s), f.text.length);
  return { subject: f.subject.trim() ? f.subject : tp.subject || f.subject, text: f.text.slice(0, s) + tp.text + f.text.slice(e) };
}
// Dönüştürülecek bölüm: alıntıdan (">" satırları ve üstündeki "... yazdı:" satırı) önceki kısım (web/js/compose.js rewriteRange).
export function ownPart(v: string): string {
  const q = v.search(/^>/m);
  let end = q < 0 ? v.length : q;
  const head = v.slice(0, end).replace(/\s+$/, '');
  if (q >= 0 && head.endsWith(':')) end = head.lastIndexOf('\n') + 1;
  return v.slice(0, end).replace(/\s+$/, '');
}

export function Compose({ client, req, accounts, onClose, onSent, notify, ai, closeRef }: Props) {
  const { c } = useTheme();
  const d = req.draft;
  const [f, setF] = useState({ to: list(d?.to), cc: list(d?.cc), bcc: list(d?.bcc), subject: d?.subject || '', text: d?.text || '' });
  const [showCc, setShowCc] = useState(!!d?.cc?.length || !!d?.bcc?.length);
  const [ready, setReady] = useState(req.mode === 'new' || !!d);
  const [busy, setBusy] = useState(false);
  // Arayüzün düzenlemediği alanlar da (gizli alıcı, ekler, iletilen ekler) taslakla birlikte korunur.
  const extra = useRef<Partial<ComposeBody>>({ account_id: d?.account_id ?? accounts[0]?.id, reply_to_message_id: d?.reply_to_message_id,
    bcc: d?.bcc, attachments: d?.attachments, forward_attachment_ids: d?.forward_attachment_ids, remind_days: d?.remind_days });
  const draftId = useRef<number | null>(d?.id ?? null);
  const dirty = useRef(false);
  const saving = useRef<Promise<unknown> | null>(null);
  const sending = useRef(false);   // gönderim sürerken otomatik kayıt taslak üretmez (gönderim draft_id'siz gidebilir)
  // Gönderim seçenekleri: sonra gönder (send_at), yanıt gelmezse hatırlat (remind_days), hazır yanıt.
  const [opts, setOpts] = useState(false);
  const [pickWhen, setPickWhen] = useState(false);
  const [sendAt, setSendAt] = useState<number | null>(null);
  const [remind, setRemind] = useState(d?.remind_days || 0);
  const [tpls, setTpls] = useState<Template[] | null>(null);
  const [tplErr, setTplErr] = useState(false);   // hazır yanıtlar alınamadı: boş liste saklanmaz, yeniden denenebilir
  const [times] = useState(() => snoozeTimes());   // ön ayarlar açılışta bir kez sabitlenir (seçili an çizimlerde kaybolmasın)
  const caret = useRef({ start: 0, end: 0 });
  const loadTpls = () => { setTplErr(false); client.request<{ templates: Template[] }>('GET', '/api/templates').then((r) => setTpls(r.templates), () => setTplErr(true)); };
  useEffect(() => { if (opts && !tpls) loadTpls(); }, [opts]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [rw, setRw] = useState<null | { mode?: RwMode; src?: string; out?: string; err?: Error; busy?: boolean }>(null);
  // Alıcı önerisi (API.md §9): odaktaki Kime/Bilgi kutusunun son parçası için, 200 ms bekleyip en çok 5 kişi.
  const [focus, setFocus] = useState<string | null>(null);
  const [sug, setSug] = useState<Addr[]>([]);
  const sugKey = focus === 'to' || focus === 'cc' || focus === 'bcc' ? focus : null;
  const sugQ = sugKey ? lastToken(f[sugKey]) : '';
  useEffect(() => {
    setSug([]);
    if (!sugKey || !sugQ || noContacts || !client.contacts) return;
    let live = true;
    const h = setTimeout(() => {
      client.contacts(sugQ, 5).then((r) => { if (live) setSug(r.contacts.filter((a) => !f[sugKey].toLowerCase().includes(a.email.toLowerCase()))); },
        (e) => { if (e instanceof ApiError && e.status === 404) noContacts = true; });
    }, 200);
    return () => { live = false; clearTimeout(h); };
  }, [sugKey, sugQ]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (req.mode === 'new' || d || !req.messageId) return;
    client.prefill(req.mode, req.messageId).then((p) => {
      extra.current = { ...(extra.current.remind_days ? { remind_days: extra.current.remind_days } : {}), account_id: p.account_id, reply_to_message_id: p.reply_to_message_id, forward_attachment_ids: p.forward_attachment_ids };
      // İmza alıntının üstüne konur (API.md §9 prefill.signature).
      setF({ to: list(p.to), cc: list(p.cc), bcc: '', subject: p.subject || '', text: (p.signature ? `\n\n${p.signature}` : '') + (p.text || '') });
      if (p.cc?.length) setShowCc(true);
      setReady(true);
    }).catch((e) => { notify(errText(e)); onClose(); });
  }, []);

  const fNow = useRef(f); fNow.current = f;   // sıradaki kayıt çalıştığı andaki metni gönderir
  const body = (): ComposeBody => { const v = fNow.current; return { ...extra.current, to: v.to ? [v.to] : [], cc: v.cc ? [v.cc] : [], bcc: v.bcc ? [v.bcc] : [], subject: v.subject, text: v.text }; };
  // Kayıtlar sıraya girer: önceki bitmeden yenisi başlamaz (ilk POST'un kimliği sonrakine geçer, çift taslak olmaz).
  const save = (): Promise<void> => {
    const prev = saving.current;
    const p: Promise<void> = (async () => {
      if (prev) await prev.catch(() => {});
      if (!dirty.current) return;
      dirty.current = false;
      try { const r = await client.saveDraft(body(), draftId.current); draftId.current = r.id; }
      catch { dirty.current = true; notify(t('compose.savefail')); throw new Error('savefail'); }
    })();
    saving.current = p;
    const done = () => { if (saving.current === p) saving.current = null; };
    p.then(done, done);
    return p;
  };
  useEffect(() => {
    if (!ready || !dirty.current) return;
    const h = setTimeout(() => { if (!sending.current) save().catch(() => {}); }, 2000);
    return () => clearTimeout(h);
  }, [f, remind]);
  const set = (k: keyof typeof f) => (v: string) => { dirty.current = true; setF((o) => ({ ...o, [k]: v })); };

  const close = async (): Promise<boolean> => {
    try { await save(); onClose(); return true; } catch { notify(t('compose.savefail.close')); return false; }
  };
  if (closeRef) closeRef.current = () => { close(); };
  const discard = async () => {
    try { await saving.current; } catch { /* kayıt hatası önemsiz, siliyoruz */ }
    if (draftId.current) {
      try { await client.deleteDraft(draftId.current); } catch (e) { notify(errText(e as Error)); return; }   // silinemedi: açık kalır
    }
    onClose();
  };
  const send = async () => {
    if (!f.to.trim()) { notify(t('compose.norecipient')); return; }
    setBusy(true);
    sending.current = true;
    try {
      await saving.current?.catch(() => {});
      const r = await client.send({ ...body(), draft_id: draftId.current ?? undefined, ...(sendAt ? { send_at: sendAt } : {}) });
      if (sendAt) onSent(r.id, sendAt); else onSent(r.id);
    } catch (e) {
      notify(e instanceof ApiError ? errText(e) : t('send.failed'));
      sending.current = false;
      if (dirty.current) setTimeout(() => { save().catch(() => {}); }, 2000);   // gönderim düştü: otomatik kayıt sürer
    } finally { setBusy(false); }
  };

  const rewrite = async (mode: RwMode) => {
    const src = ownPart(f.text);
    if (!src.trim()) { setRw({ err: Object.assign(new Error(t('rw.empty')), { code: 'rw_empty' }) }); return; }
    setRw({ mode, src, busy: true });
    try { const r = await client.aiRewrite(src, mode); setRw((o) => (o?.src === src && o.mode === mode ? { mode, src, out: r.text } : o)); }
    catch (e) { setRw((o) => (o?.src === src && o.mode === mode ? { mode, src, err: e as Error } : o)); }
  };
  const apply = () => {
    if (!rw?.out || rw.src == null) return;
    // Yalnız kullanıcının yazdığı bölüm (alıntıdan önceki kısım) yakalanan kaynakla birebir aynıysa yazılır; değiştiyse önizleme bayattır.
    if (ownPart(f.text) !== rw.src) { notify(t('rw.moved')); setRw(null); return; }
    set('text')(rw.out + f.text.slice(rw.src.length));
    setRw(null);
  };
  const aiPanel = rw && ai ? (
    <View style={{ ...card(c, radius.card), marginTop: space.m, padding: space.l, gap: space.m }}>
      {ai.on !== true || !ai.f.rewrite ? <AiSetup text={t('ai.setup.compose')} setup={async () => { if (await close()) ai.setup(); }} onDismiss={() => setRw(null)} /> : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
            <Icon name="sparkles" size={18} color={c.accent} />
            <Text accessibilityRole="header" style={{ ...type.title3, flex: 1, color: c.text }}>{t('rw.ai')}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('close')} onPress={() => setRw(null)} hitSlop={12} style={{ minWidth: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="close" size={16} color={c.text3} />
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
            {(['fix', 'shorten', 'formal', 'friendly'] as RwMode[]).map((m) => (
              <Pressable key={m} accessibilityRole="button" accessibilityState={{ selected: rw.mode === m }} onPress={() => rewrite(m)} disabled={rw.busy}
                style={({ pressed }) => [rw.mode === m ? { backgroundColor: c.ink } : { backgroundColor: c.tile }, { minHeight: 40, paddingHorizontal: space.l, borderRadius: radius.full, justifyContent: 'center', transform: [{ scale: pressed ? 0.97 : 1 }] }] as never}>
                <Text style={{ ...type.sub, fontWeight: '600', color: rw.mode === m ? c.onInk : c.text }}>{t(`rw.${m}`)}</Text>
              </Pressable>
            ))}
          </View>
          {rw.busy ? <Skeleton lines={3} /> : rw.err ? (rw.err as { code?: string }).code === 'rw_empty' ? <Text style={{ ...type.sub, color: c.text2 }}>{rw.err.message}</Text>
            : <AiError error={rw.err} retry={rw.mode ? () => rewrite(rw.mode!) : undefined} setup={async () => { if (await close()) ai.setup(); }} /> : rw.out != null ? (
            <View style={{ gap: space.s }}>
              <Text style={{ ...type.label, color: c.text3 }}>{t('rw.after')}</Text>
              <Text selectable style={{ ...type.body, color: c.text }}>{rw.out}</Text>
              <Text style={{ ...type.foot, color: c.text3 }}>{t('rw.note')}</Text>
              <View style={{ flexDirection: 'row', gap: space.s }}>
                <Button label={t('rw.apply')} onPress={apply} />
                <Button kind="secondary" label={t('cancel')} onPress={() => setRw(null)} />
              </View>
            </View>
          ) : <Text style={{ ...type.sub, color: c.text2 }}>{t('rw.title')}</Text>}
        </>
      )}
    </View>
  ) : null;

  const pickRemind = (n: number) => { extra.current = { ...extra.current, remind_days: n || undefined }; dirty.current = true; setRemind(n); };
  const useTpl = (tp: Template) => { dirty.current = true; setF((o) => ({ ...o, ...insertTemplate(o, tp, caret.current) })); setOpts(false); };
  const chip = (key: string, label: string, on: boolean, run: () => void, hint?: string) => (
    <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityHint={hint} onPress={run}
      style={({ pressed }) => [on ? { backgroundColor: c.ink } : { backgroundColor: c.tile }, { minHeight: 40, paddingHorizontal: space.l, borderRadius: radius.full, justifyContent: 'center', transform: [{ scale: pressed ? 0.97 : 1 }] }] as never}>
      <Text style={{ ...type.sub, fontWeight: '600', color: on ? c.onInk : c.text }}>{label}</Text>
    </Pressable>
  );
  const optHead = (s: string) => <Text accessibilityRole="header" style={{ ...type.headline, color: c.text }}>{s}</Text>;
  const optSummary = [sendAt ? t('send.at', { when: fmtFull(sendAt) }) : '', remind ? t('remind.on', { n: remind }) : ''].filter(Boolean).join(' · ');
  const optPanel = opts ? (
    <View style={{ ...card(c, radius.card), marginTop: space.m, padding: space.l, gap: space.m }}>
      {optHead(t('send.later'))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
        {chip('now', t('send.now'), !sendAt, () => setSendAt(null))}
        {times.map((o) => chip(`at${o.at}`, o.label, sendAt === o.at, () => { setPickWhen(false); setSendAt(o.at); }, fmtFull(o.at)))}
        {chip('custom', t('time.custom'), pickWhen || (!!sendAt && !times.some((o) => o.at === sendAt)), () => setPickWhen((v) => !v))}
      </View>
      {pickWhen ? <WhenPicker label={t('send.schedule')} onCancel={() => setPickWhen(false)} onPick={(at) => { setSendAt(at); setPickWhen(false); }} /> : null}
      {optHead(t('remind.title'))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
        {REMIND.map((n) => chip(`r${n}`, n ? t(n === 7 ? 'remind.week' : 'remind.n', { n }) : t('remind.none'), remind === n, () => pickRemind(n)))}
      </View>
      {optHead(t('tpl.insert'))}
      {tplErr ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>{chip('tplretry', t('retry'), false, loadTpls)}</View>
        : !tpls ? <Text style={{ ...type.sub, color: c.text3 }}>{t('loading')}</Text> : tpls.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>{tpls.map((tp) => chip(`t${tp.id}`, tp.name, false, () => useTpl(tp)))}</View>
      ) : <Text style={{ ...type.sub, color: c.text2 }}>{`${t('tpl.none')} ${t('tpl.where')}`}</Text>}
    </View>
  ) : optSummary ? (
    <Pressable accessibilityRole="button" accessibilityLabel={`${optSummary}. ${t('send.opts')}`} onPress={() => setOpts(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: size.hit, paddingHorizontal: space.xs }}>
      <Icon name="clock" size={16} color={c.accent} />
      <Text numberOfLines={2} style={{ ...type.sub, flex: 1, color: c.accent }}>{optSummary}</Text>
    </Pressable>
  ) : null;

  // Alanlar tek beyaz kartta, aralarında ince ayraç (Iconly şerit grubu).
  const field = (label: string, k: 'to' | 'cc' | 'bcc' | 'subject', props: object = {}) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', borderTopWidth: k === 'to' && accounts.length < 2 ? 0 : hair, borderTopColor: c.line, minHeight: size.hit + 8, gap: space.s, paddingHorizontal: space.l }}>
      <Text style={{ ...type.sub, color: c.text3, width: 64 }}>{label}</Text>
      <TextInput value={f[k]} onChangeText={set(k)} accessibilityLabel={label} editable={ready} placeholderTextColor={c.text3} onFocus={() => setFocus(k)}
        style={{ ...type.body, flex: 1, color: c.text, minHeight: size.hit, outlineStyle: 'none' } as never} {...props} />
      {k === 'to' && !showCc ? <Pressable accessibilityRole="button" onPress={() => setShowCc(true)} hitSlop={space.s}><Text style={{ ...type.sub, fontWeight: '600', color: c.accent }}>{t('compose.ccbcc')}</Text></Pressable> : null}
    </View>
  );
  const title = t(`compose.title.${req.mode}`);
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, ...screenBg(c) }}>
      {/* Üst satır: kapat dairesi, sağda AI / gönderim seçenekleri / at daireleri; altında büyük başlık + siyah Gönder hapı. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.l, paddingTop: space.m }}>
        <IconButton circle name="close" label={t('compose.close')} onPress={close} />
        <View style={{ flex: 1 }} />
        {ai && ai.on !== null ? <IconButton circle name="sparkles" label={t('rw.ai')} onPress={() => setRw((o) => (o ? null : {}))} color={c.accent} /> : null}
        <IconButton circle name="clock" label={t('send.opts')} onPress={() => setOpts((o) => !o)} />
        <IconButton circle name="trash" label={t('compose.discard')} onPress={discard} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.edge, paddingTop: space.l, paddingBottom: space.m }}>
        <Text accessibilityRole="header" numberOfLines={1} style={{ ...type.title1, flex: 1, color: c.text }}>{title}</Text>
        <Button small icon="send" label={t(sendAt ? 'send.schedule' : 'send')} onPress={send} disabled={busy || !ready} />
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: space.l, paddingBottom: space.xxl + space.s, gap: space.xs }}>
        <View style={{ ...card(c, radius.card), overflow: 'hidden' }}>
        {accounts.length > 1 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: size.hit + 8, gap: space.s, paddingHorizontal: space.l }}>
            <Text style={{ ...type.sub, color: c.text3, width: 64 }}>{t('compose.from')}</Text>
            <Text style={{ ...type.body, color: c.text }}>{accounts.find((a) => a.id === extra.current.account_id)?.email}</Text>
          </View>
        ) : null}
        {field(t('compose.to'), 'to', { keyboardType: 'email-address', autoCapitalize: 'none', autoCorrect: false, autoFocus: req.mode === 'new' || req.mode === 'forward' })}
        {showCc ? field(t('compose.cc'), 'cc', { keyboardType: 'email-address', autoCapitalize: 'none', autoCorrect: false }) : null}
        {showCc ? field(t('compose.bcc'), 'bcc', { keyboardType: 'email-address', autoCapitalize: 'none', autoCorrect: false }) : null}
        {field(t('compose.subject'), 'subject')}
        </View>
        {sug.length && sugKey ? (
          <View accessibilityLabel={t('compose.suggest')} style={{ ...card(c, radius.card), marginTop: space.s, padding: space.xs + 2 }}>
            {sug.map((a) => (
              <Pressable key={a.email} accessibilityRole="button" accessibilityLabel={`${t('compose.suggest.pick')}: ${addrText(a)}`}
                onPress={() => { set(sugKey)(pickToken(f[sugKey], a)); setSug([]); }}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: size.hit + 8, paddingHorizontal: space.m, borderRadius: radius.tile, backgroundColor: pressed ? c.surface2 : 'transparent' })}>
                <Avatar who={a} size={size.iconS + 8} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={{ ...type.headline, color: c.text }}>{a.name || a.email}</Text>
                  {a.name ? <Text numberOfLines={1} style={{ ...type.foot, color: c.text3 }}>{a.email}</Text> : null}
                </View>
              </Pressable>
            ))}
          </View>
        ) : null}
        {optPanel}
        {aiPanel}
        <TextInput value={f.text} onChangeText={set('text')} multiline editable={ready} accessibilityLabel={t('compose.body')} placeholder={t('compose.body.ph')} placeholderTextColor={c.text3}
          textAlignVertical="top" onFocus={() => setFocus('text')} onSelectionChange={(e) => { caret.current = e.nativeEvent.selection; }} autoFocus={req.mode === 'reply' || req.mode === 'reply_all'}
          style={{ ...card(c, radius.card), ...type.read, minHeight: 320, marginTop: space.s, color: c.text, padding: space.l, outlineStyle: 'none' } as never} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
