// Posta okuma: 1 belge gibi tam genişlik, 2 sohbet balonları, 3 AI özeti önde + yalnız son posta.
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { t } from '@kumru/ui/src/i18n';
import { useTheme, hair } from '@kumru/ui/src/theme';
import { fmtFull, fmtShort, nameOf } from '@kumru/ui/src/format';
import { Avatar, Chip, Icon, IconButton } from '@kumru/ui/src/ui';
import type { Message } from '@kumru/ui/src/api';
import type { Data } from './main';

// Alıntıyı (">" satırları ve "... yazdı:" başlığı) keser: balon ve belge görünümünde yalnız yeni metin kalır.
const fresh = (s: string) => s.split(/\n(?=>|.*(yazdı|wrote):\s*$)/m)[0].trim();
// Balonda tek kelimelik imza ("Can", "Deniz") tekrar eder: ad zaten balonun üstünde.
const noSig = (s: string) => s.replace(/\n\s*\n\s*\S+\s*$/, '');

export function Okuma({ d, v }: { d: Data; v: number }) {
  const { c } = useTheme();
  const th = d.thread.thread;
  const mine = new Set(d.accounts.map((a) => a.email.toLowerCase()));
  const me = (m: Message) => mine.has(m.from.email.toLowerCase());
  const bar = (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingTop: 44, paddingHorizontal: 4, backgroundColor: v === 2 ? c.bg : c.base }}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('back')} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44 }}>
        <Icon name="back" size={24} color={c.accent} />{v === 2 ? null : <Text style={{ fontSize: 17, color: c.accent }}>{t('box.inbox')}</Text>}
      </Pressable>
      <View style={{ flex: 1 }} />
      {v === 2 ? <Text numberOfLines={1} style={{ position: 'absolute', left: 56, right: 104, bottom: 12, textAlign: 'center', fontSize: 17, fontWeight: '600', color: c.text }}>{th.subject}</Text> : null}
      <IconButton name="archive" label={t('act.archive')} onPress={() => {}} />
      <IconButton name="more" label={t('m.more')} onPress={() => {}} />
    </View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: v === 2 ? c.bg : c.base }}>
      {bar}
      {v === 1 ? <Doc d={d} me={me} /> : v === 2 ? <Chat d={d} me={me} /> : <Brief d={d} me={me} />}
      {v === 1 ? (
        // Belge: eylemler altta sabit araç çubuğu.
        <View style={{ flexDirection: 'row', justifyContent: 'space-around', borderTopWidth: hair, borderTopColor: c.line, paddingBottom: 24, backgroundColor: c.base }}>
          {[['trash', 'act.trash'], ['folder', 'act.move'], ['reply', 'act.reply'], ['compose', 'compose']].map(([i, l]) => <IconButton key={i} name={i} label={t(l)} onPress={() => {}} />)}
        </View>
      ) : v === 2 ? (
        // Sohbet: altta yazma kutusu, hızlı yanıt ana eylem.
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 32, backgroundColor: c.bg }}>
          <View style={{ flex: 1, minHeight: 40, borderRadius: 20, borderWidth: hair, borderColor: c.lineStrong, backgroundColor: c.surface, justifyContent: 'center', paddingHorizontal: 16 }}>
            <Text style={{ fontSize: 17, color: c.text3 }}>{t('act.reply')}…</Text>
          </View>
          <View accessibilityRole="button" accessibilityLabel="Gönder" style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.accentFill, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="up" size={22} color={c.onAccent} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

// 1: kart yok; konu büyük, her posta başında küçük kimlik satırı, gövde tam genişlik, eski postalar tek satıra katlı.
function Doc({ d, me }: { d: Data; me: (m: Message) => boolean }) {
  const { c } = useTheme();
  const ms = d.thread.messages, last = ms.length - 1;
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}>
      <Text accessibilityRole="header" style={{ fontSize: 28, fontWeight: '700', letterSpacing: -0.5, color: c.text, paddingTop: 8 }}>{d.thread.thread.subject}</Text>
      <Text style={{ fontSize: 15, color: c.text3, paddingTop: 4, paddingBottom: 16 }}>{ms.length} posta · {fmtShort(d.thread.thread.date)}</Text>
      {ms.map((m, i) => i < last - 1 ? (
        <Pressable key={m.id} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, borderTopWidth: hair, borderTopColor: c.line }}>
          <Text style={{ width: 64, fontSize: 15, fontWeight: '600', color: c.text }} numberOfLines={1}>{me(m) ? t('me') : nameOf(m.from).split(' ')[0]}</Text>
          <Text numberOfLines={1} style={{ flex: 1, fontSize: 15, color: c.text3 }}>{fresh(m.text).replace(/\s+/g, ' ')}</Text>
          <Text style={{ fontSize: 13, color: c.text3 }}>{fmtShort(m.date)}</Text>
        </Pressable>
      ) : (
        <View key={m.id} style={{ borderTopWidth: hair, borderTopColor: c.line, paddingTop: 12, paddingBottom: 16, gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Avatar who={m.from} size={32} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: c.text }}>{me(m) ? t('me') : nameOf(m.from)}</Text>
              <Text style={{ fontSize: 13, color: c.text3 }}>{fmtFull(m.date)}</Text>
            </View>
          </View>
          <Text selectable style={{ fontSize: 17, lineHeight: 26, color: c.text }}>{fresh(m.text)}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

// 2: postalar balon; benimkiler sağda mavi, diğerleri solda yüzeyde ad + küçük avatar ile; tarih ayırıcıları ortada.
function Chat({ d, me }: { d: Data; me: (m: Message) => boolean }) {
  const { c } = useTheme();
  let day = '';
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 16, gap: 4 }}>
      {d.thread.messages.map((m, i, all) => {
        const mineM = me(m), dd = new Date(m.date).toDateString(), showDay = dd !== day; day = dd;
        const sameAsPrev = i > 0 && all[i - 1].from.email === m.from.email && !showDay;
        return (
          <View key={m.id}>
            {showDay ? <Text style={{ textAlign: 'center', fontSize: 13, color: c.text3, paddingVertical: 12 }}>{fmtShort(m.date)}</Text> : null}
            <View style={{ flexDirection: 'row', justifyContent: mineM ? 'flex-end' : 'flex-start', alignItems: 'flex-end', gap: 8 }}>
              {mineM ? null : sameAsPrev ? <View style={{ width: 28 }} /> : <Avatar who={m.from} size={28} />}
              <View style={{ maxWidth: '78%', gap: 2 }}>
                {!mineM && !sameAsPrev ? <Text style={{ fontSize: 13, color: c.text3, paddingLeft: 12 }}>{nameOf(m.from).split(' ')[0]}</Text> : null}
                <View style={{ backgroundColor: mineM ? c.accentFill : c.surface, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Text selectable style={{ fontSize: 17, lineHeight: 22, color: mineM ? c.onAccent : c.text }}>{noSig(fresh(m.text))}</Text>
                </View>
              </View>
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}

// 3: önce AI özeti (maddeler + senden istenen), altında iki eylem; postalardan yalnız sonuncusu, gerisi tek bağlantı.
function Brief({ d, me }: { d: Data; me: (m: Message) => boolean }) {
  const { c } = useTheme();
  const ms = d.thread.messages, m = ms[ms.length - 1], s = d.summary;
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 16 }}>
      <View style={{ gap: 8, paddingTop: 8 }}>
        <Text accessibilityRole="header" style={{ fontSize: 28, fontWeight: '700', letterSpacing: -0.5, color: c.text }}>{d.thread.thread.subject}</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {d.thread.thread.needs_reply ? <Chip text={t('row.needs_reply')} tone="reply" /> : null}
          <Chip text={`${ms.length} posta`} />
        </View>
      </View>
      {s ? (
        <View style={{ backgroundColor: c.surface2, borderRadius: 16, padding: 16, gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="sparkles" size={18} color={c.accent} />
            <Text style={{ fontSize: 15, fontWeight: '600', color: c.text2 }}>Özet</Text>
          </View>
          {s.points.map((p) => (
            <View key={p} style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={{ fontSize: 17, lineHeight: 24, color: c.text3 }}>•</Text>
              <Text style={{ flex: 1, fontSize: 17, lineHeight: 24, color: c.text }}>{p}</Text>
            </View>
          ))}
          {s.asked_of_you ? <Text style={{ fontSize: 15, lineHeight: 20, color: c.warn, fontWeight: '600' }}>Senden istenen: {s.asked_of_you}</Text> : null}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable accessibilityRole="button" style={{ flex: 1, minHeight: 44, borderRadius: 99, backgroundColor: c.accentFill, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 }}>
          <Icon name="reply" size={18} color={c.onAccent} /><Text style={{ fontSize: 17, fontWeight: '600', color: c.onAccent }}>{t('act.reply')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={{ flex: 1, minHeight: 44, borderRadius: 99, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 }}>
          <Icon name="wand" size={18} color={c.accent} /><Text style={{ fontSize: 17, fontWeight: '600', color: c.accent }}>Yanıt öner</Text>
        </Pressable>
      </View>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Avatar who={m.from} size={32} />
          <Text style={{ flex: 1, fontSize: 15, fontWeight: '600', color: c.text }}>{me(m) ? t('me') : nameOf(m.from)}</Text>
          <Text style={{ fontSize: 13, color: c.text3 }}>{fmtShort(m.date)}</Text>
        </View>
        <Text selectable style={{ fontSize: 17, lineHeight: 24, color: c.text }}>{fresh(m.text)}</Text>
      </View>
      {ms.length > 1 ? (
        <Pressable accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ fontSize: 17, color: c.accent }}>Önceki {ms.length - 1} postayı göster</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}
