// Yazma / yanıtlama: alıcı, bilgi, konu, düz metin gövde; ~2 sn gecikmeyle taslak kaydı (POST sonra PUT), gönder (kuyruk + geri al).
import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { t, errText } from '../i18n';
import { useTheme, hair } from '../theme';
import { addrText, fmtFull } from '../format';
import { Icon, IconButton } from '../ui';
import { AiError, AiSetup, Skeleton, type AiState } from './Ai';
import { snoozeTimes } from './Mobile';
import { ApiError, type Account, type Addr, type ComposeBody, type Draft, type KumruClient } from '../api';

export type ComposeReq = { mode: 'new' | 'reply' | 'reply_all' | 'forward'; messageId?: number; draft?: Draft };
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
  const [f, setF] = useState({ to: list(d?.to), cc: list(d?.cc), subject: d?.subject || '', text: d?.text || '' });
  const [showCc, setShowCc] = useState(!!d?.cc?.length);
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
  const [sendAt, setSendAt] = useState<number | null>(null);
  const [remind, setRemind] = useState(d?.remind_days || 0);
  const [tpls, setTpls] = useState<Template[] | null>(null);
  const [tplErr, setTplErr] = useState(false);   // hazır yanıtlar alınamadı: boş liste saklanmaz, yeniden denenebilir
  const [times] = useState(() => snoozeTimes());   // ön ayarlar açılışta bir kez sabitlenir (seçili an çizimlerde kaybolmasın)
  const caret = useRef({ start: 0, end: 0 });
  const loadTpls = () => { setTplErr(false); client.request<{ templates: Template[] }>('GET', '/api/templates').then((r) => setTpls(r.templates), () => setTplErr(true)); };
  useEffect(() => { if (opts && !tpls) loadTpls(); }, [opts]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [rw, setRw] = useState<null | { mode?: RwMode; src?: string; out?: string; err?: Error; busy?: boolean }>(null);

  useEffect(() => {
    if (req.mode === 'new' || d || !req.messageId) return;
    client.prefill(req.mode, req.messageId).then((p) => {
      extra.current = { ...(extra.current.remind_days ? { remind_days: extra.current.remind_days } : {}), account_id: p.account_id, reply_to_message_id: p.reply_to_message_id, forward_attachment_ids: p.forward_attachment_ids };
      // İmza alıntının üstüne konur (API.md §9 prefill.signature).
      setF({ to: list(p.to), cc: list(p.cc), subject: p.subject || '', text: (p.signature ? `\n\n${p.signature}` : '') + (p.text || '') });
      if (p.cc?.length) setShowCc(true);
      setReady(true);
    }).catch((e) => { notify(errText(e)); onClose(); });
  }, []);

  const fNow = useRef(f); fNow.current = f;   // sıradaki kayıt çalıştığı andaki metni gönderir
  const body = (): ComposeBody => { const v = fNow.current; return { ...extra.current, to: v.to ? [v.to] : [], cc: v.cc ? [v.cc] : [], subject: v.subject, text: v.text }; };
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
    <View style={{ marginTop: 12, padding: 14, gap: 10, borderRadius: 16, backgroundColor: c.surface2 }}>
      {ai.on !== true || !ai.f.rewrite ? <AiSetup text={t('ai.setup.compose')} setup={async () => { if (await close()) ai.setup(); }} onDismiss={() => setRw(null)} /> : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="sparkles" size={16} color={c.accent} />
            <Text accessibilityRole="header" style={{ flex: 1, fontSize: 16, fontWeight: '700', color: c.text }}>{t('rw.ai')}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('close')} onPress={() => setRw(null)} hitSlop={12} style={{ minWidth: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="close" size={16} color={c.text3} />
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(['fix', 'shorten', 'formal', 'friendly'] as RwMode[]).map((m) => (
              <Pressable key={m} accessibilityRole="button" accessibilityState={{ selected: rw.mode === m }} onPress={() => rewrite(m)} disabled={rw.busy}
                style={({ pressed }) => ({ minHeight: 36, paddingHorizontal: 14, borderRadius: 99, justifyContent: 'center', backgroundColor: rw.mode === m ? c.accentFill : c.accentSoft, opacity: pressed ? 0.7 : 1 })}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: rw.mode === m ? c.onAccent : c.accent }}>{t(`rw.${m}`)}</Text>
              </Pressable>
            ))}
          </View>
          {rw.busy ? <Skeleton lines={3} /> : rw.err ? (rw.err as { code?: string }).code === 'rw_empty' ? <Text style={{ fontSize: 15, color: c.text2 }}>{rw.err.message}</Text>
            : <AiError error={rw.err} retry={rw.mode ? () => rewrite(rw.mode!) : undefined} setup={async () => { if (await close()) ai.setup(); }} /> : rw.out != null ? (
            <View style={{ gap: 8 }}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: c.text3 }}>{t('rw.after')}</Text>
              <Text selectable style={{ fontSize: 16, lineHeight: 22, color: c.text }}>{rw.out}</Text>
              <Text style={{ fontSize: 13, color: c.text3 }}>{t('rw.note')}</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable accessibilityRole="button" onPress={apply} style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 20, borderRadius: 99, justifyContent: 'center', backgroundColor: c.accentFill, opacity: pressed ? 0.8 : 1 })}>
                  <Text style={{ color: c.onAccent, fontWeight: '600', fontSize: 16 }}>{t('rw.apply')}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => setRw(null)} style={{ minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' }}>
                  <Text style={{ color: c.accent, fontSize: 16 }}>{t('cancel')}</Text>
                </Pressable>
              </View>
            </View>
          ) : <Text style={{ fontSize: 15, color: c.text2 }}>{t('rw.title')}</Text>}
        </>
      )}
    </View>
  ) : null;

  const pickRemind = (n: number) => { extra.current = { ...extra.current, remind_days: n || undefined }; dirty.current = true; setRemind(n); };
  const useTpl = (tp: Template) => { dirty.current = true; setF((o) => ({ ...o, ...insertTemplate(o, tp, caret.current) })); setOpts(false); };
  const chip = (key: string, label: string, on: boolean, run: () => void, hint?: string) => (
    <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityHint={hint} onPress={run}
      style={({ pressed }) => ({ minHeight: 36, paddingHorizontal: 14, borderRadius: 99, justifyContent: 'center', backgroundColor: on ? c.accentFill : c.accentSoft, opacity: pressed ? 0.7 : 1 })}>
      <Text style={{ fontSize: 15, fontWeight: '600', color: on ? c.onAccent : c.accent }}>{label}</Text>
    </Pressable>
  );
  const optHead = (s: string) => <Text accessibilityRole="header" style={{ fontSize: 13, fontWeight: '600', color: c.text3 }}>{s}</Text>;
  const optSummary = [sendAt ? t('send.at', { when: fmtFull(sendAt) }) : '', remind ? t('remind.on', { n: remind }) : ''].filter(Boolean).join(' · ');
  const optPanel = opts ? (
    <View style={{ marginTop: 12, padding: 14, gap: 10, borderRadius: 16, backgroundColor: c.surface2 }}>
      {optHead(t('send.later'))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {chip('now', t('send.now'), !sendAt, () => setSendAt(null))}
        {times.map((o) => chip(`at${o.at}`, o.label, sendAt === o.at, () => setSendAt(o.at), fmtFull(o.at)))}
      </View>
      {optHead(t('remind.title'))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {REMIND.map((n) => chip(`r${n}`, n ? t(n === 7 ? 'remind.week' : 'remind.n', { n }) : t('remind.none'), remind === n, () => pickRemind(n)))}
      </View>
      {optHead(t('tpl.insert'))}
      {tplErr ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{chip('tplretry', t('retry'), false, loadTpls)}</View>
        : !tpls ? <Text style={{ fontSize: 15, color: c.text3 }}>{t('loading')}</Text> : tpls.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{tpls.map((tp) => chip(`t${tp.id}`, tp.name, false, () => useTpl(tp)))}</View>
      ) : <Text style={{ fontSize: 15, color: c.text2 }}>{`${t('tpl.none')} ${t('tpl.where')}`}</Text>}
    </View>
  ) : optSummary ? (
    <Pressable accessibilityRole="button" accessibilityLabel={`${optSummary}. ${t('send.opts')}`} onPress={() => setOpts(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
      <Icon name="clock" size={16} color={c.accent} />
      <Text numberOfLines={2} style={{ flex: 1, fontSize: 14, color: c.accent }}>{optSummary}</Text>
    </Pressable>
  ) : null;

  const field = (label: string, k: 'to' | 'cc' | 'subject', props: object = {}) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: hair, borderBottomColor: c.line, minHeight: 46, gap: 8 }}>
      <Text style={{ color: c.text3, fontSize: 15.5, width: 64 }}>{label}</Text>
      <TextInput value={f[k]} onChangeText={set(k)} accessibilityLabel={label} editable={ready} placeholderTextColor={c.text3}
        style={{ flex: 1, fontSize: 15.5, color: c.text, minHeight: 44, outlineStyle: 'none' } as never} {...props} />
      {k === 'to' && !showCc ? <Pressable accessibilityRole="button" onPress={() => setShowCc(true)} hitSlop={8}><Text style={{ color: c.accent, fontSize: 14 }}>{t('compose.cc')}</Text></Pressable> : null}
    </View>
  );
  const title = t(`compose.title.${req.mode}`);
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: c.raised }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: 6, borderBottomWidth: hair, borderBottomColor: c.line }}>
        <IconButton name="close" label={t('compose.close')} onPress={close} />
        <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', color: c.text }}>{title}</Text>
        {ai && ai.on !== null ? <IconButton name="sparkles" label={t('rw.ai')} onPress={() => setRw((o) => (o ? null : {}))} /> : null}
        <IconButton name="clock" label={t('send.opts')} onPress={() => setOpts((o) => !o)} />
        <IconButton name="trash" label={t('compose.discard')} onPress={discard} />
        <Pressable accessibilityRole="button" accessibilityLabel={t(sendAt ? 'send.schedule' : 'send')} onPress={send} disabled={busy || !ready}
          style={({ pressed }) => ({ marginLeft: 4, marginRight: 6, paddingHorizontal: 16, minHeight: 36, borderRadius: 99, justifyContent: 'center', backgroundColor: c.accentFill, opacity: busy || !ready ? 0.5 : pressed ? 0.8 : 1 })}>
          <Text style={{ color: c.onAccent, fontWeight: '600', fontSize: 15 }}>{t(sendAt ? 'send.schedule' : 'send')}</Text>
        </Pressable>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40 }}>
        {accounts.length > 1 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: hair, borderBottomColor: c.line, minHeight: 46, gap: 8 }}>
            <Text style={{ color: c.text3, fontSize: 15.5, width: 64 }}>{t('compose.from')}</Text>
            <Text style={{ color: c.text, fontSize: 15.5 }}>{accounts.find((a) => a.id === extra.current.account_id)?.email}</Text>
          </View>
        ) : null}
        {field(t('compose.to'), 'to', { keyboardType: 'email-address', autoCapitalize: 'none', autoCorrect: false, autoFocus: req.mode === 'new' || req.mode === 'forward' })}
        {showCc ? field(t('compose.cc'), 'cc', { keyboardType: 'email-address', autoCapitalize: 'none', autoCorrect: false }) : null}
        {field(t('compose.subject'), 'subject')}
        {optPanel}
        {aiPanel}
        <TextInput value={f.text} onChangeText={set('text')} multiline editable={ready} accessibilityLabel={t('compose.body')} placeholder={t('compose.body.ph')} placeholderTextColor={c.text3}
          textAlignVertical="top" onSelectionChange={(e) => { caret.current = e.nativeEvent.selection; }} autoFocus={req.mode === 'reply' || req.mode === 'reply_all'}
          style={{ minHeight: 320, fontSize: 16, lineHeight: 23, color: c.text, paddingTop: 14, outlineStyle: 'none' } as never} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
