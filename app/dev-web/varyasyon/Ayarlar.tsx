// Ayarlar kökü: 1 iOS Ayarlar klasik (gruplu, renkli simgeler), 2 profil kartı üstte + sık ayarlar yerinde, 3 tek sayfa kısa liste.
import React, { useState } from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';
import { makeTheme } from '@kumru/ui-ayarlar';
import { Provider, Row, Section, Seg, Toggle } from '@kumru/ui-ayarlar/src/kit';
import { t } from '@kumru/ui/src/i18n';
import { useTheme, hair } from '@kumru/ui/src/theme';
import { Avatar, Icon } from '@kumru/ui/src/ui';
import type { Data } from './main';

const PROVIDER: Record<string, string> = { openrouter: 'OpenRouter', anthropic: 'Anthropic', openai: 'OpenAI', ollama: 'Ollama', mock: 'Demo' };
const tt = (k: string, v?: Record<string, string | number>) => t(k, v);

export function Ayarlar({ d, v, dark }: { d: Data; v: number; dark: boolean }) {
  const theme = makeTheme(dark ? 'dark' : 'light', 'sade');
  const api = { get: (p: string) => d.client.request('GET', p), post: (p: string, b: unknown = {}) => d.client.request('POST', p, b), patch: (p: string, b: unknown) => d.client.request('PATCH', p, b), del: (p: string) => d.client.request('DELETE', p) };
  return <Provider api={api} theme={theme} t={tt}>{v === 1 ? <Classic d={d} /> : v === 2 ? <Profile d={d} /> : <Short d={d} />}</Provider>;
}

const ai = (d: Data) => (d.settings.ai_provider ? PROVIDER[d.settings.ai_provider] || d.settings.ai_provider : t('ai.off'));
const langText = (d: Data) => (d.settings.language === 'tr' ? 'Türkçe' : d.settings.language === 'en' ? 'English' : t('set.auto'));
const look = () => t('set.look', null, 'Görünüm');

function Title({ text, bg }: { text: string; bg: string }) {
  const { c } = useTheme();
  return <View style={{ paddingTop: 44, backgroundColor: bg }}><Text accessibilityRole="header" style={{ fontSize: 34, fontWeight: '700', letterSpacing: -0.75, color: c.text, paddingHorizontal: 16, paddingTop: 8 }}>{text}</Text></View>;
}

// 1: bugünkü kök sayfanın iOS Ayarlar biçimi: her satır renkli kare simge + alt sayfa okuna gider.
function Classic({ d }: { d: Data }) {
  const { c } = useTheme();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 24, paddingBottom: 40 }}>
      <Title text={t('settings')} bg={c.bg} />
      <Section title={t('set.accounts')}>
        {d.accounts.map((a) => <Row key={a.id} left={<Avatar who={{ name: a.name || '', email: a.email }} size={36} />} label={a.name || a.email} sub={a.email} chevron onPress={() => {}} />)}
        <Row icon={['plus', 'blue']} label={t('acc.add')} chevron onPress={() => {}} />
      </Section>
      <Section hint={t('set.ai.h')}><Row icon={['sparkles', 'indigo']} label={t('set.ai')} value={ai(d)} chevron onPress={() => {}} /></Section>
      <Section>
        <Row icon={['sun', 'blue']} label={look()} chevron onPress={() => {}} />
        <Row icon={['bell', 'red']} label={t('set.notify')} chevron onPress={() => {}} />
        <Row icon={['draft', 'orange']} label={t('set.templates')} chevron onPress={() => {}} />
        <Row icon={['globe', 'blue']} label={t('set.language')} value={langText(d)} chevron onPress={() => {}} />
      </Section>
      <Section hint={t('set.advanced.h')}><Row icon={['settings', 'gray']} label={t('set.advanced')} chevron onPress={() => {}} /></Section>
    </ScrollView>
  );
}

// 2: üstte ortalı profil (ana hesap) + diğer hesap tek satır; tema ve bildirim alt sayfaya gitmeden burada değişir.
function Profile({ d }: { d: Data }) {
  const { c } = useTheme();
  const [mode, setMode] = useState<string>(d.settings.theme || 'auto');
  const [notify, setNotify] = useState(!!d.settings.notify);
  const [main, ...rest] = d.accounts;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, gap: 24, paddingBottom: 40, paddingTop: 60 }}>
      {main ? (
        <View style={{ alignItems: 'center', gap: 4 }}>
          <Avatar who={{ name: main.name || '', email: main.email }} size={88} />
          <Text style={{ fontSize: 24, fontWeight: '700', color: c.text, marginTop: 8 }}>{main.name || main.email}</Text>
          <Text style={{ fontSize: 15, color: c.text3 }}>{main.email}</Text>
        </View>
      ) : null}
      <Section>
        {rest.map((a) => <Row key={a.id} left={<Avatar who={{ name: a.name || '', email: a.email }} size={32} />} label={a.email} chevron onPress={() => {}} />)}
        <Row label={t('acc.add')} left={<Icon name="plus" size={22} color={c.accent} />} onPress={() => {}} />
      </Section>
      <View style={{ gap: 8 }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: c.text3, paddingHorizontal: 16 }}>{t('set.theme')}</Text>
        <Seg label={t('set.theme')} value={mode} onChange={setMode} options={[['auto', t('set.auto')], ['light', t('set.light')], ['dark', t('set.dark')]]} />
      </View>
      <Section hint={t('set.notify.h')}><Toggle label={t('set.notify')} value={notify} onChange={setNotify} /></Section>
      <Section>
        <Row label={t('set.ai')} value={ai(d)} chevron onPress={() => {}} />
        <Row label={t('set.templates')} chevron onPress={() => {}} />
        <Row label={t('set.language')} value={langText(d)} chevron onPress={() => {}} />
        <Row label={t('set.advanced')} chevron onPress={() => {}} />
      </Section>
    </ScrollView>
  );
}

// 3: gruplu kart yok; düz, tam genişlik liste, bölüm başlıkları ince yazı. Değeri olan her şey satırda görünür, sayfa ekrana sığar.
function Short({ d }: { d: Data }) {
  const { c } = useTheme();
  const [notify, setNotify] = useState(!!d.settings.notify);
  const line = (label: string, value?: string, right?: React.ReactNode) => (
    <View key={label} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, marginLeft: 16, paddingRight: 16, borderBottomWidth: hair, borderBottomColor: c.line, gap: 8 }}>
      <Text style={{ flex: 1, fontSize: 17, color: c.text }}>{label}</Text>
      {value ? <Text style={{ fontSize: 17, color: c.text3 }}>{value}</Text> : null}
      {right ?? <Icon name="right" size={16} color={c.text3} />}
    </View>
  );
  const head = (s: string) => <Text style={{ fontSize: 15, fontWeight: '600', color: c.text, paddingHorizontal: 16, paddingTop: 24, paddingBottom: 4 }}>{s}</Text>;
  const theme = d.settings.theme === 'dark' ? t('set.dark') : d.settings.theme === 'light' ? t('set.light') : t('set.auto');
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.base }} contentContainerStyle={{ paddingBottom: 40 }}>
      <Title text={t('settings')} bg={c.base} />
      {head(t('set.accounts'))}
      {d.accounts.map((a) => line(a.email))}
      {line(t('acc.add'), undefined, <Icon name="plus" size={20} color={c.accent} />)}
      {head(t('set.general'))}
      {line(t('set.ai'), ai(d))}
      {line(t('set.theme'), theme)}
      {line(t('set.language'), langText(d))}
      {line('Bildirim', undefined, <Switch accessibilityLabel={t('set.notify')} value={notify} onValueChange={setNotify} trackColor={{ true: c.okFill, false: c.fill2 }} thumbColor="#ffffff" {...({ activeThumbColor: '#ffffff' } as object)} />)}
      {line(t('set.templates'))}
      {line(t('set.advanced'))}
    </ScrollView>
  );
}
