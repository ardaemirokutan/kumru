// Yazma / yanıtlama: alıcı, bilgi, konu, düz metin gövde; ~2 sn gecikmeyle taslak kaydı (POST sonra PUT), gönder (kuyruk + geri al).
import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { t, errText } from '../i18n';
import { useTheme, hair } from '../theme';
import { addrText } from '../format';
import { IconButton } from '../ui';
import { ApiError, type Account, type Addr, type ComposeBody, type Draft, type KumruClient } from '../api';

export type ComposeReq = { mode: 'new' | 'reply' | 'reply_all' | 'forward'; messageId?: number; draft?: Draft };
const list = (v?: (string | Addr)[]) => (v || []).map((x) => (typeof x === 'string' ? x : addrText(x))).join(', ');

type Props = {
  client: KumruClient; req: ComposeReq; accounts: Account[]; onClose: () => void;
  onSent: (outboxId: number) => void; notify: (s: string) => void;
};

export function Compose({ client, req, accounts, onClose, onSent, notify }: Props) {
  const { c } = useTheme();
  const d = req.draft;
  const [f, setF] = useState({ to: list(d?.to), cc: list(d?.cc), subject: d?.subject || '', text: d?.text || '' });
  const [showCc, setShowCc] = useState(!!d?.cc?.length);
  const [ready, setReady] = useState(req.mode === 'new' || !!d);
  const [busy, setBusy] = useState(false);
  const extra = useRef<Partial<ComposeBody>>({ account_id: d?.account_id ?? accounts[0]?.id, reply_to_message_id: d?.reply_to_message_id });
  const draftId = useRef<number | null>(d?.id ?? null);
  const dirty = useRef(false);
  const saving = useRef<Promise<unknown> | null>(null);

  useEffect(() => {
    if (req.mode === 'new' || d || !req.messageId) return;
    client.prefill(req.mode, req.messageId).then((p) => {
      extra.current = { account_id: p.account_id, reply_to_message_id: p.reply_to_message_id, forward_attachment_ids: p.forward_attachment_ids };
      // İmza alıntının üstüne konur (API.md §9 prefill.signature).
      setF({ to: list(p.to), cc: list(p.cc), subject: p.subject || '', text: (p.signature ? `\n\n${p.signature}` : '') + (p.text || '') });
      if (p.cc?.length) setShowCc(true);
      setReady(true);
    }).catch((e) => { notify(errText(e)); onClose(); });
  }, []);

  const body = (): ComposeBody => ({ ...extra.current, to: f.to ? [f.to] : [], cc: f.cc ? [f.cc] : [], subject: f.subject, text: f.text });
  const save = async () => {
    if (!dirty.current) return;
    dirty.current = false;
    const p = client.saveDraft(body(), draftId.current).then((r) => { draftId.current = r.id; });
    saving.current = p;
    try { await p; } catch { dirty.current = true; notify(t('compose.savefail')); throw new Error('savefail'); }
  };
  useEffect(() => {
    if (!ready || !dirty.current) return;
    const h = setTimeout(() => { save().catch(() => {}); }, 2000);
    return () => clearTimeout(h);
  }, [f]);
  const set = (k: keyof typeof f) => (v: string) => { dirty.current = true; setF((o) => ({ ...o, [k]: v })); };

  const close = async () => {
    try { await saving.current; await save(); onClose(); } catch { notify(t('compose.savefail.close')); }
  };
  const discard = async () => {
    try { await saving.current; } catch { /* kayıt hatası önemsiz, siliyoruz */ }
    if (draftId.current) await client.deleteDraft(draftId.current).catch(() => {});
    onClose();
  };
  const send = async () => {
    if (!f.to.trim()) { notify(t('compose.norecipient')); return; }
    setBusy(true);
    try {
      await saving.current?.catch(() => {});
      const r = await client.send({ ...body(), draft_id: draftId.current ?? undefined });
      onSent(r.id);
    } catch (e) { notify(e instanceof ApiError ? errText(e) : t('send.failed')); } finally { setBusy(false); }
  };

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
        <IconButton name="trash" label={t('compose.discard')} onPress={discard} />
        <Pressable accessibilityRole="button" accessibilityLabel={t('send')} onPress={send} disabled={busy || !ready}
          style={({ pressed }) => ({ marginLeft: 4, marginRight: 6, paddingHorizontal: 16, minHeight: 36, borderRadius: 99, justifyContent: 'center', backgroundColor: c.accentFill, opacity: busy || !ready ? 0.5 : pressed ? 0.8 : 1 })}>
          <Text style={{ color: c.onAccent, fontWeight: '600', fontSize: 15 }}>{t('send')}</Text>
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
        <TextInput value={f.text} onChangeText={set('text')} multiline editable={ready} accessibilityLabel={t('compose.body')} placeholder={t('compose.body.ph')} placeholderTextColor={c.text3}
          textAlignVertical="top" autoFocus={req.mode === 'reply' || req.mode === 'reply_all'}
          style={{ minHeight: 320, fontSize: 16, lineHeight: 23, color: c.text, paddingTop: 14, outlineStyle: 'none' } as never} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
