// Ortak yapı taşları + bağlam. Yalnız react-native bileşenleri; WebView yok.
import React, { createContext, useContext, useMemo } from 'react';
import { ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, Switch, View } from 'react-native';
import { Text, TextInput } from '@kumru/ui/src/text';
import { Button, Haps, Icon, IconDot, Segment } from '@kumru/ui/src/ui';
import { useNavHeader } from '@kumru/ui/src/nav';
import { card, radius, screenBg, size, space, type } from '@kumru/ui/src/theme';
import type { Theme } from './theme';
import type { Tint } from './tint';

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
  native?: boolean;     // ekranlar sistemin yığınında: başlık ve geri düğmesi sistemin üst çubuğunda (iOS)
}

interface Ctx { theme: Theme; t: TFn; api: Api; lang: 'tr' | 'en'; native: boolean }
const C = createContext<Ctx>(null as any);
export const useK = () => useContext(C);
export function Provider({ api, theme, t, lang = 'tr', native = false, children }: ScreenProps & { children: React.ReactNode }) {
  // Sunucudan gelen t, değişkenleri yerleştirmeyebilir: yer tutucuları burada da doldururuz.
  const tt = useMemo<TFn>(() => (k, v) => { let s = t(k, v); if (v) for (const [a, b] of Object.entries(v)) s = s.split(`{${a}}`).join(String(b)); return s; }, [t]);
  return <C.Provider value={{ theme, t: tt, api, lang, native }}>{children}</C.Provider>;
}

export const errText = (t: TFn, e: any) => { const k = `err.${e?.code}`; const s = t(k); return s !== k ? s : e?.message || t('err.internal'); };
export const openUrl = (u?: string | null) => { if (u && /^https:\/\//.test(u)) Linking.openURL(u).catch(() => {}); };

/** Ekran. native: başlık sistemin üst çubuğunda (yığındaki her sayfa ayrı ekran). sub: aynı sayfanın iç durumu (kural düzenleme
 *  gibi); sistem geri düğmesi bütün sayfayı kapattığı için iç durum kendi geri düğmesini çizer. large: kök sayfa (büyük başlık). */
export function Screen({ title, onBack, backLabel, children, footer, large, sub, refresh }: { title: string; onBack?: () => void; backLabel?: string; children: React.ReactNode; footer?: React.ReactNode; large?: boolean; sub?: boolean;
  refresh?: { busy: boolean; run: () => void } }) {   // refresh: çek-yenile
  const { theme: th, native } = useK();
  const sys = native && !sub;
  useNavHeader(sys ? { title, large } : null);
  return (
    <View style={{ flex: 1, ...screenBg(th.colors) }}>
      {/* Iconly üst satır: geri dairesi + önceki ekranın adı, altında büyük kalın başlık. */}
      {/* Sekme kökü (geri yok): başlık her sekmede aynı yükseklikte (space.top, gelen kutusu ve Ara ile aynı). */}
      {sys ? null : <View style={{ paddingHorizontal: space.edge, paddingTop: onBack || sub ? space.m : space.top, paddingBottom: space.xs, gap: space.s, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
        {onBack ? <Pressable accessibilityRole="button" accessibilityLabel={backLabel} onPress={onBack} hitSlop={space.s} style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, alignSelf: 'flex-start' }}>
          <View style={{ width: size.hit, height: size.hit, alignItems: 'center', justifyContent: 'center', ...card(th.colors, radius.full), boxShadow: th.colors.btnShadow }}><Icon name="back" size={20} color={th.colors.text} /></View>
          <Text style={{ ...type.sub, color: th.colors.text3 }}>{backLabel}</Text></Pressable> : null}
        <Text accessibilityRole="header" style={{ ...(sub ? type.title1 : type.large), color: th.colors.text }}>{title}</Text>
      </View>}
      <ScrollView contentInsetAdjustmentBehavior={sys ? 'automatic' : undefined} refreshControl={refresh ? <RefreshControl refreshing={refresh.busy} onRefresh={refresh.run} tintColor={th.colors.text3} /> : undefined} contentContainerStyle={{ padding: space.l, paddingBottom: space.xxl + space.s, gap: space.xl, width: '100%', maxWidth: 720, alignSelf: 'center' }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      {footer}
    </View>
  );
}

export function Section({ title, hint, children }: { title?: string; hint?: string; children: React.ReactNode }) {
  const { theme: th } = useK();
  const kids = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={{ gap: space.s }}>
      {title ? <Text accessibilityRole="header" style={{ ...type.title3, color: th.colors.text, paddingHorizontal: space.xs }}>{title}</Text> : null}
      <View style={{ ...card(th.colors, th.radius.row), overflow: 'hidden' }}>
        {/* Ayırıcı yalnız metin hizasından başlar (iOS gruplu liste); satırın kendisi kaydırılmaz. */}
        {kids.map((k, i) => <View key={i}>{i ? <View style={{ height: 1, marginLeft: space.l, backgroundColor: th.colors.line }} /> : null}{k}</View>)}
      </View>
      {hint ? <Text style={{ ...type.foot, color: th.colors.text3, paddingHorizontal: space.xs }}>{hint}</Text> : null}
    </View>
  );
}

/** Daire içinde ince çizgi simge (Iconly). Renk az ve anlamlı: kırmızı = tehlike/bildirim, mor/çivit = yapay zekâ (vurgu),
 *  diğerleri nötr mürekkep + hafif gri zemin. */
export function TintIcon({ name, color }: { name: string; color: Tint }) {
  const { theme: th } = useK();
  const c = th.colors;
  const [fg, bg] = color === 'red' ? [c.danger, c.dangerSoft] : color === 'purple' || color === 'indigo' ? [c.accent, c.accentSoft] : [c.text, c.surface2];
  return <IconDot name={name} size={size.iconS + 6} color={fg} bg={bg} />;
}

export function Row({ label, sub, right, left, icon, value, onPress, chevron, danger, disabled, selected }: { left?: React.ReactNode; icon?: [string, Tint]; value?: string; label: string; sub?: string; right?: React.ReactNode; onPress?: () => void; chevron?: boolean; danger?: boolean; disabled?: boolean; selected?: boolean }) {
  const { theme: th } = useK();
  const body = (
    <View style={{ minHeight: th.hit + 8, paddingHorizontal: space.l, paddingVertical: space.m, flexDirection: 'row', alignItems: 'center', gap: space.m }}>
      {icon ? <TintIcon name={icon[0]} color={icon[1]} /> : left}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ ...type.headline, color: danger ? th.colors.danger : th.colors.text }}>{label}</Text>
        {sub ? <Text style={{ ...type.foot, color: th.colors.text3, marginTop: 2 }}>{sub}</Text> : null}
      </View>
      {value ? <Text numberOfLines={1} style={{ ...type.sub, color: th.colors.text3, flexShrink: 1, maxWidth: '45%' }}>{value}</Text> : null}
      {right}
      {selected ? <View accessibilityElementsHidden><IconDot name="check" size={size.iconS - 4} color={th.colors.onInk} bg={th.colors.ink} /></View> : null}
      {chevron ? <View accessibilityElementsHidden><Icon name="right" size={16} color={th.colors.text3} /></View> : null}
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
  // Iconly: birincil siyah dolu hap, diğeri kart rengi (koyuda cam), tehlike kırmızı yazılı yumuşak zemin.
  void th;
  return <Button label={label} onPress={onPress} kind={kind === 'default' ? 'secondary' : kind} small={small} disabled={disabled} busy={busy} />;
}

export function Field({ label, hint, value, onChange, secure, multiline, placeholder, keyboard, autoFocus, editable = true }: { label: string; hint?: string; value: string; onChange: (v: string) => void; secure?: boolean; multiline?: boolean; placeholder?: string; keyboard?: 'default' | 'email-address' | 'numeric' | 'url'; autoFocus?: boolean; editable?: boolean }) {
  const { theme: th } = useK();
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ ...type.sub, fontWeight: '600', color: th.colors.text2, paddingHorizontal: space.xs }}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} secureTextEntry={secure} multiline={multiline} placeholder={placeholder} placeholderTextColor={th.colors.text3}
        keyboardType={keyboard} autoCapitalize="none" autoCorrect={false} autoFocus={autoFocus} editable={editable}
        style={{ ...card(th.colors, th.radius.field), ...type.body, minHeight: th.hit + 8, color: th.colors.text, paddingHorizontal: space.l, paddingVertical: multiline ? space.m : space.s, textAlignVertical: multiline ? 'top' : 'center', ...(multiline ? { minHeight: 96 } : {}) }} />
      {hint ? <Text style={{ ...type.foot, color: th.colors.text3, paddingHorizontal: space.xs }}>{hint}</Text> : null}
    </View>
  );
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return <Segment label={label} value={value} onChange={onChange} options={options.map(([key, l]) => ({ key, label: l }))} />;
}

/** Hap seçici (Iconly; ör. tema: Açık / Koyu / Sistem). Her hap seçili durumlu düğme (eski seçim satırlarıyla aynı rol). */
export function HapSel<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return <Haps role="button" label={label} value={value} onChange={onChange} options={options.map(([key, l]) => ({ key, label: l }))} />;
}

export function Note({ kind = 'info', title, children }: { kind?: 'info' | 'warn' | 'bad'; title?: string; children?: React.ReactNode }) {
  const { theme: th } = useK();
  const bg = kind === 'bad' ? th.colors.dangerSoft : kind === 'warn' ? th.colors.warnSoft : th.colors.accentSoft;
  const fg = kind === 'bad' ? th.colors.danger : kind === 'warn' ? th.colors.warn : th.colors.text2;
  return (
    <View accessibilityRole={kind === 'bad' ? 'alert' : undefined} style={{ backgroundColor: bg, borderRadius: th.radius.row, padding: space.m, gap: space.xs }}>
      {title ? <Text style={{ ...type.headline, fontWeight: '700', color: fg }}>{title}</Text> : null}
      {typeof children === 'string' ? <Text style={{ ...type.sub, color: th.colors.text }}>{children}</Text> : children}
    </View>
  );
}

export function Steps({ items }: { items: string[] }) {
  const { theme: th } = useK();
  return <View style={{ gap: space.s }}>{items.map((s, i) => (
    <View key={i} style={{ flexDirection: 'row', gap: space.s }}>
      <Text style={{ ...type.sub, fontWeight: '700', color: th.colors.text, width: 20 }}>{i + 1}.</Text>
      <Text style={{ ...type.sub, color: th.colors.text, flex: 1 }}>{s}</Text>
    </View>))}</View>;
}

export function P({ children, dim, size: sz = 16 }: { children: React.ReactNode; dim?: boolean; size?: number }) {
  const { theme: th } = useK();
  return <Text style={{ ...(sz >= 16 ? type.body : sz >= 14 ? type.sub : type.foot), color: dim ? th.colors.text3 : th.colors.text }}>{children}</Text>;
}

export function Loading() {
  const { theme: th, t } = useK();
  return <View accessibilityLiveRegion="polite" style={{ padding: space.xl, alignItems: 'center' }}><ActivityIndicator color={th.colors.text3} /><Text style={{ ...type.sub, color: th.colors.text3, marginTop: space.s }}>{t('loading')}</Text></View>;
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
      <View accessibilityRole="alert" style={{ backgroundColor: th.colors.raised, borderRadius: th.radius.sheet, borderCurve: 'continuous', padding: space.xl, gap: space.m, boxShadow: th.colors.shadow }}>
        <Text style={{ ...type.title2, color: th.colors.text }}>{q.title}</Text>
        <Text style={{ ...type.body, color: th.colors.text2 }}>{q.text}</Text>
        <Btn kind={q.danger ? 'danger' : 'primary'} label={q.ok} onPress={() => end(true)} />
        <Btn label={t('cancel')} onPress={() => end(false)} />
      </View>
    </View>) : null;
  return { ask, node };
}
