// Hareket katmanı, TELEFON sürümü (iOS + Android; motion.ios.tsx / motion.android.tsx buraya yönlenir).
// Reanimated (hareket UI iş parçacığında, JS meşgulken de akar) + Gesture Handler (parmakla sürüklenen her şey).
// Eğriler/süreler: iOS yığın itme ~350 ms, perde/çekmece eğrisi (0.32,0.72,0,1), basma 120 ms. Azaltılmış hareket: kayma
// ve ölçek düşer, yalnız solma kalır (ReduceMotion.System + useReducedMotion).
// useAnimatedStyle bağımlılık dizileri yalnız Babel eklentisiz web önizlemesi için (telefonda eklenti var, zararsız).
import React, { forwardRef, useCallback, useImperativeHandle } from 'react';
import { FlatList, Pressable, View, useWindowDimensions, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing, FadeIn, FadeOut, Keyframe, LinearTransition, ReduceMotion, SlideInDown, SlideInLeft, SlideInRight, SlideOutDown, SlideOutLeft,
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
export { SWIPE, swipePick, type AppearFrom, type SwipeAct, type SwipeProps };

type Kids = { children?: React.ReactNode };
const SYS = ReduceMotion.System;
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const EASE_SHEET = Easing.bezier(0.32, 0.72, 0, 1);
const PUSH_MS = 350;   // iOS gezinme yığını

export function MotionRoot({ children }: Kids) {
  return <GestureHandlerRootView style={{ flex: 1 }}>{children}</GestureHandlerRootView>;
}

export type PushHandle = { close: () => void };
export const Push = forwardRef<PushHandle, Kids & { onClosed: () => void; edgeBack?: boolean; style?: StyleProp<ViewStyle> }>(
  function Push({ children, onClosed, edgeBack, style }, ref) {
    const { width } = useWindowDimensions();
    const reduced = useReducedMotion();
    // Girişte sağdan; azaltılmış harekette yerinde solarak.
    const x = useSharedValue(reduced ? 0 : width);
    const o = useSharedValue(reduced ? 0 : 1);
    React.useEffect(() => {
      if (reduced) o.set(withTiming(1, { duration: 200 }));
      else x.set(withTiming(0, { duration: PUSH_MS, easing: EASE_SHEET, reduceMotion: SYS }));
    }, []);   // eslint-disable-line react-hooks/exhaustive-deps
    const done = useCallback(() => onClosed(), [onClosed]);
    const close = useCallback(() => {
      const fin = (ok?: boolean) => { 'worklet'; if (ok) scheduleOnRN(done); };
      if (reduced) o.set(withTiming(0, { duration: 160 }, fin));
      else x.set(withTiming(width, { duration: 280, easing: EASE_OUT, reduceMotion: SYS }, fin));
    }, [reduced, width, done]);   // eslint-disable-line react-hooks/exhaustive-deps
    useImperativeHandle(ref, () => ({ close }), [close]);

    // Soldan kaydırarak geri (yalnız ekranın sol kenarından başlarsa): parmağı izler, bırakınca hız ya da mesafeyle karar.
    const pan = usePanGesture({
      enabled: !!edgeBack && !reduced,
      hitSlop: { left: 0, width: 28 },
      activeOffsetX: 10,
      failOffsetY: [-20, 20],
      onUpdate: (e) => { 'worklet'; x.set(Math.max(0, e.translationX)); },
      onDeactivate: (e) => {
        'worklet';
        if (e.translationX > width * 0.35 || e.velocityX > 700) x.set(withSpring(width, { duration: 300, dampingRatio: 1, velocity: e.velocityX, overshootClamping: true }, (ok) => { if (ok) scheduleOnRN(done); }));
        else x.set(withSpring(0, { duration: 400, dampingRatio: 0.8, velocity: e.velocityX }));
      },
    });
    const anim = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }], opacity: o.get() }), [x, o]);
    const shade = useAnimatedStyle(() => ({ opacity: 0.18 * (1 - x.get() / width) }), [x, width]);
    return (
      <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000' }, shade]} />
        <GestureDetector gesture={pan}>
          <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 12, shadowOffset: { width: -4, height: 0 } }, style, anim]}>
            {children}
          </Animated.View>
        </GestureDetector>
      </View>
    );
  });

// Önizleme: hafif büyüyerek belirir (asla ölçek 0'dan değil).
const POP_IN = new Keyframe({ 0: { opacity: 0, transform: [{ scale: 0.94 }] }, 100: { opacity: 1, transform: [{ scale: 1 }], easing: EASE_OUT } }).duration(220);
const POP_OUT = new Keyframe({ 0: { opacity: 1, transform: [{ scale: 1 }] }, 100: { opacity: 0, transform: [{ scale: 0.97 }], easing: EASE_OUT } }).duration(150);
function inOut(from: AppearFrom) {
  if (from === 'pop') return [POP_IN, POP_OUT] as const;
  if (from === 'bottom') return [SlideInDown.duration(380).easing(EASE_SHEET), SlideOutDown.duration(260).easing(EASE_OUT)] as const;
  if (from === 'left') return [SlideInLeft.duration(300).easing(EASE_SHEET), SlideOutLeft.duration(240).easing(EASE_OUT)] as const;
  if (from === 'right') return [SlideInRight.duration(280).easing(EASE_OUT), FadeOut.duration(120)] as const;
  return [FadeIn.duration(220), FadeOut.duration(200)] as const;
}
export function Appear({ children, style, from, pointerEvents }: Kids & { from: AppearFrom; style?: StyleProp<ViewStyle>; pointerEvents?: 'box-none' | 'auto' }) {
  const reduced = useReducedMotion();
  const [enter, exit] = reduced ? inOut('fade') : inOut(from);
  // Keyframe'de reduceMotion yok; azaltılmış harekette yukarıda zaten solma seçildi.
  const sys = (a: unknown) => ((a as { reduceMotion?: (r: ReduceMotion) => unknown }).reduceMotion?.(SYS) ?? a) as never;
  return <Animated.View pointerEvents={pointerEvents} entering={sys(enter)} exiting={sys(exit)} style={style}>{children}</Animated.View>;
}

// Alt sayfa: perde + alttan panel. Aşağı çekince (mesafe ya da hız) kapanır; close() aynı çıkışı oynatır.
export const Sheet = forwardRef<PushHandle, Kids & { onClosed: () => void; scrim: string; style?: StyleProp<ViewStyle> }>(
  function Sheet({ children, onClosed, scrim, style }, ref) {
    const { height } = useWindowDimensions();
    const reduced = useReducedMotion();
    const y = useSharedValue(reduced ? 0 : height);
    const o = useSharedValue(0);
    React.useEffect(() => {
      o.set(withTiming(1, { duration: 220 }));
      if (!reduced) y.set(withSpring(0, { duration: 300, dampingRatio: 0.9, reduceMotion: SYS }));
    }, []);   // eslint-disable-line react-hooks/exhaustive-deps
    const done = useCallback(() => onClosed(), [onClosed]);
    const close = useCallback((v = 0) => {
      o.set(withTiming(0, { duration: 200 }));
      y.set(withSpring(height, { duration: 300, dampingRatio: 1, velocity: v, overshootClamping: true, reduceMotion: SYS }, (ok) => { 'worklet'; if (ok) scheduleOnRN(done); }));
    }, [height, done]);   // eslint-disable-line react-hooks/exhaustive-deps
    useImperativeHandle(ref, () => ({ close: () => close() }), [close]);
    const pan = usePanGesture({
      activeOffsetY: 8,
      failOffsetX: [-20, 20],
      onUpdate: (e) => { 'worklet'; y.set(e.translationY > 0 ? e.translationY : e.translationY * 0.2); },   // yukarı lastik direnci
      onDeactivate: (e) => {
        'worklet';
        if (e.translationY > 110 || e.velocityY > 900) scheduleOnRN(close, e.velocityY);
        else y.set(withSpring(0, { duration: 300, dampingRatio: 0.8, velocity: e.velocityY }));
      },
    });
    const panel = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }), [y]);
    const back = useAnimatedStyle(() => ({ opacity: o.get() }), [o]);
    const fill = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;
    return (
      <View style={[fill, { zIndex: 70, justifyContent: 'flex-end' }]}>
        <Animated.View style={[fill, { backgroundColor: scrim }, back]}>
          <Pressable accessibilityRole="button" onPress={() => close()} style={{ flex: 1 }} />
        </Animated.View>
        <GestureDetector gesture={pan}><Animated.View style={[style, panel]}>{children}</Animated.View></GestureDetector>
      </View>
    );
  });

// expo-blur yerel parçası yalnız yeni derlemede var: eski kurulu sürüme OTA ile gelen JS onu bulamazsa düz renge düşer.
const BlurView: typeof import('expo-blur').BlurView | null = requireOptionalNativeModule('ExpoBlur') ? require('expo-blur').BlurView : null;
export function Blur({ children, style, dark, fallback }: Kids & { style?: StyleProp<ViewStyle>; dark: boolean; fallback: string }) {
  if (!BlurView) return <View style={[style, { backgroundColor: fallback }]}>{children}</View>;
  return <BlurView intensity={80} tint={dark ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'} style={style}>{children}</BlurView>;
}

// Satır çıkınca (arşiv/sil) kalan satırlar yerlerine kayar.
const LIST_MOVE = LinearTransition.duration(240).easing(EASE_OUT).reduceMotion(SYS);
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
      onPressIn={(e) => { if (!reduced) s.set(withTiming(0.96, { duration: 100, easing: EASE_OUT })); onPressIn?.(e); }}
      onPressOut={(e) => { s.set(withTiming(1, { duration: 140, easing: EASE_OUT })); onPressOut?.(e); }} />
  );
}

export const haptic = {
  tick: () => { Haptics.selectionAsync().catch(() => {}); },
  light: () => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); },
  medium: () => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}); },
  success: () => { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}); },
};

// Renkli kaydırma eylemleri: kısa/uzun çekiş farklı eylem; eşik geçilince seçim tıkı (dokunsal). Zemin rengi eylemin rengi,
// simge zeminle birlikte büyüyerek açılır. remove: satır kayıp gider (liste iyimser düşürür); değilse yerine yaylanır.
export function SwipeRow({ enabled, right, left, children }: SwipeProps) {
  const { width } = useWindowDimensions();
  const x = useSharedValue(0);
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
    onUpdate: (e) => {
      'worklet';
      const dx = e.translationX;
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
  const go = useCallback((dir: number) => { haptic.light(); if (dir > 0) onPrev?.(); else onNext?.(); }, [onPrev, onNext]);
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
const _ayni: typeof Flat = { MotionRoot, Push, Appear, Sheet, Blur, List, Dot, Press, haptic, SWIPE, swipePick, SwipeRow, Pager };
void _ayni;
