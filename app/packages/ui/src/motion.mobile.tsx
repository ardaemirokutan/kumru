// Hareket katmanı, TELEFON sürümü (iOS + Android; motion.ios.tsx / motion.android.tsx buraya yönlenir).
// Reanimated (hareket UI iş parçacığında, JS meşgulken de akar) + Gesture Handler (parmakla sürüklenen her şey).
// Ekran geçişi, sayfa ve sekme burada YOK: sistemin (nav.ios.tsx). Burada yalnız parmağın sürdüğü kaydırma eylemleri, basma
// geri bildirimi (0.97, yaylı; Pano useBasma), okunmadı noktası ve satır kapanması kalır. Azaltılmış hareket: ölçek düşer, solma kalır.
// useAnimatedStyle bağımlılık dizileri yalnız Babel eklentisiz web önizlemesi için (telefonda eklenti var, zararsız).
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useState } from 'react';
import { AccessibilityInfo, FlatList, Modal, Pressable, View, useWindowDimensions, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, {
  Easing, FadeIn, FadeInDown, FadeOut, LinearTransition, ReduceMotion, cancelAnimation,
  useAnimatedReaction, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming, type SharedValue,
} from 'react-native-reanimated';
import { requireOptionalNativeModule } from 'expo';
import { scheduleOnRN } from 'react-native-worklets';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import type * as Flat from './motion';
// Değerler './swipe'tan: telefonda './motion' bu dosyanın kendisine döner (motion.ios → motion.mobile), oradan yalnız tür alınır.
import type { AppearFrom } from './motion';
import { SWIPE, swipePick, type SwipeAct, type SwipeProps } from './swipe';
import { actHaptic, digitSlots, tweenMs } from './motion-logic';
import { Text } from './text';
import { motion, press } from './theme';
export { SWIPE, swipePick, type AppearFrom, type SwipeAct, type SwipeProps };

type Kids = { children?: React.ReactNode };
const SYS = ReduceMotion.System;
const EASE_OUT = Easing.bezier(...motion.ease);

export function MotionRoot({ children }: Kids) {
  return <GestureHandlerRootView style={{ flex: 1 }}>{children}</GestureHandlerRootView>;
}

export const useReduced = useReducedMotion;

// Takılıp çıkan katman (yatay ekranda çekmece/perde, geniş düzende yazma): seyrek, yalnız kısa solma; yönlü kayma yok.
// toast: alttan 24 pt yükselip ödül yayıyla (hafif zıplama) oturur. Azaltılmış harekette anlık.
const TOAST_IN = FadeInDown.springify().stiffness(motion.rewardSpring.stiffness).damping(motion.rewardSpring.damping).mass(motion.rewardSpring.mass)
  .withInitialValues({ opacity: 0, transform: [{ translateY: motion.toastRise }] }).reduceMotion(SYS);
export function Appear({ children, style, pointerEvents, from }: Kids & { from: AppearFrom; style?: StyleProp<ViewStyle>; pointerEvents?: 'box-none' | 'auto' }) {
  return <Animated.View pointerEvents={pointerEvents} entering={from === 'toast' ? TOAST_IN : FadeIn.duration(motion.enter).reduceMotion(SYS)} exiting={FadeOut.duration(motion.exit).reduceMotion(SYS)} style={style}>{children}</Animated.View>;
}

// Liste öğesi girişi (Pano giris): 250 ms, 40 ms kademe, ilk 8 öğe, 10 pt aşağıdan. top: liste açıkken gelen yeni öğe üstten iner.
// Çıkarken kısa solar (kalanlar List'in yerleşim animasyonuyla kayar). Azaltılmış harekette giriş/çıkış yok (anlık son hâl).
const RISE_OUT = FadeOut.duration(motion.exit).easing(EASE_OUT).reduceMotion(SYS);
export function Rise({ children, style, i, top }: Kids & { i: number; top?: boolean; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const enter = reduced ? undefined
    : FadeInDown.duration(motion.enter).delay(top ? 0 : Math.min(i, motion.staggerMax) * motion.stagger).easing(EASE_OUT)
      .withInitialValues({ opacity: 0, transform: [{ translateY: top ? -motion.rise * 2 : motion.rise }] });
  return <Animated.View entering={enter} exiting={RISE_OUT} style={style}>{children}</Animated.View>;
}

// Sayı kayması (Pano KayanSayi): her basamak 0-9 sütununda yeni rakamına kayar, ilk çizimde değil. Satır yüksekliği ölçülür
// (Dynamic Type). Azaltılmış harekette ve ölçüm öncesinde düz metin.
export function Roll({ value, style }: { value: string | number; style?: StyleProp<TextStyle> }) {
  const reduced = useReducedMotion();
  const [h, setH] = useState(0);
  const text = String(value);
  if (!h || reduced) return <Text onLayout={(e) => setH(e.nativeEvent.layout.height)} style={style}>{text}</Text>;
  return (
    <View style={{ flexDirection: 'row' }} accessible accessibilityRole="text" accessibilityLabel={text}>
      {digitSlots(text).map((s) => (s.d === null ? <Text key={s.key} style={style}>{s.ch}</Text> : <Digit key={s.key} d={s.d} h={h} style={style} />))}
    </View>
  );
}
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
function Digit({ d, h, style }: { d: number; h: number; style?: StyleProp<TextStyle> }) {
  const y = useSharedValue(-d * h);
  useEffect(() => { y.set(withTiming(-d * h, { duration: motion.digit, easing: EASE_OUT })); }, [d, h, y]);
  const a = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }), [y]);
  return (
    <View style={{ height: h, overflow: 'hidden' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={a}>{DIGITS.map((n) => <Text key={n} style={[style, { height: h }]}>{n}</Text>)}</Animated.View>
    </View>
  );
}

// Doluluk çubuğu ve opaklık: değer değişince yerleşim süresiyle ease-out (ilk çizimde değil); azaltılmış harekette anlık.
export function Bar({ p, style }: { p: number; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const v = useSharedValue(p);
  useEffect(() => { v.set(withTiming(p, { duration: tweenMs(motion.layout, reduced), easing: EASE_OUT })); }, [p, reduced, v]);
  const a = useAnimatedStyle(() => ({ width: `${Math.round(v.get() * 1000) / 10}%` as `${number}%` }), [v]);
  return <Animated.View style={[style, a]} />;
}
export function Fade({ to, style, children }: Kids & { to: number; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const v = useSharedValue(to);
  useEffect(() => { v.set(withTiming(to, { duration: tweenMs(motion.layout, reduced), easing: EASE_OUT })); }, [to, reduced, v]);
  const a = useAnimatedStyle(() => ({ opacity: v.get() }), [v]);
  return <Animated.View style={[style, a]}>{children}</Animated.View>;
}

export type PushHandle = { close: () => void };
// Alt sayfa = sistemin sayfası (iOS pageSheet: aşağı çekip kapanır, hareketi sistemin). close() kapatır, sonra onClosed.
export const Sheet = forwardRef<PushHandle, Kids & { onClosed: () => void; scrim: string; style?: StyleProp<ViewStyle> }>(
  function Sheet({ children, onClosed, style }, ref) {
    useImperativeHandle(ref, () => ({ close: onClosed }), [onClosed]);
    return (
      <Modal visible presentationStyle="pageSheet" animationType="slide" onRequestClose={onClosed}>
        <View style={[style, { flex: 1, maxHeight: '100%', borderTopLeftRadius: 0, borderTopRightRadius: 0 }]}>{children}</View>
      </Modal>
    );
  });

// expo-blur yerel parçası yalnız yeni derlemede var: eski kurulu sürüme OTA ile gelen JS onu bulamazsa düz renge düşer.
const BlurView: typeof import('expo-blur').BlurView | null = requireOptionalNativeModule('ExpoBlur') ? require('expo-blur').BlurView : null;
// "Şeffaflığı azalt" açıksa buzlu cam yerine opak zemin (HIG Materials); ayar uygulama açıkken değişirse de izlenir.
function useReduceTransparency() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceTransparencyEnabled?.().then((v) => { if (live) setOn(v); }, () => {});
    const sub = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setOn);
    return () => { live = false; sub?.remove(); };
  }, []);
  return on;
}
export function Blur({ children, style, dark, fallback }: Kids & { style?: StyleProp<ViewStyle>; dark: boolean; fallback: string }) {
  const opaque = useReduceTransparency();
  if (!BlurView || opaque) return <View style={[style, { backgroundColor: fallback }]}>{children}</View>;
  return <BlurView intensity={80} tint={dark ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'} style={style}>{children}</BlurView>;
}

// Kaydırarak arşivlenen/silinen satırın boşluğu kapanır (kaydırma eyleminin sonu; UITableView silmesindeki gibi).
const LIST_MOVE = LinearTransition.duration(motion.layout).easing(EASE_OUT).reduceMotion(SYS);
export const List = ((props: React.ComponentProps<typeof FlatList>) => <Animated.FlatList {...(props as React.ComponentProps<typeof Animated.FlatList>)} itemLayoutAnimation={LIST_MOVE} />) as unknown as typeof FlatList;

export function Dot({ style }: { style: StyleProp<ViewStyle> }) {
  return <Animated.View exiting={FadeOut.duration(220).reduceMotion(SYS)} style={style} />;
}

const APress = Animated.createAnimatedComponent(Pressable);
export function Press({ style, onPressIn, onPressOut, ...p }: Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle> }) {
  const s = useSharedValue(1);
  const reduced = useReducedMotion();
  const anim = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }), [s]);
  return (
    <APress {...p} style={[style, anim]}
      onPressIn={(e) => { if (!reduced) s.set(withSpring(press.scale, motion.pressSpring)); onPressIn?.(e); }}
      onPressOut={(e) => { s.set(withSpring(1, motion.pressSpring)); onPressOut?.(e); }} />
  );
}

// Yalnız anlamlı olay (tasarim.md §4): seçim/eşik geçişi = selection, başarılı iş = success, silme/engelle = warning, hata = error.
// Eylem adından seçim tek yerde: haptic.act (motion-logic actHaptic). Sekme/sistem kontrolü/dokunuş: yok.
export const haptic = {
  tick: () => { Haptics.selectionAsync().catch(() => {}); },
  success: () => { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}); },
  warn: () => { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {}); },
  error: () => { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {}); },
  act: (action: string) => { haptic[actHaptic(action)](); },
};

// Renkli kaydırma eylemleri: kısa/uzun çekiş farklı eylem; eşik geçilince seçim tıkı (dokunsal). Zemin rengi eylemin rengi,
// simge zeminle birlikte büyüyerek açılır. remove: satır kayıp gider (liste iyimser düşürür); değilse yerine yaylanır.
export function SwipeRow({ enabled, right, left, children }: SwipeProps) {
  const { width } = useWindowDimensions();
  const x = useSharedValue(0);
  const x0 = useSharedValue(0);
  const nR = right?.length ?? 0, nL = left?.length ?? 0;
  const long = width * SWIPE.long;
  // Aşama: -2 uzun sol, -1 kısa sol, 0 yok, 1 kısa sağ, 2 uzun sağ. Değişince tek tık (karede bir değil).
  useAnimatedReaction(() => {
    const v = x.get(), d = Math.abs(v), n = v > 0 ? nR : nL;
    const st = !n || d < SWIPE.short ? 0 : d >= long && n > 1 ? 2 : 1;
    return v < 0 ? -st : st;
  }, (cur, prev) => { if (prev !== null && cur !== prev && cur !== 0) scheduleOnRN(haptic.tick); }, [nR, nL, long]);
  const commit = useCallback((dx: number) => {
    const act = swipePick(dx, width, right, left);
    act?.run();
    // remove'da satır listeden düşer; işlem düşerse liste yeniden yüklenir, satır kısa süre sonra yerine döner.
    if (act?.remove) setTimeout(() => x.set(0), 1500);
  }, [width, right, left]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Eylem JS tarafında seçilir (run fonksiyonları JS'te): ardından çıkış ya da yaylanma.
  const go = useCallback((dx: number) => {
    if (swipePick(dx, width, right, left)?.remove) {
      x.set(withTiming(dx < 0 ? -width : width, { duration: 200, easing: EASE_OUT, reduceMotion: SYS }, (ok) => { 'worklet'; if (ok) scheduleOnRN(commit, dx); }));
    } else { x.set(withSpring(0, { duration: 400, dampingRatio: 0.8 })); commit(dx); }
  }, [commit, width, right, left]);   // eslint-disable-line react-hooks/exhaustive-deps
  const pan = usePanGesture({
    enabled,
    activeOffsetX: [-12, 12],
    failOffsetY: [-10, 10],
    // Yaylanma sürerken yakalanırsa durur ve parmak bulunduğu yerden devam eder (sıçramaz).
    onActivate: () => { 'worklet'; cancelAnimation(x); x0.set(x.get()); },
    onUpdate: (e) => {
      'worklet';
      const dx = x0.get() + e.translationX;
      x.set((dx > 0 && !nR) || (dx < 0 && !nL) ? dx * 0.15 : dx);   // eylem yoksa lastik direnci
    },
    onDeactivate: (e) => {
      'worklet';
      const dx = x.get(), n = dx > 0 ? nR : nL;
      if (!n || Math.abs(dx) < SWIPE.short) x.set(withSpring(0, { duration: 400, dampingRatio: 0.8, velocity: e.velocityX }));
      else scheduleOnRN(go, dx);
    },
  });
  const row = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }), [x]);
  return (
    <View style={{ overflow: 'hidden' }}>
      {right?.map((a, i) => <SwipeLayer key={`r${i}`} x={x} side={1} idx={i} n={nR} long={long} a={a} />)}
      {left?.map((a, i) => <SwipeLayer key={`l${i}`} x={x} side={-1} idx={i} n={nL} long={long} a={a} />)}
      <GestureDetector gesture={pan}><Animated.View style={row}>{children}</Animated.View></GestureDetector>
    </View>
  );
}
function SwipeLayer({ x, side, idx, n, long, a }: { x: SharedValue<number>; side: 1 | -1; idx: number; n: number; long: number; a: SwipeAct }) {
  const bg = useAnimatedStyle(() => {
    const d = x.get() * side, isLong = n > 1 && d >= long;
    return { opacity: d > 0 && (idx === 1 ? isLong : !isLong) ? 1 : 0 };
  }, [x, n, long]);
  const icon = useAnimatedStyle(() => {
    const p = Math.min(1, Math.max(0, (x.get() * side) / SWIPE.short));
    return { opacity: p, transform: [{ scale: 0.6 + 0.4 * p }] };
  }, [x]);
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: a.color, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 22, justifyContent: side > 0 ? 'flex-start' : 'flex-end' }, bg]}>
      <Animated.View style={icon}>{a.icon}</Animated.View>
    </Animated.View>
  );
}

// Konuşmada yatay kaydırarak önceki/sonraki: içerik parmağı izler; eşik ya da hızla geçer, yoksa yerine döner.
// Sol kenar (28 px) yığından geri dönmeye ayrılmış: orada başlamaz.
export function Pager({ children, onPrev, onNext }: Kids & { onPrev?: () => void; onNext?: () => void }) {
  const x = useSharedValue(0);
  const { width } = useWindowDimensions();
  const go = useCallback((dir: number) => { if (dir > 0) onPrev?.(); else onNext?.(); }, [onPrev, onNext]);
  const hasPrev = !!onPrev, hasNext = !!onNext;
  const pan = usePanGesture({
    activeOffsetX: [-24, 24],
    failOffsetY: [-12, 12],
    hitSlop: { left: -28 },
    onUpdate: (e) => { 'worklet'; const dx = e.translationX; x.set((dx > 0 && !hasPrev) || (dx < 0 && !hasNext) ? dx * 0.15 : dx * 0.6); },
    onDeactivate: (e) => {
      'worklet';
      const dx = e.translationX, v = e.velocityX;
      const ok = (dx > 0 ? hasPrev : hasNext) && (Math.abs(dx) > width * 0.3 || Math.abs(v) > 900);
      if (ok) { x.set(0); scheduleOnRN(go, dx > 0 ? 1 : -1); } else x.set(withSpring(0, { duration: 400, dampingRatio: 0.8, velocity: v }));
    },
  });
  const st = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }), [x]);
  return <GestureDetector gesture={pan}><Animated.View style={[{ flex: 1 }, st]}>{children}</Animated.View></GestureDetector>;
}

// İki sürüm aynı arayüzü vermeli (motion.tsx).
const _ayni: typeof Flat = { MotionRoot, Appear, Rise, Roll, Bar, Fade, useReduced, Sheet, Blur, List, Dot, Press, haptic, SWIPE, swipePick, SwipeRow, Pager };
void _ayni;
