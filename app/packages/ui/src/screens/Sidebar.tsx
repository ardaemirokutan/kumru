// Kenar çubuğu: kutular, kullanıcı klasörleri, hesaplar, ayarlar (web/js/app.js renderSidebar karşılığı).
import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Text } from '../text';
import { t } from '../i18n';
import { useTheme, accDot, card, radius, screenBg, size, space, type } from '../theme';
import { Icon } from '../ui';
import type { Account, Counts, Folder, SavedSearch } from '../api';
import type { Route } from '../App';

// Sıra web ile aynı; Onay bekleyenler ve Giden kutusu yalnız içi doluyken görünür. Araçlar (Abonelikler, Ekler, AI) ayrı bölümde.
export const BOXES: [string, string][] = [
  ['inbox', 'inbox'], ['screener', 'screener'], ['starred', 'star'], ['snoozed', 'clock'], ['drafts', 'draft'], ['outbox', 'outbox'],
  ['sent', 'send'], ['archive', 'archive'], ['spam', 'spam'], ['trash', 'trash'], ['all', 'all'],
];
const boxCount = (b: string, counts: Counts) =>
  b === 'inbox' ? counts.unread || 0 : b === 'screener' ? counts.screener || 0 : b === 'snoozed' ? counts.snoozed || 0 : b === 'drafts' ? counts.drafts || 0 : b === 'outbox' ? counts.outbox || 0 : 0;

type Props = {
  route: Route; counts: Counts; folders: Folder[]; accounts: Account[]; demo: boolean; drawer: boolean;
  go: (r: Partial<Route>) => void; onCompose: () => void; onSettings: () => void; onClose?: () => void; settingsOn: boolean;
  ai: { today?: boolean; ask?: boolean }; onAi: (tab: 'today' | 'ask') => void; panelOn: boolean; aiOn: 'today' | 'ask' | null;
  /** iOS telefon: yığının kökü "Kutular" (başlık ve Yeni posta sistemin üst çubuğunda); marka satırı ve yazma düğmesi çizilmez. */
  stack?: boolean;
  /** Kayıtlı aramalar ("Görünümler", API.md §17.5): dokununca box=all + sorgu. */
  views?: SavedSearch[];
};

export function Sidebar({ route, counts, folders, accounts, demo, drawer, go, onCompose, onSettings, onClose, settingsOn, ai, onAi, panelOn, aiOn, stack, views = [] }: Props) {
  const { c } = useTheme();
  const custom = folders.filter((f) => !f.role && (!route.accountId || f.account_id === route.accountId));
  const boxes = BOXES.filter(([b]) => (b !== 'screener' || counts.screener) && (b !== 'outbox' || counts.outbox));
  // Iconly şerit grubu: her bölüm beyaz (koyuda cam) kartta, satırda daire içinde ince çizgi simge; seçili satır siyah dolu.
  const item = (key: string, label: string, icon: string, active: boolean, onPress: () => void, count = 0, dot?: string) => (
    <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: drawer ? size.hit + 8 : size.hit - 4, paddingHorizontal: space.s, borderRadius: radius.tile,
        backgroundColor: active ? c.selBg : pressed ? c.surface2 : 'transparent' })}>
      {dot ? <View style={{ width: size.iconS, alignItems: 'center' }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} /></View>
        : <View style={{ width: size.iconS, height: size.iconS, borderRadius: size.iconS / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? c.track : c.surface2 }}>
          <Icon name={icon} size={drawer ? 17 : 15} color={active ? c.selInk : c.text} /></View>}
      <Text numberOfLines={1} style={{ ...(drawer ? type.headline : type.sub), flex: 1, fontWeight: active ? '700' : '600', color: active ? c.selInk : c.text }}>{label}</Text>
      {count ? <Text style={{ ...type.foot, fontVariant: ['tabular-nums'], color: active ? c.selInk : c.text3 }}>{count}</Text> : null}
    </Pressable>
  );
  const head = (s: string) => <Text accessibilityRole="header" style={{ ...type.title3, color: c.text, paddingHorizontal: space.xs, paddingTop: space.l, paddingBottom: space.s }}>{s}</Text>;
  const group = (kids: React.ReactNode[]) => <View style={{ ...card(c, radius.card), padding: space.xs + 2, gap: 2 }}>{kids}</View>;
  return (
    <View style={{ flex: 1, ...screenBg(c), paddingTop: stack ? 0 : space.l, paddingHorizontal: space.l, paddingBottom: space.m, gap: space.m }}>
      {stack ? null : <><View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.xs }}>
        <Text style={{ ...type.title1, flex: 1, color: c.text }}>Kumru</Text>
        {demo ? <Text style={{ ...type.label, color: c.text2, backgroundColor: c.surface2, paddingHorizontal: space.s, paddingVertical: 2, borderRadius: radius.chip, overflow: 'hidden' }}>{t('demo')}</Text> : null}
        {onClose ? <Pressable accessibilityRole="button" accessibilityLabel={t('close')} onPress={onClose} hitSlop={space.s}
          style={{ width: size.hit, height: size.hit, borderRadius: size.hit / 2, ...card(c, radius.full), alignItems: 'center', justifyContent: 'center' }}><Icon name="close" size={16} color={c.text} /></Pressable> : null}
      </View>
      <Pressable accessibilityRole="button" onPress={onCompose}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.s, minHeight: size.hit + 4, borderRadius: radius.full, backgroundColor: c.ink, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
        <Icon name="compose" size={18} color={c.onInk} />
        <Text style={{ ...type.headline, color: c.onInk }}>{t('compose')}</Text>
      </Pressable></>}
      <ScrollView style={{ flex: 1, marginHorizontal: -space.l }} contentContainerStyle={{ paddingHorizontal: space.l, paddingBottom: space.l, paddingTop: stack ? space.s : 0 }}>
        {group(boxes.map(([b, ic]) => item(b, t(`box.${b}`), ic, !panelOn && route.box === b && !route.q, () => go({ box: b, q: '', folderId: undefined }), boxCount(b, counts))))}
        {views.length ? head(t('nav.views')) : null}
        {views.length ? group(views.map((v) => item(`v${v.id}`, v.name, 'bookmark', !panelOn && route.box === 'all' && route.q === v.query, () => go({ box: 'all', q: v.query, folderId: undefined })))) : null}
        {head(t('nav.tools'))}
        {group([
          item('subs', t('box.subs'), 'news', !panelOn && route.box === 'subs', () => go({ box: 'subs', q: '', folderId: undefined })),
          item('files', t('box.files'), 'attach', !panelOn && route.box === 'files', () => go({ box: 'files', q: '', folderId: undefined })),
          ai.today ? item('ai-today', t('box.today'), 'today', aiOn === 'today', () => onAi('today')) : null,
          ai.ask ? item('ai-ask', t('ask.title'), 'ask', aiOn === 'ask', () => onAi('ask')) : null,
        ])}
        {custom.length ? head(t('folders')) : null}
        {custom.length ? group(custom.map((f) => item(`f${f.id}`, f.name, 'folder', !panelOn && route.box === 'folder' && route.folderId === f.id, () => go({ box: 'folder', folderId: f.id, q: '' }), f.unread))) : null}
        {accounts.length > 1 ? head(t('accounts')) : null}
        {accounts.length > 1 ? group([item('acc-all', t('accounts.all'), 'all', !route.accountId, () => go({ accountId: undefined })),
          ...accounts.map((a, i) => item(`a${a.id}`, a.email, '', route.accountId === a.id, () => go({ accountId: a.id, box: route.box === 'folder' ? 'inbox' : route.box }), 0, accDot(c, i)))]) : null}
      </ScrollView>
      {group([item('settings', t('settings'), 'settings', settingsOn, onSettings)])}
    </View>
  );
}
