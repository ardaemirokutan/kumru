// Gelen kutusu: 1 klasik yoğun (iOS Mail), 2 ferah tek konu satırı, 3 gönderene göre gruplu (Mesajlar gibi).
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { t } from '@kumru/ui/src/i18n';
import { useTheme, hair } from '@kumru/ui/src/theme';
import { fmtShort, people } from '@kumru/ui/src/format';
import { Avatar, Chip, Icon } from '@kumru/ui/src/ui';
import { CATS } from '@kumru/ui/src/App';
import type { Thread } from '@kumru/ui/src/api';
import type { Data } from './main';

export function Gelen({ d, v }: { d: Data; v: number }) {
  const { c } = useTheme();
  const mine = new Set(d.accounts.map((a) => a.email.toLowerCase()));
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.base }} contentContainerStyle={{ paddingBottom: 32 }}>
      <Header d={d} v={v} />
      {v === 1 ? d.threads.map((th) => <Dense key={th.id} th={th} mine={mine} />)
        : v === 2 ? d.threads.map((th) => <Airy key={th.id} th={th} mine={mine} />)
        : <Grouped threads={d.threads} mine={mine} />}
    </ScrollView>
  );
}

function Header({ d, v }: { d: Data; v: number }) {
  const { c } = useTheme();
  const unread = d.threads.filter((x) => x.unread).length;
  return (
    <View style={{ paddingTop: 44 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 16, paddingBottom: 8 }}>
        <Text accessibilityRole="header" style={{ flex: 1, fontSize: v === 1 ? 28 : 34, fontWeight: '700', letterSpacing: -0.75, color: c.text }}>
          {v === 3 ? 'Kişiler' : t('box.inbox')}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('compose')} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="compose" size={24} color={c.accent} />
        </Pressable>
      </View>
      {v === 1 ? (
        // Yoğun: arama + kategori sayıları tek satırda metin olarak; çip yok, liste hemen başlar.
        <>
          <Search />
          <Text style={{ fontSize: 13, color: c.text3, paddingHorizontal: 16, paddingBottom: 6 }}>
            {CATS.map((k) => `${t(`cat.${k}`)} ${d.counts.inbox?.[k] ?? 0}`).join('  ·  ')}
          </Text>
        </>
      ) : v === 2 ? (
        // Ferah: okunmamış sayısı başlığın altında tek cümle; sekmeler alt çizgili metin.
        <>
          <Text style={{ fontSize: 17, color: c.text3, paddingHorizontal: 16, paddingBottom: 16 }}>{unread} okunmamış konuşma</Text>
          <View style={{ flexDirection: 'row', gap: 24, paddingHorizontal: 16, borderBottomWidth: hair, borderBottomColor: c.line }}>
            {CATS.slice(0, 3).map((k, i) => (
              <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: i === 0 }}
                style={{ minHeight: 44, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: i === 0 ? c.accent : 'transparent' }}>
                <Text style={{ fontSize: 17, fontWeight: i === 0 ? '600' : '400', color: i === 0 ? c.text : c.text3 }}>{t(`cat.${k}`)}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : <Search />}
    </View>
  );
}

function Search() {
  const { c } = useTheme();
  return (
    <View style={{ marginHorizontal: 16, marginBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, minHeight: 36, borderRadius: 12, backgroundColor: c.surface2 }}>
      <Icon name="search" size={18} color={c.text3} />
      <Text style={{ fontSize: 17, color: c.text3 }}>{t('search.ph')}</Text>
    </View>
  );
}

// 1: avatar yok, nokta + gönderen + saat, konu, 2 satır önizleme; ince ayırıcı. Ekrana en çok satır sığan biçim.
function Dense({ th, mine }: { th: Thread; mine: Set<string> }) {
  const { c } = useTheme();
  const p = people(th, mine);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${p.text}. ${th.subject}`} style={{ flexDirection: 'row' }}>
      <View style={{ width: 28, alignItems: 'center', paddingTop: 16 }}>
        {th.unread ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.accentFill }} /> : null}
      </View>
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 8, paddingRight: 16, borderBottomWidth: hair, borderBottomColor: c.line }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Text numberOfLines={1} style={{ flex: 1, fontSize: 17, fontWeight: '600', color: c.text }}>{p.text}</Text>
          {th.has_attachments ? <Icon name="attach" size={14} color={c.text3} /> : null}
          <Text style={{ fontSize: 15, color: c.text3 }}>{fmtShort(th.date)}</Text>
          <Icon name="right" size={14} color={c.text3} />
        </View>
        <Text numberOfLines={1} style={{ fontSize: 15, color: c.text }}>{th.subject || t('nosubject')}</Text>
        <Text numberOfLines={2} style={{ fontSize: 15, lineHeight: 20, color: c.text3 }}>{th.snippet}</Text>
      </View>
    </Pressable>
  );
}

// 2: büyük avatar, gönderen + yalnız konu (önizleme yok), geniş dikey boşluk, ayırıcı yok; durum çipi konu altında.
function Airy({ th, mine }: { th: Thread; mine: Set<string> }) {
  const { c } = useTheme();
  const p = people(th, mine);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${p.text}. ${th.subject}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingVertical: 12 }}>
      <Avatar who={p.first} size={48} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text numberOfLines={1} style={{ flex: 1, fontSize: 17, fontWeight: th.unread ? '700' : '400', color: c.text }}>{p.text}</Text>
          <Text style={{ fontSize: 13, color: th.unread ? c.accent : c.text3 }}>{fmtShort(th.date)}</Text>
        </View>
        <Text numberOfLines={1} style={{ fontSize: 15, color: th.unread ? c.text : c.text3 }}>{th.subject || t('nosubject')}</Text>
        {th.needs_reply ? <View style={{ flexDirection: 'row' }}><Chip text={t('row.needs_reply')} tone="reply" /></View> : null}
      </View>
    </Pressable>
  );
}

// 3: konuşmalar gönderene göre birleşir; üstte okunmamışı olan kişilerin avatar şeridi, altında kişi başına bir satır.
function Grouped({ threads, mine }: { threads: Thread[]; mine: Set<string> }) {
  const { c } = useTheme();
  const groups = new Map<string, Thread[]>();
  for (const th of threads) {
    const k = people(th, mine).first?.email || '?';
    groups.set(k, [...(groups.get(k) || []), th]);
  }
  const list = [...groups.values()];
  const waiting = list.filter((g) => g.some((x) => x.unread)).slice(0, 4);
  return (
    <View>
      {waiting.length ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 8, paddingTop: 8, paddingBottom: 16 }}>
          {waiting.map((g) => { const p = people(g[0], mine); return (
            <Pressable key={g[0].id} accessibilityRole="button" accessibilityLabel={p.text} style={{ alignItems: 'center', gap: 4, width: 80 }}>
              <View>
                <Avatar who={p.first} size={64} />
                <View style={{ position: 'absolute', right: -2, top: -2, minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 4, backgroundColor: c.accentFill, borderWidth: 2, borderColor: c.base, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: c.onAccent, fontSize: 12, fontWeight: '700' }}>{g.filter((x) => x.unread).length}</Text>
                </View>
              </View>
              <Text numberOfLines={1} style={{ fontSize: 13, color: c.text }}>{p.text.split(' ')[0]}</Text>
            </Pressable>); })}
        </View>
      ) : null}
      {list.map((g) => {
        const p = people(g[0], mine), unread = g.filter((x) => x.unread).length;
        return (
          <Pressable key={g[0].id} accessibilityRole="button" accessibilityLabel={`${p.text}, ${g.length} konuşma`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 20 }}>
            <Avatar who={p.first} size={52} />
            <View style={{ flex: 1, minWidth: 0, paddingVertical: 12, paddingRight: 16, borderBottomWidth: hair, borderBottomColor: c.line, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 17, fontWeight: '600', color: c.text }}>{p.text}</Text>
                <Text style={{ fontSize: 15, color: c.text3 }}>{fmtShort(g[0].date)}</Text>
              </View>
              <Text numberOfLines={2} style={{ fontSize: 15, lineHeight: 20, color: c.text3 }}>
                <Text style={{ color: c.text }}>{g[0].subject || t('nosubject')}</Text>{g.length > 1 ? `  +${g.length - 1} konuşma daha` : `  ${g[0].snippet}`}
              </Text>
            </View>
            {unread ? <View style={{ position: 'absolute', left: 6, top: 34, width: 8, height: 8, borderRadius: 4, backgroundColor: c.accentFill }} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}
