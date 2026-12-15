// Ortak küçük bileşenler (Iconly dili, Pano ui.tsx'ten uyarlandı): simge, avatar, daire düğme, çip, durum noktası, büyük sayı,
// hap/segment seçici (kayan gösterge), birincil siyah düğme, bildirim (toast), boş durum. Değerler yalnız theme.ts'ten.
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Image, Pressable, ScrollView, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './text';
import { SvgXml } from 'react-native-svg';
import { P } from './iconPaths';
import { card, motion, radius, rowShape, size, space, type, useTheme } from './theme';
import { avatarColor, initials } from './format';
import type { Addr } from './api';
import { Appear, Press, Roll, haptic, useReduced } from './motion';

export function Icon({ name, size: sz = 20, color, filled }: { name: string; size?: number; color?: string; filled?: boolean }) {
  const { c } = useTheme();
  // İnce çizgi simge (Iconly): 1.6 çizgi.
  const xml = `<svg viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${P[name] || ''}</svg>`;
  return <SvgXml xml={xml} width={sz} height={sz} color={color || c.text} />;
}

/** Motor kökü: gönderen resmi GET /api/avatar'dan gelir (API.md). Yoksa ya da yüklenemezse baş harfler kalır. */
export const AvatarBase = createContext<string | null>(null);
const noAvatar = new Set<string>();   // 404 alınan adresler: oturum boyunca yeniden istenmez
export function Avatar({ who, size: sz = size.avatar }: { who?: Addr | null; size?: number }) {
  const { c, look } = useTheme();
  const r = rowShape(look).avatarRadius(sz);   // Canlı: köşeli avatar
  const base = useContext(AvatarBase);
  const email = (who?.email || '').toLowerCase();
  const [failed, setFailed] = useState(false);
  const pic = base != null && email && !failed && !noAvatar.has(email);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: sz, height: sz, borderRadius: r, backgroundColor: avatarColor(who?.email || '?'), alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: c.avInk, fontSize: Math.round(sz * 0.36), fontWeight: '600' }}>{initials(who)}</Text>
      {pic ? <Image source={{ uri: `${base}/api/avatar?email=${encodeURIComponent(email)}` }} onError={() => { noAvatar.add(email); setFailed(true); }}
        style={{ position: 'absolute', width: sz, height: sz, borderRadius: r, backgroundColor: c.base }} /> : null}
    </View>
  );
}

/** Simge düğmesi. circle: 44 pt beyaz (koyuda cam) daire, ince çizgi simge, hafif gölge (Iconly üst düğmeler); dot: okunmamış noktası. */
export function IconButton({ name, label, onPress, color, size: sz = 22, style, filled, circle, dot }: {
  name: string; label: string; onPress: () => void; color?: string; size?: number; style?: StyleProp<ViewStyle>; filled?: boolean; circle?: boolean; dot?: boolean;
}) {
  const { c } = useTheme();
  return (
    <Press accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={space.xs}
      style={[{ minWidth: size.hit, minHeight: size.hit, alignItems: 'center', justifyContent: 'center', borderRadius: radius.full },
        circle ? { width: size.hit, height: size.hit, backgroundColor: c.glass, borderWidth: 1, borderColor: c.edge, boxShadow: c.btnShadow } as ViewStyle : null, style]}>
      <Icon name={name} size={circle ? 20 : sz} color={color || c.text} filled={filled} />
      {dot ? <View style={{ position: 'absolute', top: 11, right: 12, width: 8, height: 8, borderRadius: 4, backgroundColor: c.dangerFill, borderWidth: 1.5, borderColor: c.surface }} /> : null}
    </Press>
  );
}

/** Durum çipi: rengin yumuşak tonu zemin, renkli kelime (renk yalnız durum için). Metin içinde de durabilir (Text). */
export function Chip({ text, tone, sel }: { text: string; tone?: 'reply' | 'accent'; sel?: boolean }) {
  const { c } = useTheme();
  // sel: seçili (vurgu zeminli) satır; amber/mor zemin ters zeminde okunmaz.
  const bg = sel ? c.track : tone === 'reply' ? c.warnSoft : tone === 'accent' ? c.accentSoft : c.surface2;
  const fg = sel ? c.selInk : tone === 'reply' ? c.warn : tone === 'accent' ? c.accent : c.text2;
  return <Text style={{ ...type.label, lineHeight: 20, backgroundColor: bg, color: fg, paddingHorizontal: space.s, borderRadius: radius.chip, overflow: 'hidden' }}>{text}</Text>;
}

/** Renkli nokta + kelime (Iconly "● Ready"). */
export function StatusDot({ text, color }: { text: string; color: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      <Text numberOfLines={1} style={{ ...type.foot, color: c.text3 }}>{text}</Text>
    </View>
  );
}

/** Büyük kalın sayı + küçük soluk birim (s08 "850 ml"). */
export function Stat({ n, unit, big, label }: { n: number | string; unit?: string; big?: boolean; label?: string }) {
  const { c } = useTheme();
  return (
    <View accessible accessibilityLabel={label ?? `${n} ${unit || ''}`} style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.xs }}>
      <Roll value={n} style={{ ...(big ? type.hero : type.number), color: c.text }} />
      {unit ? <Text style={{ ...type.unit, color: c.text3 }}>{unit}</Text> : null}
    </View>
  );
}

/** Daire içinde ince çizgi simge: renkli simge, rengin çok açık tonu zemin (dolu renkli karo yok). */
export function IconDot({ name, color, size: sz = size.icon, bg }: { name: string; color: string; size?: number; bg?: string }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: sz, height: sz, borderRadius: sz / 2, backgroundColor: bg ?? tone(color), alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={Math.round(sz * 0.5)} color={color} />
    </View>
  );
}
/** #RRGGBB rengin %12 tonu (daire zemini). Hex olmayan (rgba) renk olduğu gibi döner. */
export const tone = (hex: string, a = 0.12) => (/^#[0-9a-f]{6}$/i.test(hex) ? `${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}` : hex);

/** Hap düğme: birincil siyah dolu (koyuda açık), ikincil kart rengi, tehlike kırmızı yazı. */
export function Button({ label, onPress, kind = 'primary', small, disabled, busy, icon, a11y }: {
  label: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'danger' | 'soft'; small?: boolean; disabled?: boolean; busy?: boolean; icon?: string; a11y?: string;
}) {
  const { c } = useTheme();
  const fg = kind === 'primary' ? c.onInk : kind === 'danger' ? c.danger : kind === 'soft' ? c.accent : c.text;
  const bg: ViewStyle = kind === 'primary' ? { backgroundColor: c.ink } : kind === 'soft' ? { backgroundColor: c.accentSoft } : kind === 'danger' ? { backgroundColor: c.dangerSoft } : card(c, radius.full);
  return (
    <Press accessibilityRole="button" accessibilityLabel={a11y ?? label} accessibilityState={{ disabled: !!(disabled || busy), busy }} disabled={disabled || busy} onPress={onPress}
      style={[bg, { flexDirection: 'row', gap: space.s, minHeight: small ? size.hit : size.hit + 8, paddingHorizontal: small ? space.l : space.xl,
        borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1 }]}>
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={small ? 16 : 18} color={fg} /> : null}
      <Text numberOfLines={1} style={{ ...(small ? type.sub : type.headline), fontWeight: '600', color: fg }}>{label}</Text>
    </Press>
  );
}

type Box = { x: number; y: number; w: number; h: number };
/** Seçicilerin kayan göstergesi: seçili parçanın arkasındaki zemin yeni seçime yayla kayar ve kayarken yatayda %12 esner, merkezden
 *  (Pano useGosterge). "Hareketi azalt" açıksa yerinde belirir. */
function useSlider(value: string) {
  const reduce = useReduced();
  const [boxes, setBoxes] = useState<Record<string, Box>>({});
  const x = useRef(new Animated.Value(0)).current, w = useRef(new Animated.Value(0)).current, st = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  const b = boxes[value];
  useEffect(() => {
    if (!b) return;
    if (first.current || reduce) { x.setValue(b.x); w.setValue(b.w); first.current = false; return; }
    const sp = { ...motion.spring, useNativeDriver: false };
    Animated.parallel([Animated.spring(x, { toValue: b.x, ...sp }), Animated.spring(w, { toValue: b.w, ...sp }),
      Animated.sequence([Animated.timing(st, { toValue: 1 + motion.stretch, duration: motion.press, useNativeDriver: false }), Animated.spring(st, { toValue: 1, ...sp })])]).start();
  }, [b?.x, b?.w, reduce]);   // eslint-disable-line react-hooks/exhaustive-deps
  const measure = (k: string) => (e: LayoutChangeEvent) => { const l = e.nativeEvent.layout; setBoxes((o) => ({ ...o, [k]: { x: l.x, y: l.y, w: l.width, h: l.height } })); };
  // Esneme: genişlik w*st, sola (st-1)/2*w kayar ki merkez yerinde kalsın.
  const width = Animated.multiply(w, st), shift = Animated.multiply(w, st.interpolate({ inputRange: [1, 2], outputRange: [0, 0.5] }));
  const style = { position: 'absolute' as const, left: 0, top: b?.y ?? 0, height: b?.h ?? 0, width, transform: [{ translateX: Animated.subtract(x, shift) }], opacity: b ? 1 : 0, borderRadius: radius.full };
  return { measure, style, ready: !!b };
}

export type HapOption<T extends string> = { key: T; label: string; count?: number };
/** Hap seçici (Iconly s05): seçili siyah dolu hap, diğerleri kart rengi; siyah zemin seçime kayar, seçimde dokunsal tık. */
export function Haps<T extends string>({ options, value, onChange, label, scroll, role = 'tab' }: { options: HapOption<T>[]; value: T; onChange: (v: T) => void; label: string; scroll?: boolean; role?: 'tab' | 'radio' | 'button' }) {
  const { c } = useTheme();
  const sl = useSlider(value);
  const items = (
    <>
      <Animated.View pointerEvents="none" style={[sl.style, { backgroundColor: c.ink }]} />
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Press key={o.key} onLayout={sl.measure(o.key)} accessibilityRole={role} accessibilityState={{ selected: on, checked: role === 'radio' ? on : undefined }}
            accessibilityLabel={o.count ? `${o.label}, ${o.count}` : o.label} onPress={() => { if (!on) { haptic.tick(); onChange(o.key); } }} hitSlop={space.xs}
            style={[{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: space.l, borderRadius: radius.full },
              on ? (sl.ready ? null : { backgroundColor: c.ink }) : card(c, radius.full)]}>
            <Text style={{ ...type.headline, fontSize: type.sub.fontSize + 1, color: on ? c.onInk : c.text }}>{o.label}</Text>
            {o.count ? <Roll value={o.count} style={{ ...type.label, ...tabNums, color: on ? c.onInk : c.text3, opacity: on ? 0.7 : 1 }} /> : null}
          </Press>
        );
      })}
    </>
  );
  const group = role === 'tab' ? 'tablist' : role === 'radio' ? 'radiogroup' : undefined;
  return scroll ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole={group} accessibilityLabel={label}
      contentContainerStyle={{ gap: space.s, paddingHorizontal: space.edge, paddingVertical: space.xs }}>{items}</ScrollView>
  ) : <View accessibilityRole={group} accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>{items}</View>;
}
const tabNums = { fontVariant: ['tabular-nums' as const] };

/** Segment kontrol (iOS gibi): gri iz, seçili parça beyaz (koyuda açık cam) ve seçime kayar. */
export function Segment<T extends string>({ options, value, onChange, label, small }: { options: HapOption<T>[]; value: T; onChange: (v: T) => void; label: string; small?: boolean }) {
  const { c } = useTheme();
  const sl = useSlider(value);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', padding: space.xs, borderRadius: radius.full, backgroundColor: c.track }}>
      <Animated.View pointerEvents="none" style={[sl.style, { backgroundColor: c.trackOn, boxShadow: c.btnShadow } as never]} />
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable key={o.key} onLayout={sl.measure(o.key)} accessibilityRole="radio" accessibilityState={{ checked: on, selected: on }} aria-checked={on}
            onPress={() => { if (!on) { haptic.tick(); onChange(o.key); } }} hitSlop={{ top: space.s, bottom: space.s }}
            style={[{ flex: small ? undefined : 1, minHeight: small ? 30 : 38, paddingHorizontal: space.m, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
              on && !sl.ready ? { backgroundColor: c.trackOn } : null]}>
            <Text numberOfLines={1} style={{ ...(small ? type.foot : type.sub), fontWeight: '600', color: on ? c.text : c.text3 }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export type ToastMsg = { text: string; action?: { label: string; run: () => void }; id: number };
/** Bildirim: siyah hap (koyuda açık), alttan yükselip hafif zıplayarak oturur (telefonda). */
export function Toast({ msg, bottom = 24 }: { msg: ToastMsg | null; bottom?: number }) {
  const { c } = useTheme();
  if (!msg) return null;
  return (
    <Appear key={msg.id} from="toast" pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom, alignItems: 'center', zIndex: 60 }}>
      <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, maxWidth: 480, marginHorizontal: space.l, paddingVertical: space.m, paddingHorizontal: space.edge, borderRadius: radius.full, backgroundColor: c.invBg, boxShadow: c.shadow } as ViewStyle}>
        <Text style={{ ...type.body, color: c.invText, flexShrink: 1 }}>{msg.text}</Text>
        {msg.action ? (
          <Pressable accessibilityRole="button" onPress={msg.action.run} hitSlop={10}>
            <Text style={{ ...type.headline, color: c.invAccent }}>{msg.action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    </Appear>
  );
}

/** Boş/hata durumu: daire içinde simge, başlık, tek cümle ve en çok bir eylem (ör. "Yeniden dene", "Aramayı temizle").
 *  warn: hata/çevrimdışı (turuncu), yoksa nötr. Simge süs değil, durumun türünü bir bakışta söyler. */
export function Empty({ title, detail, action, icon, warn }: { title: string; detail?: string; action?: { label: string; run: () => void; secondary?: boolean }; icon?: string; warn?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingVertical: space.xxxl, paddingHorizontal: space.xl, gap: space.s }}>
      {icon ? <View style={{ marginBottom: space.s }}><IconDot name={icon} size={size.fab + 8} color={warn ? c.warn : c.text2} bg={warn ? c.warnSoft : c.glass} /></View> : null}
      <Text style={{ ...type.title3, color: c.text, textAlign: 'center' }}>{title}</Text>
      {detail ? <Text style={{ ...type.sub, color: c.text3, textAlign: 'center' }}>{detail}</Text> : null}
      {action ? <View style={{ marginTop: space.m }}><Button kind={action.secondary ? 'secondary' : 'primary'} label={action.label} onPress={action.run} /></View> : null}
    </View>
  );
}
