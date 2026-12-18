// AI araçları: "Bugün" özeti ve "Gelen kutusuna sor". Model çıktısı yalnız düz metin basılır; hiçbir şey kendiliğinden uygulanmaz.
// Bugün (Arda, 2026-12-09 "A-B karma"): AI özeti + iş sayacı, gruplar; satırda yapıldı işareti, avatar, öz, saat, eylem çipi.
import React, { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { Text } from '@kumru/ui/src/text';
import { Avatar, Icon, IconButton, Stat } from '@kumru/ui/src/ui';
import { Bar, Fade, Press, Roll, SwipeRow, haptic } from '@kumru/ui/src/motion';
import { fmtShort, nameOf } from '@kumru/ui/src/format';
import { card, radius, size, space, type } from '@kumru/ui/src/theme';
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
      style={({ pressed }) => ({ ...card(th.colors, radius.full), flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: size.hit + 4, paddingHorizontal: space.l, marginTop: -space.s, transform: [{ scale: pressed ? 0.98 : 1 }] })}>
      <Icon name="sparkles" size={17} color={th.colors.accent} />
      <Text numberOfLines={1} style={{ ...type.body, flex: 1, color: th.colors.text3 }}>{t('ask.title')}</Text>
    </Pressable>
  );
}

function Today({ r, busy, retry, onOpenThread }: { r: any; busy: boolean; retry: () => void; onOpenThread?: (id: number) => void }) {
  const { t, theme: th } = useK();
  const [hidden, setHidden] = useState<number[]>([]);   // sola kaydırıp gizlenenler (yalnız bu ekranda; postaya dokunulmaz)
  const [done, setDone] = useState<number[]>([]);       // "yapıldı" işaretleri (yalnız bu ekranda)
  if (!r) return <Loading />;
  if (r.error) return <View style={{ gap: space.m }}><Note kind="bad" title={t('today.error')}>{errText(t, r.error)}</Note><Btn small label={t('retry')} onPress={retry} busy={busy} /></View>;
  if (r.empty || !r.items?.length) return <Note title={t('today.empty.t')}>{t('today.empty.d')}</Note>;
  const items: Item[] = r.items.map(norm);
  const open = (it: Item) => onOpenThread?.(it.thread_id);
  const note = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
      <Text style={{ ...type.foot, flex: 1, color: th.colors.text3 }}>{t('ai.note')}</Text>
      {desk ? <IconButton name="undo" label={t('today.refresh')} onPress={retry} color={th.colors.text3} size={18} /> : null}
    </View>
  );
  // Yapıldı: işin sonucu (success); geri almak seçim değişimi (tık).
  const toggle = (id: number) => { if (done.includes(id)) haptic.tick(); else haptic.success(); setDone((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id])); };
  const body = <Brief summary={r.summary} items={items.filter((x) => !hidden.includes(x.thread_id))} done={done} toggle={toggle} hide={(id) => setHidden((h) => [...h, id])} open={open} />;
  return <View style={{ gap: space.xl }}>{body}{note}</View>;
}

/** Iconly "Today's tasks": büyük kalın sayı (yapılan) + soluk birim, kalın çubuk (aynı oran), tek kısa cümle (kalan iş).
 *  Her sayı bir kez görünür; AI özeti kartın altında düz metin. */
function Summary({ text, left, total }: { text?: string; left: number; total: number }) {
  const { t, theme: th, lang } = useK();
  const c = th.colors, done = total - left, p = total ? done / total : 1;
  const date = new Date().toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <View style={{ gap: space.m }}>
      <View style={{ ...card(c, radius.card), padding: space.edge, gap: space.m }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
          <Text style={{ ...type.sub, flex: 1, color: c.text3, textTransform: 'capitalize' }}>{date}</Text>
          <Icon name="sparkles" size={18} color={c.accent} />
        </View>
        <View accessibilityLiveRegion="polite" style={{ gap: space.xs }}>
          <Stat big n={done} unit={t('today.done.unit')} label={`${done} / ${total} ${t('today.done.unit')}`} />
        </View>
        {/* İz koyuda bir kademe açık (fill2), dolgu siyah/açık mürekkep. */}
        <View accessibilityElementsHidden style={{ height: 10, borderRadius: 5, backgroundColor: c.fill2, overflow: 'hidden' }}>
          <Bar p={p} style={{ height: '100%', borderRadius: 5, backgroundColor: c.ink }} />
        </View>
        <Text style={{ ...type.headline, color: c.text }}>{left ? t('today.todo.n', { n: left }) : t('today.todo.all')}</Text>
      </View>
      {text ? <Text selectable style={{ ...type.sub, color: c.text2, paddingHorizontal: space.xs }}>{text}</Text> : null}
    </View>
  );
}

const GROUPS = ['reply', 'important', 'info'] as const;
const time = (it: Item) => (it.date ? fmtShort(it.date) : '');

/** Üstte AI özeti + sayaç, altında boş olmayan gruplar. Satır: yapıldı işareti + avatar + ad/saat + öz (+ eylem çipi; "Bilgi için"de yok).
 *  Sola kaydırınca gizle. Yapıldı ve gizle yalnız bu ekranda tutulur; çip ve satır yalnız konuşmayı açar. */
function Brief({ summary, items, done, toggle, hide, open }: { summary?: string; items: Item[]; done: number[]; toggle: (id: number) => void; hide: (id: number) => void; open: (it: Item) => void }) {
  const { t, theme: th } = useK();
  const todo = items.filter((x) => x.group !== 'info'), left = todo.filter((x) => !done.includes(x.thread_id)).length;
  return (
    <>
      <Summary text={summary} left={left} total={todo.length} />
      {GROUPS.map((g) => {
        const list = items.filter((x) => x.group === g);
        if (!list.length) return null;
        const act = g === 'info' ? null : t(g === 'reply' ? 'today.act.reply' : 'today.act.read');
        return (
          <View key={g} style={{ gap: space.s }}>
            {/* Bölüm: kalın başlık + soluk sayı rozeti (Pano Bolum); her iş kendi kartında. */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.xs }}>
              <Text accessibilityRole="header" style={{ ...type.title3, color: th.colors.text }}>{t(`today.g.${g}`)}</Text>
              <View style={{ minWidth: 26, height: 24, paddingHorizontal: space.s, borderRadius: radius.chip, ...card(th.colors, radius.chip), boxShadow: 'none', alignItems: 'center', justifyContent: 'center' }}>
                <Roll value={list.length} style={{ ...type.label, color: th.colors.text3, fontVariant: ['tabular-nums'] }} />
              </View>
            </View>
            <View style={{ gap: space.s }}>
              {list.map((it) => {
                const ok = done.includes(it.thread_id);
                return (
                  // Dışta gölge, içte kırpma, kart yüzeyi basılan parçada (basınca bütün kart 0.97 küçülür; MailList Row gibi).
                  <View key={it.thread_id} style={{ borderRadius: radius.card, boxShadow: th.colors.shadow } as never}>
                  <View style={{ borderRadius: radius.card, overflow: 'hidden', borderCurve: 'continuous' }}>
                    <SwipeRow enabled={touch} left={[{ color: th.colors.text3, label: t('today.hide'), remove: true, run: () => hide(it.thread_id), icon: <Icon name="eyeOff" size={22} color={th.colors.onAccent} /> }]}>
                      <Press accessibilityRole="button" accessibilityLabel={`${nameOf(it.from)}, ${it.text}, ${time(it)}`}
                        accessibilityActions={[{ name: 'hide', label: t('today.hide') }]} onAccessibilityAction={(e) => e.nativeEvent.actionName === 'hide' && hide(it.thread_id)}
                        onPress={() => open(it)} style={{ ...card(th.colors, radius.card), boxShadow: 'none', flexDirection: 'row', gap: space.m, paddingLeft: act ? space.xs : space.l, paddingRight: space.l, paddingVertical: space.m } as never}>
                        {act ? (
                          <Pressable accessibilityRole="checkbox" accessibilityLabel={t('today.done')} accessibilityState={{ checked: ok }} onPress={() => toggle(it.thread_id)} hitSlop={8}
                            style={{ width: size.hit, height: size.hit, alignItems: 'center', justifyContent: 'center', marginRight: -space.s, marginLeft: -space.xs }}>   {/* 44 pt dokunma alanı */}
                            <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: ok ? 0 : 1.5, borderColor: th.colors.lineStrong, backgroundColor: ok ? th.colors.ink : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                              {ok ? <Icon name="check" size={14} color={th.colors.onInk} /> : null}
                            </View>
                          </Pressable>
                        ) : null}
                        {/* Yapıldı: satır üstü çizilir ve solar (telefonda yumuşak). */}
                        <Fade to={ok ? 0.45 : 1} style={{ flexDirection: 'row', gap: space.m, flex: 1, minWidth: 0 }}>
                          <Avatar who={it.from} size={size.iconS + 8} />
                          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                              <Text numberOfLines={1} style={{ ...type.headline, flex: 1, color: th.colors.text, textDecorationLine: ok ? 'line-through' : 'none' }}>{nameOf(it.from)}</Text>
                              <Text style={{ ...type.foot, color: th.colors.text3, fontVariant: ['tabular-nums'] }}>{time(it)}</Text>
                            </View>
                            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.s }}>
                              <Text numberOfLines={2} style={{ ...type.sub, flex: 1, color: th.colors.text2, textDecorationLine: ok ? 'line-through' : 'none' }}>{it.text}</Text>
                              {act && !ok ? (
                                <View style={{ paddingHorizontal: space.s, minHeight: 22, justifyContent: 'center', borderRadius: radius.chip, backgroundColor: g === 'reply' ? th.colors.warnSoft : th.colors.surface2 }}>
                                  <Text numberOfLines={1} maxFontSizeMultiplier={1.4} style={{ ...type.label, color: g === 'reply' ? th.colors.warn : th.colors.text2 }}>{act}</Text>
                                </View>
                              ) : null}
                            </View>
                          </View>
                        </Fade>
                      </Press>
                    </SwipeRow>
                  </View>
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
    <View style={{ gap: space.m }}>
      <Field label={t('ask.title')} value={q} onChange={setQ} placeholder={t('ask.ph')} autoFocus={focus} />
      <Btn kind="primary" label={t('ask.go')} onPress={go} busy={busy} disabled={!q.trim()} />
      {!r && !busy ? <P dim size={14}>{t('ask.hint')}</P> : null}
      {r?.error ? <Note kind="bad">{errText(t, r.error)}</Note> : null}
      {r && !r.error && r.no_results ? <Note>{t('ask.none')}</Note> : null}
      {r && !r.error && !r.no_results ? (
        <View accessibilityLiveRegion="polite" style={{ gap: space.m }}>
          <View style={{ ...card(th.colors, radius.card), padding: space.edge }}><P>{r.answer}</P></View>
          {r.sources?.length ? (
            <Section title={t('ask.sources')}>
              {r.sources.map((s: any, i: number) => <Row key={i} label={s.subject} sub={`${s.from?.name || s.from?.email || ''} · ${day(s.date, lang)}`} chevron={!!onOpenThread} onPress={onOpenThread ? () => onOpenThread(s.thread_id) : undefined} />)}
            </Section>) : null}
          <Text style={{ ...type.foot, color: th.colors.text3 }}>{t('ai.note')}</Text>
        </View>) : null}
    </View>
  );
}
