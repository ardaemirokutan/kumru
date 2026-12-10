// Kenar çubuğu: kutular, kullanıcı klasörleri, hesaplar, ayarlar (web/js/app.js renderSidebar karşılığı).
import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { t } from '../i18n';
import { useTheme, accDot, hair } from '../theme';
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
  const item = (key: string, label: string, icon: string, active: boolean, onPress: () => void, count = 0, dot?: string) => (
    <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: drawer ? 46 : 36, paddingHorizontal: 10, borderRadius: 9,
        backgroundColor: active ? c.selBg : pressed ? c.fill2 : 'transparent' })}>
      {dot ? <View style={{ width: 7, height: 7, borderRadius: 2.5, backgroundColor: dot, marginHorizontal: 6 }} /> : <Icon name={icon} size={drawer ? 22 : 18} color={active ? c.selInk : c.accent} />}
      <Text numberOfLines={1} style={{ flex: 1, fontSize: drawer ? 16 : 14.5, fontWeight: active ? '600' : '500', color: active ? c.selInk : c.text }}>{label}</Text>
      {count ? <Text style={{ fontSize: 13.5, color: active ? c.selInk : c.text3 }}>{count}</Text> : null}
    </Pressable>
  );
  const head = (s: string) => <Text style={{ fontSize: 13, fontWeight: '600', color: c.text3, paddingHorizontal: 10, paddingTop: 14, paddingBottom: 4 }}>{s}</Text>;
  return (
    <View style={{ flex: 1, backgroundColor: c.side, paddingTop: stack ? 0 : 14, paddingHorizontal: 10, paddingBottom: 10, gap: 12 }}>
      {stack ? null : <><View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4 }}>
        <View style={{ width: 30, height: 30, borderRadius: 8, backgroundColor: c.accentFill, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="kumru" size={20} color={c.onAccent} />
        </View>
        <Text style={{ flex: 1, fontSize: 21, fontWeight: '700', letterSpacing: -0.4, color: c.text }}>Kumru</Text>
        {demo ? <Text style={{ fontSize: 12, fontWeight: '600', color: c.text2, backgroundColor: c.surface2, paddingHorizontal: 8, lineHeight: 20, borderRadius: 99, overflow: 'hidden' }}>{t('demo')}</Text> : null}
        {onClose ? <Pressable accessibilityRole="button" accessibilityLabel={t('close')} onPress={onClose} hitSlop={8}
          style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' }}><Icon name="close" size={14} color={c.text2} /></Pressable> : null}
      </View>
      <Pressable accessibilityRole="button" onPress={onCompose}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 40, borderRadius: 99, backgroundColor: c.accentFill, opacity: pressed ? 0.8 : 1 })}>
        <Icon name="compose" size={18} color={c.onAccent} />
        <Text style={{ color: c.onAccent, fontSize: 15, fontWeight: '600' }}>{t('compose')}</Text>
      </Pressable></>}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 1 }}>
        {boxes.map(([b, ic]) => item(b, t(`box.${b}`), ic, !panelOn && route.box === b && !route.q, () => go({ box: b, q: '', folderId: undefined }), boxCount(b, counts)))}
        {views.length ? head(t('nav.views')) : null}
        {views.map((v) => item(`v${v.id}`, v.name, 'bookmark', !panelOn && route.box === 'all' && route.q === v.query, () => go({ box: 'all', q: v.query, folderId: undefined })))}
        {head(t('nav.tools'))}
        {item('subs', t('box.subs'), 'news', !panelOn && route.box === 'subs', () => go({ box: 'subs', q: '', folderId: undefined }))}
        {item('files', t('box.files'), 'attach', !panelOn && route.box === 'files', () => go({ box: 'files', q: '', folderId: undefined }))}
        {ai.today ? item('ai-today', t('box.today'), 'today', aiOn === 'today', () => onAi('today')) : null}
        {ai.ask ? item('ai-ask', t('ask.title'), 'ask', aiOn === 'ask', () => onAi('ask')) : null}
        {custom.length ? head(t('folders')) : null}
        {custom.map((f) => item(`f${f.id}`, f.name, 'folder', !panelOn && route.box === 'folder' && route.folderId === f.id, () => go({ box: 'folder', folderId: f.id, q: '' }), f.unread))}
        {accounts.length > 1 ? head(t('accounts')) : null}
        {accounts.length > 1 ? item('acc-all', t('accounts.all'), 'all', !route.accountId, () => go({ accountId: undefined })) : null}
        {accounts.length > 1 ? accounts.map((a, i) => item(`a${a.id}`, a.email, '', route.accountId === a.id, () => go({ accountId: a.id, box: route.box === 'folder' ? 'inbox' : route.box }), 0, accDot(c, i))) : null}
      </ScrollView>
      <View style={{ borderTopWidth: hair, borderTopColor: c.line, paddingTop: 6 }}>
        {item('settings', t('settings'), 'settings', settingsOn, onSettings)}
      </View>
    </View>
  );
}
