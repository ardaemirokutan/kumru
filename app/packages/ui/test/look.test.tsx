// Görünüm seçimleri: vurgu kontrastı, kayıt ayıklama, satır şekli ve listeye etkisi.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { makeTheme } from '@kumru/ui-ayarlar';
import { ACCENTS, ThemeContext, accentColors, colors, parseLook, rowShape, defaultLook } from '../src/theme';
import { Row } from '../src/screens/MailList';
import { setLang } from '../src/i18n';
import type { Thread } from '../src/api';

const lum = (h: string) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0); };
const ratio = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

test('her vurgu rengi açık ve koyu modda 4.5:1 kontrastı geçer', () => {
  for (const [name, [l, d, f]] of Object.entries(ACCENTS)) {
    for (const bg of ['#ffffff', '#f2f2f7']) expect([name, ratio(l, bg) >= 4.5]).toEqual([name, true]);
    for (const bg of ['#000000', '#1c1c1e', '#2c2c2e']) expect([name, ratio(d, bg) >= 4.5]).toEqual([name, true]);
    expect([name, ratio('#ffffff', f) >= 4.5, ratio('#ffffff', l) >= 4.5]).toEqual([name, true, true]);
  }
  expect(accentColors('auto', false)).toEqual({});
  expect(accentColors('yesil', true)).toMatchObject({ accent: '#5bd88a', accentFill: '#1d7a3e', onAccent: '#ffffff' });
});

test('üç stilde, açık ve koyu modda metin ve vurgu her zeminde 4.5:1; koyu zemin saf siyah değil', () => {
  for (const st of ['sade', 'canli', 'keskin'] as const) for (const m of ['light', 'dark'] as const) {
    const c = makeTheme(m, st).colors as unknown as Record<string, string>;
    for (const fg of ['text', 'text2', 'text3', 'accent', 'danger', 'warn', 'ok']) for (const bg of ['base', 'bg', 'surface', 'raised', 'side'])
      expect([st, m, fg, bg, ratio(c[fg], c[bg]) >= 4.5]).toEqual([st, m, fg, bg, true]);
    expect([st, m, ratio(c.onAccent, c.accentFill) >= 4.5]).toEqual([st, m, true]);
    if (m === 'dark') for (const bg of ['base', 'bg', 'surface', 'raised']) expect([st, bg, c[bg]]).not.toEqual([st, bg, '#000000']);
  }
  // Yükseltilmiş yüzey zeminden bir kademe açık.
  expect(lum(colors.dark.surface)).toBeGreaterThan(lum(colors.dark.base));
});

test('kayıtlı görünüm: bozuk ya da bilinmeyen değer varsayılana düşer', () => {
  expect(parseLook(null)).toEqual(defaultLook);
  expect(parseLook('{bozuk')).toEqual(defaultLook);
  expect(parseLook('{"style":"keskin","accent":"mor","density":"siki"}')).toEqual({ style: 'keskin', accent: 'mor', density: 'siki' });
  expect(parseLook('{"style":"x","accent":"kirmizi","density":1}')).toEqual(defaultLook);
});

test('yoğunluk önizleme satırını, Keskin satır şeklini değiştirir', () => {
  expect(rowShape({ ...defaultLook }).lines).toBe(2);
  expect(rowShape({ ...defaultLook, density: 'siki' }).lines).toBe(1);
  const k = rowShape({ ...defaultLook, style: 'keskin' }), s = rowShape(defaultLook);
  expect(k.padV).toBeLessThan(s.padV);
  expect(k.avatar).toBeLessThan(s.avatar);
  expect(rowShape({ ...defaultLook, style: 'canli' }).avatarRadius(40)).toBe(12);
});

test('satır: Sıkı yoğunlukta önizleme tek satır', () => {
  setLang('tr');
  const th = { id: 7, account_id: 1, subject: 'Konu', snippet: 'Önizleme metni', participants: [{ name: 'Elif', email: 'e@example.com' }], count: 1, unread: false, flagged: false,
    has_attachments: false, date: Date.now(), sort_date: Date.now(), category: 'other', needs_reply: false, snoozed_until: null, woke: false, folder_roles: ['inbox'], muted: false, reminded: false, otp: null } as unknown as Thread;
  const props = { th, route: { box: 'inbox', tab: 'important' as const, q: '' }, mine: new Set<string>(), accounts: [], phone: true, open: false, picked: false, selMode: false, swipe: false,
    onPress: () => {}, onLongPress: () => {}, onSwipe: () => {}, notify: () => {} };
  const lines = (density: 'rahat' | 'siki') => {
    const { unmount } = render(<ThemeContext.Provider value={{ c: colors.light, dark: false, look: { ...defaultLook, density } }}><Row {...props} /></ThemeContext.Provider>);
    const el = screen.getByText('Önizleme metni');
    // react-native-web: 2+ satır -webkit-line-clamp, tek satır nowrap + üç nokta.
    const st = getComputedStyle(el), n = st.webkitLineClamp || el.style.webkitLineClamp ? '2' : st.whiteSpace === 'nowrap' ? '1' : '?';
    unmount();
    return n;
  };
  expect(lines('rahat')).toBe('2');
  expect(lines('siki')).toBe('1');
});
