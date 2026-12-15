// AI araçları: "Bugün" özeti ve "Gelen kutusuna sor". Model çıktısı yalnız düz metin basılır; hiçbir şey kendiliğinden uygulanmaz.
// Bugün (Arda, 2026-12-09 "A-B karma"): AI özeti + iş sayacı, gruplar; satırda yapıldı işareti, avatar, öz, saat, eylem çipi.
import React, { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { Text } from '@kumru/ui/src/text';
import { Avatar, Icon, IconButton } from '@kumru/ui/src/ui';
import { SwipeRow, haptic } from '@kumru/ui/src/motion';
import { fmtShort, nameOf } from '@kumru/ui/src/format';
import { card, hair } from '@kumru/ui/src/theme';
import type { Addr } from '@kumru/ui/src/api';
import { Btn, Field, Loading, Note, P, Provider, Row, Screen, Section, errText, useK, useLoad, type ScreenProps } from './kit';

export interface AiToolsProps extends ScreenProps {
  onOpenThread?: (threadId: number) => void;   // bir madde / kaynak seçilince konuşmayı aç
  initialTab?: 'today' | 'ask';
}
export function AiToolsScreen(props: AiToolsProps) {
  return <Provider {...props}><Tools {...props} /></Provider>;
}

const day = (ms: number, lang: string) => { try { return new Date(ms).toLocaleDateString(lang, { day: 'numeric', month: 'short' }); } catch { return ''; } };
const touch = Platform.OS === 'ios' || Platform.OS === 'android';
const desk = Platform.OS === 'windows' || Platform.OS === 'macos';   // çek-yenile yok: küçük yenile düğmesi

type Item = { text: string; kind: string; group: 'reply' | 'important' | 'info'; thread_id: number; from?: Addr; subject?: string; date?: number };
// Eski motor grup döndürmezse "yanıt bekliyor" kuralından türetilir.
const norm = (it: any): Item => ({ ...it, group: it.group || (it.kind === 'waiting' ? 'reply' : 'important') });

function Tools({ onClose, onOpenThread, initialTab = 'today' }: AiToolsProps) {
  const { api, t, lang } = useK();
  const [tab, setTab] = useState<'today' | 'ask'>(initialTab);
  const st = useLoad(() => api.get('/api/ai/status'));
  const [r, setR] = useState<any>(null);
  const [run, setRun] = useState(0);
  const [busy, setBusy] = useState(false);
  const f = st.data?.features || {};
  const todayOn = !!st.data?.configured && !!f.today;
  useEffect(() => {
    if (!todayOn) return;
    let live = true; setBusy(true);
    api.post('/api/ai/today', { tz: new Date().getTimezoneOffset(), language: lang })
      .then((d) => live && setR(d), (error) => live && setR({ error })).finally(() => live && setBusy(false));
    return () => { live = false; };
  }, [run, todayOn]);   // eslint-disable-line react-hooks/exhaustive-deps
  const title = t(tab === 'today' ? 'box.today' : 'ask.title');
  if (st.error) return <Screen title={title} onBack={onClose} backLabel={t('back')}><Note kind="bad">{errText(t, st.error)}</Note></Screen>;
  if (!st.data) return <Screen title={title} onBack={onClose} backLabel={t('back')}><Loading /></Screen>;
  // AI kapalıysa hiçbir AI düğmesi gösterilmez (API.md §13).
  if (!st.data.configured || (!f.today && !f.ask)) return <Screen title={t('set.ai')} onBack={onClose} backLabel={t('back')}><Note>{t('ai.off.note')}</Note></Screen>;
  const cur = tab === 'ask' && f.ask ? 'ask' : f.today ? 'today' : 'ask';
  if (cur === 'ask') {
    // Bugün'den girildiyse geri Bugün'e döner; doğrudan açıldıysa (kenar çubuğu) ekranı kapatır.
    const fromToday = initialTab === 'today' && !!f.today;
    return <Screen title={t('ask.title')} onBack={fromToday ? () => setTab('today') : onClose} backLabel={fromToday ? t('box.today') : t('back')}><Ask onOpenThread={onOpenThread} focus={fromToday} /></Screen>;
  }
  const refresh = () => setRun((x) => x + 1);
  return (
    <Screen title={t('box.today')} onBack={onClose} backLabel={t('back')} refresh={touch ? { busy: busy && !!r, run: refresh } : undefined}>
      {f.ask ? <AskEntry onPress={() => setTab('ask')} /> : null}
      <Today r={r} busy={busy} retry={refresh} onOpenThread={onOpenThread} />
    </Screen>
  );
}

/** "Gelen kutuna sor" girişi: arama çubuğu görünümünde; dokununca soru ekranı açılır. */
function AskEntry({ onPress }: { onPress: () => void }) {
  const { theme: th, t } = useK();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t('ask.title')} onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 12, marginTop: -8, borderRadius: th.radius.field, backgroundColor: th.colors.surface2, opacity: pressed ? 0.7 : 1 })}>
      <Icon name="sparkles" size={17} color={th.colors.accent} />
      <Text numberOfLines={1} style={{ flex: 1, fontSize: 17, color: th.colors.text3 }}>{t('ask.title')}</Text>
    </Pressable>
  );
}

function Today({ r, busy, retry, onOpenThread }: { r: any; busy: boolean; retry: () => void; onOpenThread?: (id: number) => void }) {
  const { t, theme: th } = useK();
  const [hidden, setHidden] = useState<number[]>([]);   // sola kaydırıp gizlenenler (yalnız bu ekranda; postaya dokunulmaz)
  const [done, setDone] = useState<number[]>([]);       // "yapıldı" işaretleri (yalnız bu ekranda)
  if (!r) return <Loading />;
  if (r.error) return <View style={{ gap: 12 }}><Note kind="bad" title={t('today.error')}>{errText(t, r.error)}</Note><Btn small label={t('retry')} onPress={retry} busy={busy} /></View>;
  if (r.empty || !r.items?.length) return <Note title={t('today.empty.t')}>{t('today.empty.d')}</Note>;
  const items: Item[] = r.items.map(norm);
  const open = (it: Item) => onOpenThread?.(it.thread_id);
  const note = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ flex: 1, color: th.colors.text3, fontSize: 13 }}>{t('ai.note')}</Text>
      {desk ? <IconButton name="undo" label={t('today.refresh')} onPress={retry} color={th.colors.text3} size={18} /> : null}
    </View>
  );
  // Yapıldı işareti bir seçim değişimi: hafif tık (İzRota Chip selectionTick).
  const toggle = (id: number) => { haptic.tick(); setDone((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id])); };
  const body = <Brief summary={r.summary} items={items.filter((x) => !hidden.includes(x.thread_id))} done={done} toggle={toggle} hide={(id) => setHidden((h) => [...h, id])} open={open} />;
  return <View style={{ gap: 24 }}>{body}{note}</View>;
}

/** AI özeti paragrafı: tek AI işareti (sparkles) + düz metin; altında küçük iş sayacı. */
function Summary({ text, left }: { text?: string; left: number }) {
  const { t, theme: th } = useK();
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ paddingTop: 4 }}><Icon name="sparkles" size={15} color={th.colors.accent} /></View>
      <View style={{ flex: 1, gap: 4 }}>
        {text ? <Text selectable style={{ color: th.colors.text, fontSize: 17, lineHeight: 24 }}>{text}</Text> : null}
        <Text accessibilityLiveRegion="polite" style={{ color: th.colors.text3, fontSize: 13 }}>{left ? t('today.todo.n', { n: left }) : t('today.todo.all')}</Text>
      </View>
    </View>
  );
}

const GROUPS = ['reply', 'important', 'info'] as const;
const time = (it: Item) => (it.date ? fmtShort(it.date) : '');

/** Üstte AI özeti + sayaç, altında boş olmayan gruplar. Satır: yapıldı işareti + avatar + ad/saat + öz (+ eylem çipi; "Bilgi için"de yok).
 *  Sola kaydırınca gizle. Yapıldı ve gizle yalnız bu ekranda tutulur; çip ve satır yalnız konuşmayı açar. */
function Brief({ summary, items, done, toggle, hide, open }: { summary?: string; items: Item[]; done: number[]; toggle: (id: number) => void; hide: (id: number) => void; open: (it: Item) => void }) {
  const { t, theme: th } = useK();
  const left = items.filter((x) => x.group !== 'info' && !done.includes(x.thread_id)).length;
  return (
    <>
      <Summary text={summary} left={left} />
      {GROUPS.map((g) => {
        const list = items.filter((x) => x.group === g);
        if (!list.length) return null;
        const act = g === 'info' ? null : t(g === 'reply' ? 'today.act.reply' : 'today.act.read');
        return (
          <View key={g} style={{ gap: 8 }}>
            <Text accessibilityRole="header" style={{ color: th.colors.text2, fontSize: 15, fontWeight: '600', paddingHorizontal: 16 }}>{t(`today.g.${g}`)}</Text>
            <View style={{ ...card(th.colors, th.radius.row), overflow: 'hidden' }}>
              {list.map((it, i) => {
                const ok = done.includes(it.thread_id);
                return (
                  <View key={it.thread_id}>
                    {i ? <View style={{ height: hair, marginLeft: act ? 92 : 68, backgroundColor: th.colors.line }} /> : null}
                    <SwipeRow enabled={touch} left={[{ color: th.colors.text3, label: t('today.hide'), remove: true, run: () => hide(it.thread_id), icon: <Icon name="eyeOff" size={22} color={th.colors.onAccent} /> }]}>
                      <Pressable accessibilityRole="button" accessibilityLabel={`${nameOf(it.from)}, ${it.text}, ${time(it)}`}
                        accessibilityActions={[{ name: 'hide', label: t('today.hide') }]} onAccessibilityAction={(e) => e.nativeEvent.actionName === 'hide' && hide(it.thread_id)}
                        onPress={() => open(it)} style={({ pressed }) => ({ flexDirection: 'row', gap: 12, paddingLeft: act ? 4 : 16, paddingRight: 16, paddingVertical: 12, backgroundColor: pressed ? th.colors.fill2 : th.colors.surface })}>
                        {act ? (
                          <Pressable accessibilityRole="checkbox" accessibilityLabel={t('today.done')} accessibilityState={{ checked: ok }} onPress={() => toggle(it.thread_id)} hitSlop={8}
                            style={{ width: 32, height: 40, alignItems: 'center', justifyContent: 'center', marginRight: -4 }}>
                            <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: ok ? 0 : 1.5, borderColor: th.colors.text3, backgroundColor: ok ? th.colors.accentFill : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                              {ok ? <Icon name="check" size={13} color={th.colors.onAccent} /> : null}
                            </View>
                          </Pressable>
                        ) : null}
                        <View style={{ flexDirection: 'row', gap: 12, flex: 1, minWidth: 0, opacity: ok ? 0.45 : 1 }}>
                          <Avatar who={it.from} size={40} />
                          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                              <Text numberOfLines={1} style={{ flex: 1, color: th.colors.text, fontSize: 16, fontWeight: '600' }}>{nameOf(it.from)}</Text>
                              <Text style={{ color: th.colors.text3, fontSize: 14, fontVariant: ['tabular-nums'] }}>{time(it)}</Text>
                            </View>
                            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
                              <Text numberOfLines={2} style={{ flex: 1, color: th.colors.text2, fontSize: 15, lineHeight: 20 }}>{it.text}</Text>
                              {act && !ok ? (
                                <View style={{ paddingHorizontal: 8, minHeight: 20, justifyContent: 'center', borderRadius: th.radius.chip, backgroundColor: th.colors.surface2 }}>
                                  <Text numberOfLines={1} maxFontSizeMultiplier={1.4} style={{ color: th.colors.text2, fontSize: 12, fontWeight: '600' }}>{act}</Text>
                                </View>
                              ) : null}
                            </View>
                          </View>
                        </View>
                      </Pressable>
                    </SwipeRow>
                  </View>
                );
              })}
            </View>
          </View>
        );
      })}
    </>
  );
}

function Ask({ onOpenThread, focus }: { onOpenThread?: (id: number) => void; focus?: boolean }) {
  const { api, t, lang, theme: th } = useK();
  const [q, setQ] = useState('');
  const [r, setR] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const question = q.trim(); if (!question) return;
    setBusy(true); setR(null);   // önceki yanıt temizlenir
    try { setR(await api.post('/api/ai/ask', { question, language: lang })); } catch (error) { setR({ error }); }
    setBusy(false);
  };
  return (
    <View style={{ gap: 12 }}>
      <Field label={t('ask.title')} value={q} onChange={setQ} placeholder={t('ask.ph')} autoFocus={focus} />
      <Btn kind="primary" label={t('ask.go')} onPress={go} busy={busy} disabled={!q.trim()} />
      {!r && !busy ? <P dim size={14}>{t('ask.hint')}</P> : null}
      {r?.error ? <Note kind="bad">{errText(t, r.error)}</Note> : null}
      {r && !r.error && r.no_results ? <Note>{t('ask.none')}</Note> : null}
      {r && !r.error && !r.no_results ? (
        <View accessibilityLiveRegion="polite" style={{ gap: 12 }}>
          <View style={{ ...card(th.colors, th.radius.row), padding: 16 }}><P>{r.answer}</P></View>
          {r.sources?.length ? (
            <Section title={t('ask.sources')}>
              {r.sources.map((s: any, i: number) => <Row key={i} label={s.subject} sub={`${s.from?.name || s.from?.email || ''} · ${day(s.date, lang)}`} chevron={!!onOpenThread} onPress={onOpenThread ? () => onOpenThread(s.thread_id) : undefined} />)}
            </Section>) : null}
          <Text style={{ color: th.colors.text3, fontSize: 13 }}>{t('ai.note')}</Text>
        </View>) : null}
    </View>
  );
}
