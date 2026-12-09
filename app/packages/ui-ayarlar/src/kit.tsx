// Ortak yapı taşları + bağlam. Yalnız react-native bileşenleri; WebView yok.
import React, { createContext, useContext, useMemo } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import type { Theme } from './theme';

export interface Api {
  get(path: string): Promise<any>;
  post(path: string, body?: any): Promise<any>;
  patch(path: string, body?: any): Promise<any>;
  del(path: string): Promise<any>;
}
export type TFn = (key: string, vars?: Record<string, string | number>) => string;
export interface ScreenProps {
  api: Api; theme: Theme; t: TFn; onClose?: () => void;
  lang?: 'tr' | 'en';   // yardım adımları ve sunucu metinleri için; verilmezse 'tr'
}

interface Ctx { theme: Theme; t: TFn; api: Api; lang: 'tr' | 'en' }
const C = createContext<Ctx>(null as any);
export const useK = () => useContext(C);
export function Provider({ api, theme, t, lang = 'tr', children }: ScreenProps & { children: React.ReactNode }) {
  // Sunucudan gelen t, değişkenleri yerleştirmeyebilir: yer tutucuları burada da doldururuz.
  const tt = useMemo<TFn>(() => (k, v) => { let s = t(k, v); if (v) for (const [a, b] of Object.entries(v)) s = s.split(`{${a}}`).join(String(b)); return s; }, [t]);
  return <C.Provider value={{ theme, t: tt, api, lang }}>{children}</C.Provider>;
}

export const errText = (t: TFn, e: any) => { const k = `err.${e?.code}`; const s = t(k); return s !== k ? s : e?.message || t('err.internal'); };
export const openUrl = (u?: string | null) => { if (u && /^https:\/\//.test(u)) Linking.openURL(u).catch(() => {}); };

export function Screen({ title, onBack, backLabel, children, footer }: { title: string; onBack?: () => void; backLabel?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  const { theme: th } = useK();
  return (
    <View style={{ flex: 1, backgroundColor: th.colors.bg }}>
      <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 6 }}>
        {onBack ? <Pressable accessibilityRole="button" onPress={onBack} style={{ minHeight: th.hit, justifyContent: 'center', alignSelf: 'flex-start' }}><Text style={{ color: th.colors.accent, fontSize: 17 }}>‹ {backLabel}</Text></Pressable> : null}
        <Text accessibilityRole="header" style={{ color: th.colors.text, fontSize: th.title.size, fontWeight: th.title.weight as '700', letterSpacing: -0.7 }}>{title}</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 16 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      {footer}
    </View>
  );
}

export function Section({ title, hint, children }: { title?: string; hint?: string; children: React.ReactNode }) {
  const { theme: th } = useK();
  const kids = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={{ gap: 6 }}>
      {title ? <Text accessibilityRole="header" style={{ color: th.colors.text3, fontSize: 13, fontWeight: '600', textTransform: th.style === 'keskin' ? 'uppercase' : 'none', letterSpacing: th.style === 'keskin' ? 0.8 : 0, paddingHorizontal: 4 }}>{title}</Text> : null}
      <View style={{ backgroundColor: th.colors.surface, borderRadius: th.radius.row, overflow: 'hidden' }}>
        {kids.map((k, i) => <View key={i} style={{ borderTopWidth: i ? 0.5 : 0, borderTopColor: th.colors.line }}>{k}</View>)}
      </View>
      {hint ? <Text style={{ color: th.colors.text3, fontSize: 13, paddingHorizontal: 4 }}>{hint}</Text> : null}
    </View>
  );
}

export function Row({ label, sub, right, left, onPress, chevron, danger, disabled, selected }: { left?: React.ReactNode; label: string; sub?: string; right?: React.ReactNode; onPress?: () => void; chevron?: boolean; danger?: boolean; disabled?: boolean; selected?: boolean }) {
  const { theme: th } = useK();
  const body = (
    <View style={{ minHeight: th.hit + 4, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      {left}
      <View style={{ flex: 1 }}>
        <Text style={{ color: danger ? th.colors.danger : th.colors.text, fontSize: 17 }}>{label}</Text>
        {sub ? <Text style={{ color: th.colors.text3, fontSize: 14, marginTop: 2 }}>{sub}</Text> : null}
      </View>
      {right}
      {selected ? <Text accessibilityElementsHidden style={{ color: th.colors.accent, fontSize: 18 }}>✓</Text> : null}
      {chevron ? <Text accessibilityElementsHidden style={{ color: th.colors.text3, fontSize: 20 }}>›</Text> : null}
    </View>
  );
  return onPress ? <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled} onPress={onPress} style={({ pressed }) => ({ backgroundColor: pressed ? th.colors.fill2 : 'transparent', opacity: disabled ? 0.5 : 1 })}>{body}</Pressable> : body;
}

export function Toggle({ label, value, onChange, sub }: { label: string; value: boolean; onChange: (v: boolean) => void; sub?: string }) {
  const { theme: th } = useK();
  return <Row label={label} sub={sub} right={<Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: th.colors.okFill, false: th.colors.fill2 }} thumbColor="#ffffff" {...({ activeThumbColor: "#ffffff" } as any)} />} />;
}

export function Btn({ label, onPress, kind = 'default', small, disabled, busy }: { label: string; onPress: () => void; kind?: 'primary' | 'default' | 'danger'; small?: boolean; disabled?: boolean; busy?: boolean }) {
  const { theme: th } = useK();
  const bg = kind === 'primary' ? th.colors.accentFill : kind === 'danger' ? th.colors.dangerSoft : th.colors.surface2;
  const fg = kind === 'primary' ? th.colors.onAccent : kind === 'danger' ? th.colors.danger : th.colors.accent;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!(disabled || busy), busy }} disabled={disabled || busy} onPress={onPress}
      style={({ pressed }) => ({ minHeight: th.hit, paddingHorizontal: small ? 14 : 20, borderRadius: th.radius.btn, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.45 : pressed ? 0.75 : 1, flexDirection: 'row', gap: 8 })}>
      {busy ? <ActivityIndicator color={fg} /> : null}
      <Text style={{ color: fg, fontSize: small ? 15 : 17, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, hint, value, onChange, secure, multiline, placeholder, keyboard, autoFocus, editable = true }: { label: string; hint?: string; value: string; onChange: (v: string) => void; secure?: boolean; multiline?: boolean; placeholder?: string; keyboard?: 'default' | 'email-address' | 'numeric' | 'url'; autoFocus?: boolean; editable?: boolean }) {
  const { theme: th } = useK();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: th.colors.text2, fontSize: 14, fontWeight: '600', paddingHorizontal: 4 }}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} secureTextEntry={secure} multiline={multiline} placeholder={placeholder} placeholderTextColor={th.colors.text3}
        keyboardType={keyboard} autoCapitalize="none" autoCorrect={false} autoFocus={autoFocus} editable={editable}
        style={{ minHeight: th.hit, backgroundColor: th.colors.surface, color: th.colors.text, borderRadius: th.radius.field, borderWidth: 0.5, borderColor: th.colors.lineStrong, paddingHorizontal: 14, paddingVertical: multiline ? 10 : 8, fontSize: 17, textAlignVertical: multiline ? 'top' : 'center', ...(multiline ? { minHeight: 96 } : {}) }} />
      {hint ? <Text style={{ color: th.colors.text3, fontSize: 13, paddingHorizontal: 4 }}>{hint}</Text> : null}
    </View>
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  const { theme: th } = useK();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', backgroundColor: th.colors.surface2, borderRadius: th.radius.field, padding: 2 }}>
      {options.map(([v, l]) => (
        <Pressable key={v} accessibilityRole="radio" accessibilityState={{ selected: v === value }} onPress={() => onChange(v)}
          style={{ flex: 1, minHeight: th.hit - 4, alignItems: 'center', justifyContent: 'center', borderRadius: Math.max(th.radius.field - 2, 4), backgroundColor: v === value ? th.colors.surface : 'transparent' }}>
          <Text style={{ color: th.colors.text, fontSize: 15, fontWeight: v === value ? '600' : '400' }}>{l}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Note({ kind = 'info', title, children }: { kind?: 'info' | 'warn' | 'bad'; title?: string; children?: React.ReactNode }) {
  const { theme: th } = useK();
  const bg = kind === 'bad' ? th.colors.dangerSoft : kind === 'warn' ? th.colors.warnSoft : th.colors.accentSoft;
  const fg = kind === 'bad' ? th.colors.danger : kind === 'warn' ? th.colors.warn : th.colors.text2;
  return (
    <View accessibilityRole={kind === 'bad' ? 'alert' : undefined} style={{ backgroundColor: bg, borderRadius: th.radius.row, padding: 12, gap: 4 }}>
      {title ? <Text style={{ color: fg, fontSize: 15, fontWeight: '700' }}>{title}</Text> : null}
      {typeof children === 'string' ? <Text style={{ color: th.colors.text, fontSize: 15 }}>{children}</Text> : children}
    </View>
  );
}

export function Steps({ items }: { items: string[] }) {
  const { theme: th } = useK();
  return <View style={{ gap: 8 }}>{items.map((s, i) => (
    <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
      <Text style={{ color: th.colors.accent, fontWeight: '700', width: 20, fontSize: 15 }}>{i + 1}.</Text>
      <Text style={{ color: th.colors.text, fontSize: 15, flex: 1 }}>{s}</Text>
    </View>))}</View>;
}

export function P({ children, dim, size = 16 }: { children: React.ReactNode; dim?: boolean; size?: number }) {
  const { theme: th } = useK();
  return <Text style={{ color: dim ? th.colors.text3 : th.colors.text, fontSize: size }}>{children}</Text>;
}

export function Loading() {
  const { theme: th, t } = useK();
  return <View accessibilityLiveRegion="polite" style={{ padding: 24, alignItems: 'center' }}><ActivityIndicator color={th.colors.accent} /><Text style={{ color: th.colors.text3, marginTop: 8 }}>{t('loading')}</Text></View>;
}

/** Sunucu isteği için küçük kanca: { data, error, reload }. */
export function useLoad<T>(fn: () => Promise<T>, deps: any[] = []) {
  const [st, set] = React.useState<{ data?: T; error?: any }>({});
  const [n, setN] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    fn().then((data) => live && set({ data }), (error) => live && set({ error }));
    return () => { live = false; };
  }, [n, ...deps]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { ...st, reload: () => setN((x) => x + 1) };
}

/** Uygulama içi onay kutusu (Alert web'de çalışmaz). `ask(...)` Promise<boolean> döner; `node` ekranın sonuna konur. */
export function useConfirm() {
  const { theme: th, t } = useK();
  const [q, setQ] = React.useState<null | { title: string; text: string; ok: string; danger?: boolean; res: (v: boolean) => void }>(null);
  const ask = (o: { title: string; text: string; ok: string; danger?: boolean }) => new Promise<boolean>((res) => setQ({ ...o, res }));
  const end = (v: boolean) => { q?.res(v); setQ(null); };
  const node = q ? (
    <View accessibilityViewIsModal style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: th.colors.scrim, justifyContent: 'center', padding: 24 }}>
      <View accessibilityRole="alert" style={{ backgroundColor: th.colors.raised, borderRadius: th.radius.sheet, padding: 20, gap: 12 }}>
        <Text style={{ color: th.colors.text, fontSize: 19, fontWeight: '700' }}>{q.title}</Text>
        <Text style={{ color: th.colors.text2, fontSize: 16 }}>{q.text}</Text>
        <Btn kind={q.danger ? 'danger' : 'primary'} label={q.ok} onPress={() => end(true)} />
        <Btn label={t('cancel')} onPress={() => end(false)} />
      </View>
    </View>) : null;
  return { ask, node };
}
