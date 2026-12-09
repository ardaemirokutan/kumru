// Ortak küçük bileşenler: simge, avatar, simge düğmesi, çip, bildirim (toast), boş durum.
import React, { createContext, useContext, useState } from 'react';
import { Image, Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { P } from './iconPaths';
import { font, rowShape, space, useTheme } from './theme';
import { avatarColor, initials } from './format';
import type { Addr } from './api';
import { Appear } from './motion';

export function Icon({ name, size = 20, color, filled }: { name: string; size?: number; color?: string; filled?: boolean }) {
  const { c } = useTheme();
  const xml = `<svg viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P[name] || ''}</svg>`;
  return <SvgXml xml={xml} width={size} height={size} color={color || c.text} />;
}

/** Motor kökü: gönderen resmi GET /api/avatar'dan gelir (API.md). Yoksa ya da yüklenemezse baş harfler kalır. */
export const AvatarBase = createContext<string | null>(null);
const noAvatar = new Set<string>();   // 404 alınan adresler: oturum boyunca yeniden istenmez
export function Avatar({ who, size = 40 }: { who?: Addr | null; size?: number }) {
  const { c, look } = useTheme();
  const r = rowShape(look).avatarRadius(size);   // Canlı: köşeli avatar
  const base = useContext(AvatarBase);
  const email = (who?.email || '').toLowerCase();
  const [failed, setFailed] = useState(false);
  const pic = base != null && email && !failed && !noAvatar.has(email);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: r, backgroundColor: avatarColor(who?.email || '?'), alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: c.avInk, fontSize: Math.round(size * 0.36), fontWeight: '600' }}>{initials(who)}</Text>
      {pic ? <Image source={{ uri: `${base}/api/avatar?email=${encodeURIComponent(email)}` }} onError={() => { noAvatar.add(email); setFailed(true); }}
        style={{ position: 'absolute', width: size, height: size, borderRadius: r, backgroundColor: c.base }} /> : null}
    </View>
  );
}

export function IconButton({ name, label, onPress, color, size = 22, style, filled }: {
  name: string; label: string; onPress: () => void; color?: string; size?: number; style?: StyleProp<ViewStyle>; filled?: boolean;
}) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6}
      style={({ pressed }) => [{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, opacity: pressed ? 0.5 : 1 }, style]}>
      <Icon name={name} size={size} color={color || c.accent} filled={filled} />
    </Pressable>
  );
}

export function Chip({ text, tone }: { text: string; tone?: 'reply' | 'accent' }) {
  const { c } = useTheme();
  const bg = tone === 'reply' ? c.warnSoft : tone === 'accent' ? c.accentSoft : c.surface2;
  const fg = tone === 'reply' ? c.warn : tone === 'accent' ? c.accent : c.text2;
  return <Text style={{ backgroundColor: bg, color: fg, fontSize: 12, fontWeight: '600', lineHeight: 19, paddingHorizontal: 8, borderRadius: 99, overflow: 'hidden' }}>{text}</Text>;
}

export type ToastMsg = { text: string; action?: { label: string; run: () => void }; id: number };
export function Toast({ msg, bottom = 24 }: { msg: ToastMsg | null; bottom?: number }) {
  const { c } = useTheme();
  if (!msg) return null;
  return (
    <Appear key={msg.id} from="fade" pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom, alignItems: 'center', zIndex: 60 }}>
      <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 14, maxWidth: 480, marginHorizontal: 16, paddingVertical: 12, paddingHorizontal: 18, borderRadius: 99, backgroundColor: c.invBg }}>
        <Text style={{ color: c.invText, fontSize: 15, flexShrink: 1 }}>{msg.text}</Text>
        {msg.action ? (
          <Pressable accessibilityRole="button" onPress={msg.action.run} hitSlop={10}>
            <Text style={{ color: c.invAccent, fontSize: 15, fontWeight: '600' }}>{msg.action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    </Appear>
  );
}

/** Boş/hata durumu: simge (yumuşak dairede; İzRota ScreenError), başlık, açıklama ve en çok bir eylem (ör. "Yeniden dene", "Aramayı temizle").
 *  warn: hata/çevrimdışı (turuncu), yoksa vurgu rengi. Simge süs değil, durumun türünü bir bakışta söyler. */
export function Empty({ title, detail, action, icon, warn }: { title: string; detail?: string; action?: { label: string; run: () => void }; icon?: string; warn?: boolean }) {
  const { c } = useTheme();
  const D = space.xxxl;
  return (
    <View style={{ alignItems: 'center', paddingVertical: space.xxxl, paddingHorizontal: space.xl, gap: space.s }}>
      {icon ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={{ width: D, height: D, borderRadius: D / 2, marginBottom: space.xs, backgroundColor: warn ? c.warnSoft : c.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={D / 2} color={warn ? c.warn : c.accent} />
        </View>
      ) : null}
      <Text style={{ fontSize: font.body, fontWeight: '700', color: c.text, textAlign: 'center' }}>{title}</Text>
      {detail ? <Text style={{ fontSize: font.sub, color: c.text3, textAlign: 'center' }}>{detail}</Text> : null}
      {action ? (
        <Pressable accessibilityRole="button" onPress={action.run} hitSlop={space.s}
          style={({ pressed }) => ({ marginTop: space.m, minHeight: 44, paddingHorizontal: space.xl, borderRadius: 99, justifyContent: 'center', backgroundColor: c.accentSoft, opacity: pressed ? 0.7 : 1 })}>
          <Text style={{ fontSize: font.body, fontWeight: '600', color: c.accent }}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
