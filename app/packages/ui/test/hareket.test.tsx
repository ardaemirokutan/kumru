// Hareket dilinin saf mantığı (motion-logic) ve düz sürümün davranışı. Reanimated yolu Jest'te çalışmaz; kararları buradan alır.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { AccessibilityInfo } from 'react-native';
import { actHaptic, digitSlots, freshHead, tweenMs } from '../src/motion-logic';
import { Bar, Roll, haptic, useReduced } from '../src/motion';
import { motion } from '../src/theme';

describe('sayı kayması basamak ayrıştırma', () => {
  it('basamaklar sağdan anahtarlanır: 99 -> 100 birler birlerle eşlenir', () => {
    const a = digitSlots('99'), b = digitSlots('100');
    expect(a.map((s) => s.key)).toEqual([2, 1]);
    expect(b.map((s) => s.key)).toEqual([3, 2, 1]);
    expect(b.at(-1)).toEqual({ key: 1, ch: '0', d: 0 });
  });
  it('rakam olmayan karakter düz kalır (99+, 0 / 5)', () => {
    expect(digitSlots('99+').map((s) => s.d)).toEqual([9, 9, null]);
    expect(digitSlots('0 / 5').filter((s) => s.d !== null).map((s) => s.d)).toEqual([0, 5]);
    expect(digitSlots('')).toEqual([]);
  });
  it('düz sürümde Roll değeri metin olarak basar', () => {
    render(<Roll value={7} />);
    expect(screen.getByText('7')).toBeTruthy();
  });
});

describe('dokunsal eşleme', () => {
  it('silme/istenmeyen/engelle warning, arşiv/ertele success, okundu seçim', () => {
    for (const a of ['trash', 'spam', 'block', 'delete']) expect(actHaptic(a)).toBe('warn');
    for (const a of ['archive', 'snooze', 'move', 'mute']) expect(actHaptic(a)).toBe('success');
    for (const a of ['read', 'unread']) expect(actHaptic(a)).toBe('tick');
  });
  it('haptic.act eşlemedeki yardımcıyı çağırır', () => {
    const w = jest.spyOn(haptic, 'warn'), s = jest.spyOn(haptic, 'success');
    haptic.act('trash'); haptic.act('archive');
    expect(w).toHaveBeenCalledTimes(1);
    expect(s).toHaveBeenCalledTimes(1);
  });
});

describe('hareketi azalt', () => {
  it('azaltılmışta süre 0 (anlık son hâl), değilse token süresi', () => {
    expect(tweenMs(motion.layout, true)).toBe(0);
    expect(tweenMs(motion.layout, false)).toBe(400);
  });
  it('useReduced sistem ayarını okur', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    const seen: boolean[] = [];
    function Probe() { seen.push(useReduced()); return null; }
    render(<Probe />);
    expect(seen[0]).toBe(false);
    await waitFor(() => expect(seen.at(-1)).toBe(true));
  });
});

describe('liste: yeni posta üstten', () => {
  it('ilk yükleme ve sekme değişiminde 0, başa gelen yeniler sayılır', () => {
    expect(freshHead([1, 2, 3], new Set())).toBe(0);
    expect(freshHead([1, 2, 3], new Set([9]))).toBe(0);
    expect(freshHead([5, 4, 1, 2], new Set([1, 2]))).toBe(2);
    expect(freshHead([1, 2], new Set([1, 2]))).toBe(0);
  });
});

describe('Bugün çubuğu', () => {
  it('düz sürümde oran yüzde genişlik olur', () => {
    const { container } = render(<Bar p={0.4} />);
    expect((container.firstChild as HTMLElement).style.width).toBe('40%');
  });
});
