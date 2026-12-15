// Kişiler ve davetler (motor v0.7): kişi kartı (API.md §9), önemli gönderici rozeti, takvim daveti kartı ve yanıtı (§7).
// Uçlar eski motorda yoksa (404) öğe gizlenir; hiçbir şey kendiliğinden gönderilmez, davet yanıtı kullanıcının dokunuşuyla kuyruğa girer.
import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '../text';
import { t, errText, lang } from '../i18n';
import { radius, size, space, type, useTheme } from '../theme';
import { fmtFull, fmtShort, nameOf } from '../format';
import { Avatar, Button, Haps, Icon, IconDot, Stat } from '../ui';
import { haptic } from '../motion';
import { ApiError, type Addr, type CalTime, type Calendar, type Contact, type KumruClient } from '../api';
import type { Notify } from './Tools';

/** Önemli gönderici rozeti: küçük siyah (koyuda açık) daire içinde dolu yıldız. */
export function VipBadge({ label }: { label?: string }) {
  const { c } = useTheme();
  return (
    <View accessibilityLabel={label ?? t('vip')} style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: c.ink, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="star" size={11} color={c.onInk} filled />
    </View>
  );
}

/** Önemli göndericiler listesini yazar (motor tam listeyi ister): ekle/çıkar. */
export async function toggleVip(client: KumruClient, email: string, on: boolean): Promise<string[]> {
  const cur = (await client.settings()).vip_senders || [];
  const e = email.toLowerCase();
  const next = on ? [...new Set([...cur, e])] : cur.filter((x) => x.toLowerCase() !== e);
  return (await client.setVipSenders(next)).vip_senders;
}

/** Kişi kartı (sayfa içeriği): avatar, ad, adres, alınan/gönderilen sayıları, son yazışma; VIP aç/kapat, engelle, postalarını göster. */
export function ContactCard({ client, who, notify, onSearch, onChanged }: {
  client: KumruClient; who: Addr; notify: Notify; onSearch?: (q: string) => void; onChanged?: () => void;
}) {
  const { c } = useTheme();
  const [ct, setCt] = useState<Contact | null>(null);
  const [gone, setGone] = useState(false);   // eski motor ya da kaydı olmayan adres: yalnız ad ve adres
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    client.contact(who.email).then((r) => setCt(r.contact), (e) => { if (e instanceof ApiError && e.status === 404) setGone(true); else notify(errText(e)); });
  }, [who.email]);   // eslint-disable-line react-hooks/exhaustive-deps
  const name = ct?.name || who.name || who.email;
  const vip = async () => {
    if (!ct) return;
    setBusy('vip');
    try {
      const list = await toggleVip(client, ct.email, !ct.vip);
      const on = list.includes(ct.email.toLowerCase());
      setCt({ ...ct, vip: on }); haptic.tick(); onChanged?.();
      notify(t(on ? 'vip.added' : 'vip.removed', { who: name }));
    } catch (e) { notify(errText(e as Error)); } finally { setBusy(null); }
  };
  const block = async () => {
    if (!ct) return;
    const blocked = ct.sender_status !== 'blocked';
    setBusy('block');
    try {
      await client.request('POST', '/api/senders/block', { email: ct.email, blocked });
      setCt({ ...ct, sender_status: blocked ? 'blocked' : null }); onChanged?.();
      notify(t(blocked ? 'block.done' : 'block.undone', { who: name }));
    } catch (e) { notify(errText(e as Error)); } finally { setBusy(null); }
  };
  const last = ct ? Math.max(ct.last_received || 0, ct.last_sent || 0) : 0;
  const tile = (n: number, unit: string) => (
    <View style={{ flex: 1, padding: space.l, borderRadius: radius.tile, backgroundColor: c.surface2 }}>
      <Stat n={n} unit={unit} />
    </View>
  );
  return (
    <ScrollView contentContainerStyle={{ padding: space.edge, paddingBottom: space.xxl, gap: space.l }}>
      <View style={{ alignItems: 'center', gap: space.s }}>
        <Avatar who={{ name, email: who.email }} size={size.fab + 24} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
          <Text accessibilityRole="header" numberOfLines={2} style={{ ...type.title2, color: c.text, textAlign: 'center', flexShrink: 1 }}>{name}</Text>
          {ct?.vip ? <VipBadge /> : null}
        </View>
        <Text selectable style={{ ...type.sub, color: c.text3 }}>{who.email}</Text>
      </View>
      {gone ? <Text style={{ ...type.sub, color: c.text3, textAlign: 'center' }}>{t('contact.none')}</Text> : !ct ? null : (
        <>
          <View style={{ gap: space.s }}>
            <View style={{ flexDirection: 'row', gap: space.m }}>
              {tile(ct.received, t('contact.received'))}
              {tile(ct.sent, t('contact.sent'))}
            </View>
            {last ? <Text style={{ ...type.foot, color: c.text3, paddingHorizontal: space.xs }}>{t('contact.last', { when: fmtShort(last) })}</Text> : null}
          </View>
          <View style={{ gap: space.s }}>
            <Button icon="star" label={t(ct.vip ? 'vip.off' : 'vip.on')} onPress={vip} busy={busy === 'vip'} />
            {onSearch ? <Button icon="search" kind="secondary" label={t('contact.mails')} onPress={() => onSearch(`from:${ct.email}`)} /> : null}
            {/* Engelle: yalnız kırmızı metin (birincil siyah, diğerleri ikincil hap). */}
            <Pressable accessibilityRole="button" accessibilityLabel={t(ct.sender_status === 'blocked' ? 'block.undo' : 'block.title')} disabled={busy === 'block'} onPress={block}
              style={({ pressed }) => ({ minHeight: size.hit, alignItems: 'center', justifyContent: 'center', opacity: pressed || busy === 'block' ? 0.5 : 1 })}>
              <Text style={{ ...type.headline, color: c.danger }}>{t(ct.sender_status === 'blocked' ? 'block.undo' : 'block.title')}</Text>
            </Pressable>
          </View>
        </>
      )}
    </ScrollView>
  );
}

// Takvim zamanı (API.md §7): utc ise kullanıcının saatine çevrilir; değilse etkinliğin yerel saati + saat dilimi adı.
export function calTime(x: CalTime): string {
  if (x.utc && x.epoch) return fmtFull(x.epoch);
  const d = new Date(`${x.date}T00:00:00`);
  const day = isNaN(d.getTime()) ? x.date : d.toLocaleDateString(lang(), { weekday: 'short', day: 'numeric', month: 'long' });
  if (x.all_day || !x.time) return day;
  return `${day} ${x.time}${x.tzid ? ` (${x.tzid})` : ''}`;
}
// Bitiş: aynı biçimde yalnız saat (utc ise yerel saate çevrilir; ham "time" UTC olabilir).
const endTime = (x: CalTime) => (x.utc && x.epoch ? new Date(x.epoch).toLocaleTimeString(lang(), { hour: '2-digit', minute: '2-digit' }) : x.time || calTime(x));
type Resp = 'accepted' | 'tentative' | 'declined';
const RESP: Resp[] = ['accepted', 'tentative', 'declined'];

/** Takvim daveti kartı: başlık, zaman, yer, katılımcılar (avatar yığını + sayı), Kabul/Belki/Reddet hapları.
 *  Yanıt olağan gönderim kuyruğuna girer; "Geri al" kuyruktan çeker (cancelSend). */
export function InviteCard({ client, messageId, cal, notify }: { client: KumruClient; messageId: number; cal: NonNullable<Calendar>; notify: Notify }) {
  const { c } = useTheme();
  const [resp, setResp] = useState<Resp | ''>('');
  const [busy, setBusy] = useState(false);
  const canReply = cal.method === 'REQUEST' && !cal.cancelled && !!cal.uid && !!cal.organizer?.email;   // yanıt düzenleyene gider
  const answer = async (r: Resp) => {
    if (busy) return;
    setBusy(true); setResp(r);
    try {
      const out = await client.respondInvite(messageId, r);
      haptic.success();
      notify(t(`inv.sent.${r}`), { label: t('undo'), run: () => {
        client.cancelSend(out.outbox_id).then(() => { setResp(''); notify(t('inv.undone')); }, (e) => notify(e instanceof ApiError && e.code === 'too_late' ? t('err.too_late') : errText(e)));
      } });
    } catch (e) { setResp(''); haptic.error(); notify(errText(e as Error)); } finally { setBusy(false); }
  };
  const people = cal.attendee_list || [];
  const shown = people.slice(0, 4);
  return (
    <View accessibilityLabel={`${t('inv.title')}: ${cal.summary}`} style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.line, paddingVertical: space.l, gap: space.m }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m }}>
        <IconDot name="calendar" color={cal.cancelled ? c.danger : c.accent} bg={cal.cancelled ? c.dangerSoft : c.accentSoft} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ ...type.label, color: cal.cancelled ? c.danger : c.text3 }}>{t(cal.cancelled ? 'inv.cancelled' : 'inv.title')}</Text>
          <Text numberOfLines={2} style={{ ...type.title3, color: c.text }}>{cal.summary || t('nosubject')}</Text>
        </View>
      </View>
      <View style={{ gap: space.xs }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
          <Icon name="clock" size={16} color={c.text3} />
          <Text style={{ ...type.sub, flex: 1, color: c.text }}>{calTime(cal.start)}{cal.end && !cal.start.all_day ? ` - ${endTime(cal.end)}` : ''}</Text>
        </View>
        {cal.location ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
            <Icon name="globe" size={16} color={c.text3} />
            <Text numberOfLines={2} style={{ ...type.sub, flex: 1, color: c.text }}>{cal.location}</Text>
          </View>
        ) : null}
      </View>
      {cal.attendees ? (
        <View accessibilityLabel={t('inv.people', { n: cal.attendees })} style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
          <View style={{ flexDirection: 'row' }}>
            {shown.map((a, i) => (
              <View key={a.email} style={{ marginLeft: i ? -10 : 0, borderRadius: 16, borderWidth: 2, borderColor: c.surface }}>
                <Avatar who={a} size={28} />
              </View>
            ))}
          </View>
          <Text style={{ ...type.foot, color: c.text3 }}>{t('inv.people', { n: cal.attendees })}{cal.organizer ? ` · ${t('inv.org', { who: nameOf(cal.organizer) })}` : ''}</Text>
        </View>
      ) : null}
      {canReply ? (
        <Haps role="radio" label={t('inv.reply')} value={resp} onChange={(r) => { if (r) answer(r); }}
          options={RESP.map((r) => ({ key: r, label: t(`inv.${r}`) }))} />
      ) : null}
    </View>
  );
}
