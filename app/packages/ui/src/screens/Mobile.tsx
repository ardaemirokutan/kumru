// Yalnız telefon düzeninin parçaları: alt sekme çubuğu, alt sayfa seçenekleri, basılı tutma önizlemesi, hızlı yanıt,
// "Bu telefon" ayarları. Masaüstü bunları kullanmaz.
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { Section, Toggle, Note, type PhoneKit } from '@kumru/ui-ayarlar';
import { t, errText, lang } from '../i18n';
import { useTheme, hair } from '../theme';
import { fmtShort, fmtFull, nameOf, people } from '../format';
import { Blur, Press } from '../motion';
import { nativeChrome } from '../nav';
import { Avatar, Icon } from '../ui';
import type { KumruClient, Message, Thread } from '../api';
import { AiError, cached, forget, HOUR } from './Ai';


/** Telefon kabuğunun verdiği cihaz yetenekleri (app/mobile). Yoksa ilgili ayarlar gizlenir. */
export type DeviceKit = {
  prefs: { lock: boolean; badge: boolean };
  /** İzin/biyometri sorar; 'ok' değilse ayar açılmaz. */
  setPref: (k: 'lock' | 'badge', v: boolean) => Promise<'ok' | 'denied' | 'unavailable'>;
  setBadge: (n: number) => void;
  /** Face ID kilidi açıkken uygulama arka plandan dönünce true; unlock() kimlik sorar. */
  locked: boolean;
  unlock: () => void;
  /** Google girişi, ev sunucusu eşleştirme, OpenRouter (yerel modüller yoksa verilmez). */
  phone?: PhoneKit;
};

/**
 * Face ID kilidinin uygulama durumu geçişi (app/mobile/cihaz.ts kullanır). iOS uygulama değiştirici görüntüsünü
 * 'inactive'de alır: kilit açıkken orada da gizlilik kapağı iner. Biyometrik istem sürerken (busy) uygulama da
 * 'inactive' olur; o zaman dokunulmaz. 'background' kilitler; 'active' kapağı kaldırır, kilitliyse kimlik sorar.
 */
export function lockStep(s: string, st: { on: boolean; busy: boolean; locked: boolean; cover: boolean }): { locked: boolean; cover: boolean; ask: boolean } {
  const keep = { locked: st.locked, cover: st.cover, ask: false };
  if (!st.on || st.busy) return keep;
  if (s === 'inactive') return { ...keep, cover: true };
  if (s === 'background') return { locked: true, cover: true, ask: false };
  // Kilit burada asla düşmez: yalnız biyometrik başarı açar (cihaz.ts unlock).
  if (s === 'active') return { locked: st.locked, cover: false, ask: st.locked };
  return keep;
}

/**
 * Cihaz tercihi: normal dosyada JSON (gizli değil; anahtarlık kilitliyken ya da imzasız derlemede de okunur).
 * Dosya var ama okunamıyor/bozuk = kilitli (kimlik doğrulanınca kalkar). Dosya yok = eski sürümün güvenli depodaki
 * değeri bir kez dosyaya taşınır; o da yoksa kilitsiz. Anahtarlık okunamıyorsa kilitli başlar (fail-closed, kimlik doğrulanınca
 * kalkar) ve dosyaya yazmaz; yalnız demo/test derlemesinde (imzasız simülatör, anahtarlık hiç yok) kilitsiz başlar.
 */
export function readPrefs(file: { get(): string | null; set(v: string): void }, legacy: () => string | null | undefined, demo = false): { prefs: { lock: boolean; badge: boolean }; failed: boolean } {
  const closed = { prefs: { lock: true, badge: false }, failed: true };
  let raw: string | null;
  try { raw = file.get(); } catch { return closed; }
  if (raw === null) {
    try { raw = legacy() || '{}'; } catch { return demo ? { prefs: { lock: false, badge: false }, failed: false } : closed; }
    try { file.set(raw); } catch { /* yazılamazsa sonraki açılışta yeniden taşınır */ }
  }
  try { return { prefs: { lock: false, badge: false, ...JSON.parse(raw) }, failed: false }; } catch { return closed; }
}

/** Kilit perdesi: içeriği tümüyle örter (uygulama değiştiricideki görüntü de dahil). */
export function LockCover({ onUnlock }: { onUnlock: () => void }) {
  const { c } = useTheme();
  return (
    <View accessibilityViewIsModal style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 100, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
      <View style={{ width: 64, height: 64, borderRadius: 16, backgroundColor: c.accentFill, alignItems: 'center', justifyContent: 'center' }}><Icon name="kumru" size={40} color={c.onAccent} /></View>
      <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '700', color: c.text }}>{t('m.locked')}</Text>
      <Press accessibilityRole="button" onPress={onUnlock} style={{ minHeight: 44, paddingHorizontal: 24, borderRadius: 99, backgroundColor: c.accentFill, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: c.onAccent, fontSize: 17, fontWeight: '600' }}>{t('m.unlock')}</Text>
      </Press>
    </View>
  );
}

export type Tab = 'inbox' | 'search' | 'today' | 'settings';
export function TabBar({ tab, onTab, today, badge }: { tab: Tab; onTab: (t: Tab) => void; today: boolean; badge: number }) {
  const { c, dark } = useTheme();
  const items: [Tab, string, string][] = [['inbox', 'inbox', t('box.inbox')], ['search', 'search', t('search')], ...(today ? [['today', 'sparkles', t('m.today')] as [Tab, string, string]] : []), ['settings', 'settings', t('settings')]];
  return (
    <Blur dark={dark} fallback={c.barBg} style={{ flexDirection: 'row', borderTopWidth: hair, borderTopColor: c.line }}>
      {items.map(([k, ic, label]) => {
        const on = tab === k;
        return (
          // Sekme geçişi bilerek hareketsiz (eşler arasında derinlik yok; günde onlarca kez).
          <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={k === 'inbox' && badge ? `${label}, ${t('n.unread', { n: badge })}` : label}
            onPress={() => onTab(k)} style={{ flex: 1, alignItems: 'center', paddingTop: 7, paddingBottom: 4, minHeight: 50 }}>
            <View>
              <Icon name={ic} size={25} color={on ? c.accent : c.text3} />
              {k === 'inbox' && badge ? (
                <View style={{ position: 'absolute', top: -5, left: 15, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: c.dangerFill, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: '#ffffff', fontSize: 11.5, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{badge > 99 ? '99+' : badge}</Text>
                </View>
              ) : null}
            </View>
            <Text style={{ fontSize: 10.5, fontWeight: '500', marginTop: 2, color: on ? c.accent : c.text3 }}>{label}</Text>
          </Pressable>
        );
      })}
    </Blur>
  );
}

export type Option = { icon: string; label: string; sf?: string; hint?: string; danger?: boolean; on?: boolean; run: () => void };
/** Sayfa içeriği: başlık + seçenekler (ertele, taşı, önizleme eylemleri). Sayfanın kendisi yığında (nav: formSheet).
 *  Seçince önce sayfa kapanır, eylem hemen çalışır. Dokunsal yok: sonuç bildirimi eylemin kendisinde. */
export function OptionSheet({ title, options, onClose, children }: { title: string; options: Option[]; onClose: () => void; children?: React.ReactNode }) {
  const { c } = useTheme();
  const { height } = useWindowDimensions();
  return (
    <View style={{ paddingTop: nativeChrome ? 24 : 0, paddingBottom: nativeChrome ? 32 : 8 }}>
      {nativeChrome ? null : <View style={{ alignItems: 'center', paddingVertical: 8 }}><View style={{ width: 36, height: 5, borderRadius: 3, backgroundColor: c.line }} /></View>}
      <Text accessibilityRole="header" numberOfLines={2} style={{ fontSize: 17, fontWeight: '600', color: c.text, textAlign: 'center', paddingBottom: 8, paddingHorizontal: 24 }}>{title}</Text>
      <ScrollView style={{ maxHeight: height * 0.7 }}>
        {children}
        {options.map((o, i) => (
          <Pressable key={i} accessibilityRole="button" onPress={() => { onClose(); o.run(); }}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 52, paddingHorizontal: 24, backgroundColor: pressed ? c.surface2 : 'transparent' })}>
            <Icon name={o.icon} size={22} color={o.danger ? c.danger : c.accent} />
            <Text style={{ flex: 1, fontSize: 17, color: o.danger ? c.danger : c.text }}>{o.label}</Text>
            {o.hint ? <Text style={{ fontSize: 15, color: c.text3 }}>{o.hint}</Text> : null}
            {o.on ? <Icon name="check" size={20} color={c.accent} /> : null}
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/** Erteleme seçenekleri (web/js/store.js timeOptions ile aynı kurallar). */
export function snoozeTimes(now = new Date()) {
  const at = (days: number, hh: number) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(hh, 0, 0, 0); return d.getTime(); };
  const out: { label: string; at: number }[] = [];
  if (now.getHours() < 17) out.push({ label: t('time.tonight'), at: at(0, 18) }); else out.push({ label: t('time.in3h'), at: now.getTime() + 3 * 3600e3 });
  out.push({ label: t('time.tomorrow'), at: at(1, 8) });
  const dow = now.getDay();
  if (dow >= 1 && dow <= 4) out.push({ label: t('time.weekend'), at: at(6 - dow, 9) });
  out.push({ label: t('time.nextweek'), at: at(dow === 0 ? 8 : 8 - dow, 8) });
  return out;
}

/** Basılı tutunca açılan sayfanın üstündeki önizleme (gönderen, konu, son postanın başı); eylemler altında (OptionSheet). */
export function Peek({ client, th, mine }: { client: KumruClient; th: Thread; mine: Set<string> }) {
  const { c } = useTheme();
  const [last, setLast] = useState<Message | null>(null);
  useEffect(() => { client.thread(th.id).then((d) => setLast(d.messages[d.messages.length - 1] ?? null)).catch(() => {}); }, [th.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const p = people(th, mine);
  return (
    <View style={{ marginHorizontal: 16, marginBottom: 8, padding: 16, gap: 4, borderRadius: 16, borderCurve: 'continuous', backgroundColor: c.surface2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Avatar who={p.first} size={36} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: c.text }}>{p.text}</Text>
          <Text style={{ fontSize: 13, color: c.text3 }}>{last ? fmtFull(last.date) : fmtShort(th.date)}</Text>
        </View>
      </View>
      <Text numberOfLines={2} style={{ fontSize: 17, fontWeight: '600', color: c.text }}>{th.subject || t('nosubject')}</Text>
      <Text numberOfLines={6} style={{ fontSize: 15, lineHeight: 20, color: c.text2 }}>{(last?.text || th.snippet || '').trim()}</Text>
    </View>
  );
}

/** Konuşmanın altında mesajlaşma gibi yanıt kutusu. AI açıksa üç öneri: dokununca KUTUYA yazılır, gönderilmez.
 *  auto (yanıt bekleyen posta) ya da "Yanıt öner" (suggest) ile üç öneri önceden hazırlanır; dokununca hemen kutuya düşer. */
const INTENTS = ['accept', 'decline', 'later'] as const;
export function QuickReply({ client, last, aiDraft, onSent, notify, auto, suggest: want = 0, setup }: {
  client: KumruClient; last: Message; aiDraft: boolean; onSent: (id: number) => void; notify: (s: string) => void;
  auto?: boolean; suggest?: number; setup?: () => void;
}) {
  const { c, dark } = useTheme();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<null | 'send' | string>(null);
  const [ready, setReady] = useState<Partial<Record<string, string>>>({});
  const [err, setErr] = useState<(Error & { code?: string }) | null>(null);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const draft = (k: string) => cached(`draft:${lang()}:${last.id}:${k}`, 24 * HOUR, () => client.aiDraft(last.id, k as 'accept'), client);
  const failed = useRef(new Set<string>());   // yeniden denemede yalnız bunlar istenir (başarılılar ücretlendirilmişti)
  const prepare = () => {
    setErr(null);
    for (const k of INTENTS) draft(k).then((r) => setReady((o) => ({ ...o, [k]: r.text.trim() })), (e) => { failed.current.add(k); setErr(e); });
  };
  useEffect(() => { if (aiDraft && (auto || want)) prepare(); }, [aiDraft, auto, want]);   // eslint-disable-line react-hooks/exhaustive-deps
  const suggest = async (intent: 'accept' | 'decline' | 'later') => {
    if (ready[intent]) { setText(ready[intent]!); input.current?.focus(); return; }
    setBusy(intent); setErr(null);
    try { const r = await draft(intent); setText(r.text.trim()); input.current?.focus(); } catch (e) { setErr(e as Error); } finally { setBusy(null); }
  };
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy('send');
    try {
      // Yazma penceresiyle aynı kurallar: alıcı, konu, alıntı ve imza sunucunun yanıt hazırlığından (prefill) gelir.
      const p = await client.prefill('reply', last.id);
      const r = await client.send({ account_id: p.account_id, reply_to_message_id: p.reply_to_message_id, to: p.to, cc: p.cc, subject: p.subject,
        text: text.trim() + (p.signature ? `\n\n${p.signature}` : '') + (p.text || '') });
      setText(''); input.current?.blur(); onSent(r.id);
    } catch (e) { notify(errText(e as Error)); } finally { setBusy(null); }
  };
  return (
    <Blur dark={dark} fallback={c.barBg} style={{ borderTopWidth: hair, borderTopColor: c.line, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 8, gap: 8 }}>
      {aiDraft && !text && err ? <AiError error={err} retry={() => { failed.current.forEach((k) => forget(`draft:${lang()}:${last.id}:${k}`, client)); failed.current.clear(); prepare(); }} setup={setup} /> : null}
      {aiDraft && !text && !err ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, alignItems: 'center' }} keyboardShouldPersistTaps="handled">
          <Icon name="sparkles" size={17} color={c.accent} />
          {INTENTS.map((k) => {
            // Hazırlanıyor: önceden yükleme sürerken soluk. Hazırsa İzRota PillButton gibi açık vurgu yıkaması: ekranın tek dolu
            // düğmesi Özetle kalır, üç öneri onunla yarışmaz.
            const loading = busy === k || ((auto || want > 0) && !ready[k]);
            return (
              <Press key={k} accessibilityRole="button" accessibilityHint={t('ai.note')} accessibilityState={{ busy: loading }} onPress={() => suggest(k)} disabled={!!busy}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, minHeight: 36, borderRadius: 99, backgroundColor: c.accentSoft, opacity: loading ? 0.5 : 1 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: c.accent }}>{busy === k ? t('ai.drafting') : t(`ai.intent.${k}`)}</Text>
              </Press>
            );
          })}
        </ScrollView>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <TextInput ref={input} value={text} onChangeText={setText} multiline placeholder={`${t('m.quick.ph')}: ${nameOf(last.from)}`} placeholderTextColor={c.text3}
          accessibilityLabel={t('m.quick.ph')}
          style={{ flex: 1, maxHeight: 140, minHeight: 38, borderRadius: 19, borderWidth: hair, borderColor: c.line, backgroundColor: c.surface2, color: c.text, fontSize: 16, paddingHorizontal: 14, paddingTop: 9, paddingBottom: 9 }} />
        <Press accessibilityRole="button" accessibilityLabel={t('send')} onPress={send} disabled={!text.trim() || !!busy}
          style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: text.trim() && !busy ? c.accentFill : c.fill2 }}>
          <Icon name="up" size={20} color={text.trim() && !busy ? c.onAccent : c.text3} />
        </Press>
      </View>
    </Blur>
  );
}

/** Ayarlar > Bu telefon: Face ID kilidi ve simge rozeti (kit Toggle ile; ayarlar sağlayıcısının içinde çizilir). */
export function PhoneSettings({ device }: { device: DeviceKit }) {
  const [prefs, setPrefs] = useState(device.prefs);
  const [note, setNote] = useState<string | null>(null);
  const set = async (k: 'lock' | 'badge', v: boolean) => {
    const r = await device.setPref(k, v);
    if (r === 'ok') { setPrefs((p) => ({ ...p, [k]: v })); setNote(null); }
    else setNote(t(k === 'lock' ? 'm.lock.none' : 'm.badge.denied'));
  };
  return (
    <Section title={t('m.phone')}>
      <Toggle label={t('m.lock')} sub={t('m.lock.h')} value={prefs.lock} onChange={(v) => set('lock', v)} />
      <Toggle label={t('m.badge')} sub={t('m.badge.h')} value={prefs.badge} onChange={(v) => set('badge', v)} />
      {note ? <Note kind="warn">{note}</Note> : null}
    </Section>
  );
}
