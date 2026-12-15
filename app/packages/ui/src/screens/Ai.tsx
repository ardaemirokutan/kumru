// AI'nın görünür yüzü: tek işaret (sparkles simgesi + vurgu rengi), iskelet, açık hata, "AI'yı aç" çağrısı ve önbellekli çağrılar.
// Model çıktısı yalnız <Text> ile düz metin basılır (CLAUDE.md). Hiçbir bileşen gönderme/silme/taşıma yapmaz.
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../text';
import { t, errText, lang } from '../i18n';
import { useTheme, card, radius, size, space, type } from '../theme';
import { Button, Icon, IconDot, Stat } from '../ui';
import { fmtShort, nameOf } from '../format';
import { detectLang } from '../detect';
import type { AiAnswer, AiSource, AiSummary, AiToday, KumruClient, Message, Thread } from '../api';

/** Uygulamanın bildiği AI durumu: on=null henüz bilinmiyor (durum okunamadı), false kapalı. */
/** provider/local: GET /api/ai/status; konuşmada "AI: ... gönderildi" bilgisi için. */
export type AiState = { on: boolean | null; f: Record<string, boolean | undefined>; setup: () => void; provider?: string | null; local?: boolean };

const PROVIDER: Record<string, string> = { anthropic: 'Anthropic', openrouter: 'OpenRouter', openai: 'OpenAI' };
/** Gizlilik: AI'nın postayı nereye götürdüğü (kullanıcı istediğinde, yalnız sonuç geldiyse gösterilir). */
export function AiSent({ ai }: { ai: AiState }) {
  const { c } = useTheme();
  const p = ai.provider ? PROVIDER[ai.provider] : null;
  const text = ai.local ? t('ai.sent.local') : ai.provider === 'mock' ? t('ai.sent.demo') : p ? t('ai.sent', { p }) : t('ai.sent.any');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Icon name="shield" size={13} color={c.text3} />
      <Text style={{ ...type.foot, flex: 1, color: c.text3 }}>{text}</Text>
    </View>
  );
}

// Önbellek: aynı istek (Bugün, özet, öneri) her açılışta yeniden ücretlendirilmesin. Hata önbellekte kalmaz.
// Anahtar istemciye (motor adresi + oturum) bağlıdır: başka sunucu/hesap eski yanıtı görmez.
const cache = new Map<string, { at: number; p: Promise<unknown> }>();
const ids = new WeakMap<object, number>();
let nextId = 0;
const scoped = (scope: object | undefined, key: string) => { if (!scope) return key; if (!ids.has(scope)) ids.set(scope, ++nextId); return `${ids.get(scope)}|${key}`; };
export function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>, scope?: object): Promise<T> {
  key = scoped(scope, key);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.p as Promise<T>;
  const p = fn();
  cache.set(key, { at: Date.now(), p });
  p.catch(() => { if (cache.get(key)?.p === p) cache.delete(key); });
  return p;
}
export const forget = (key: string, scope?: object) => { cache.delete(scoped(scope, key)); };
export const forgetAll = () => cache.clear();   // sınamalar arasında
export const HOUR = 3600e3;

/** Bir AI çağrısının durumu. key null ise çağrı yapılmaz (kullanıcı istemedi / AI kapalı). */
export function useAi<T>(key: string | null, ttlMs: number, fn: () => Promise<T>, scope?: object) {
  const [st, set] = useState<{ key: string | null; data?: T; error?: Error }>({ key: null });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!key) return;
    let live = true;
    set({ key });
    cached(key, ttlMs, fn, scope).then((data) => live && set({ key, data }), (error) => live && set({ key, error }));
    return () => { live = false; };
  }, [key, n]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cur = st.key === key ? st : { key };
  return { ...cur, loading: !!key && !cur.data && !cur.error, retry: () => { if (key) forget(key, scope); setN((x) => x + 1); } };
}

/** Tek AI işareti: AI'nın ürettiği ya da çıkardığı her şeyin yanında aynı simge, aynı renk. */
export function AiMark({ size = 15, label }: { size?: number; label?: string }) {
  const { c } = useTheme();
  return (
    <View accessibilityLabel={t('ai.mark')} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Icon name="sparkles" size={size} color={c.accent} />
      {label ? <Text style={{ ...type.foot, fontWeight: '600', color: c.accent }}>{label}</Text> : null}
    </View>
  );
}

/** Yüklenirken iskelet satırları (hareketsiz: sık açılan ekranda animasyon yok). */
export function Skeleton({ lines = 2 }: { lines?: number }) {
  const { c } = useTheme();
  return (
    <View accessibilityLabel={t('loading')} accessibilityLiveRegion="polite" style={{ gap: space.s, paddingVertical: space.xs }}>
      {Array.from({ length: lines }, (_, i) => <View key={i} style={{ height: 12, borderRadius: 6, width: i === lines - 1 ? '62%' : '100%', backgroundColor: c.track }} />)}
    </View>
  );
}

// Ayarla düzelecek hatalar: anahtar, model, sağlayıcı ayarı, bütçe, kapalı özellik.
const FIXABLE = new Set(['ai_auth', 'ai_model_not_found', 'ai_config', 'ai_key_required', 'ai_not_configured', 'ai_feature_disabled', 'ai_budget_exceeded']);
/** Açık hata: ne olduğunu söyler, yeniden dene + gerekirse AI ayarlarına götürür (sessiz başarısızlık yok). */
export function AiError({ error, retry, setup }: { error: Error & { code?: string }; retry?: () => void; setup?: () => void }) {
  const { c } = useTheme();
  const fix = !!setup && FIXABLE.has(error.code || '');
  return (
    <View accessibilityRole="alert" style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
        <Icon name="alert" size={16} color={c.danger} />
        <Text style={{ ...type.body, flex: 1, color: c.danger }}>{errText(error)}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, paddingLeft: 24 }}>
        {retry && error.code !== 'ai_budget_exceeded' ? <Link text={t('retry')} onPress={retry} /> : null}
        {fix ? <Link text={t('ai.settings')} onPress={setup!} /> : null}
      </View>
    </View>
  );
}

function Link({ text, onPress }: { text: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={12} style={{ minHeight: 32, justifyContent: 'center' }}>
      <Text style={{ ...type.body, fontWeight: '600', color: c.accent }}>{text}</Text>
    </Pressable>
  );
}

/** AI kapalıyken yerinde çağrı: ne kazanılacağını söyler, Ayarlar > Yapay zekâ'ya götürür. */
export function AiSetup({ text, setup, onDismiss }: { text: string; setup: () => void; onDismiss?: () => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: space.m, alignItems: 'flex-start' }}>
      <IconDot name="sparkles" size={size.icon} color={c.accent} bg={c.accentSoft} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ ...type.title3, color: c.text }}>{t('ai.setup.t')}</Text>
        <Text style={{ ...type.body, color: c.text2 }}>{text}</Text>
        <View style={{ alignSelf: 'flex-start', marginTop: space.s }}><Button small label={t('ai.setup.go')} onPress={setup} /></View>
      </View>
      {onDismiss ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t('close')} onPress={onDismiss} hitSlop={12} style={{ minWidth: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="close" size={16} color={c.text3} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Liste/konuşma içinde AI bölümü zemini (tek katman; içinde kart yok). */
export function AiPanel({ children, onPress, label }: { children: React.ReactNode; onPress?: () => void; label?: string }) {
  const { c } = useTheme();
  const style = { ...card(c, radius.card), marginHorizontal: space.l, marginBottom: space.m, padding: space.edge, gap: space.s };
  return onPress
    ? <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [style, { transform: [{ scale: pressed ? 0.98 : 1 }] }]}>{children}</Pressable>
    : <View style={style}>{children}</View>;
}

let setupHidden = false;   // "AI'yı aç" kartı kapatılınca bu oturumda yeniden çıkmaz
const dayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

/** Gelen Kutusu üstündeki "Bugün" satırı: AI açıksa kendiliğinden (saatte en çok bir kez) üretilir; dokununca Bugün ekranı. */
export function TodayCard({ client, ai, onOpen, refresh }: { client: KumruClient; ai: AiState; onOpen: () => void; refresh: number }) {
  const { c } = useTheme();
  const [hide, setHide] = useState(setupHidden);
  const on = ai.on === true && !!ai.f.today;
  const key = on ? `today:${lang()}:${dayKey()}` : null;
  const r = useAi<AiToday>(key, HOUR, () => client.aiToday(), client);
  useEffect(() => { if (refresh && key) r.retry(); }, [refresh]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (ai.on === false) {
    if (hide) return null;
    return <AiPanel><AiSetup text={t('ai.setup.d')} setup={ai.setup} onDismiss={() => { setupHidden = true; setHide(true); }} /></AiPanel>;
  }
  if (!on) return null;
  if (r.error) return <View style={{ marginHorizontal: space.l, marginBottom: space.m }}><AiError error={r.error} retry={r.retry} setup={ai.setup} /></View>;
  const items = r.data?.items || [];
  const w = items.filter((x) => x.kind === 'waiting').length, i = items.length - w;
  const line = r.loading ? t('today.line.loading')
    : w && i ? t('today.line.both', { i, w }) : w ? t('today.line.w', { w }) : i ? t('today.line.i', { i }) : t('today.line.none');
  const press = r.data ? onOpen : undefined;
  // Iconly "Today's tasks": büyük kalın sayı + soluk birim, altında tek soluk cümle; dokununca Bugün ekranı.
  const n = w || i;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${t('box.today')}: ${line}`} onPress={press}
      style={({ pressed }) => [card(c, radius.card), { marginHorizontal: space.l, marginBottom: space.m, padding: space.edge, gap: space.s, transform: [{ scale: pressed ? 0.98 : 1 }] }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
        <IconDot name="sparkles" size={size.iconS + 4} color={c.accent} bg={c.accentSoft} />
        <Text style={{ ...type.headline, flex: 1, color: c.text }}>{t('box.today')}</Text>
        {r.data ? <Icon name="right" size={16} color={c.text3} /> : null}
      </View>
      {r.loading ? <Skeleton lines={2} /> : n ? <Stat n={n} unit={t(w ? 'unit.reply' : 'unit.important')} label={line} /> : null}
      {/* Tek sayıda cümle sayıyı tekrarlar; yalnız iki tür (önemli + yanıt) varsa ya da hiç yoksa yazılır. */}
      {r.loading || (n && !(w && i)) ? null : <Text numberOfLines={2} style={{ ...type.sub, color: c.text3 }}>{line}</Text>}
    </Pressable>
  );
}

/** Konuşmanın AI eylemleri: özet (otomatik özet açıksa kendiliğinden), yanıt öner, çevir, sor. Menü (üst çubuk UIMenu ve "Yapay zekâ"
 *  düğmesinin sayfası) ile içerikteki kartlar aynı durumu paylaşır. */
export type AiAct = { key: string; label: string; run: () => void };
export function useThreadAi(messages: Message[] | undefined, ai: AiState | undefined, onSuggest?: () => void, onAsk?: () => void, auto?: boolean) {
  const [asked, setWant] = useState(false);
  const [tr, setTr] = useState(false);
  // Kendiliğinden yalnız motorun auto_summary bayrağıyla (ayarlarda otomatik özet açık + okul postası); yoksa yalnız "Özetle" ile.
  const want = asked || !!auto;
  // Son postanın dili arayüz dilinden farklıysa çeviri şeridi çıkar (yalnız kestirim; emin değilse null).
  const last = messages?.[messages.length - 1];
  const foreign = useMemo(() => { const l = last ? detectLang(last.text) : null; return l && l !== lang() ? l : null; }, [last?.id, last?.text]);   // eslint-disable-line react-hooks/exhaustive-deps
  const on = ai?.on === true, f = ai?.f || {};
  const acts: AiAct[] = !on || !messages?.length ? [] : [
    ...(f.summary && !want ? [{ key: 'sum', label: t('ai.summarize'), run: () => setWant(true) }] : []),
    ...(f.draft && onSuggest ? [{ key: 'sug', label: t('ai.suggest.do'), run: onSuggest }] : []),
    // Yabancı postada çeviri şeritte durur (çubukta ikinci "Çevir" olmasın).
    ...(f.translate && !tr && !foreign ? [{ key: 'tr', label: t('tr.show'), run: () => setTr(true) }] : []),
    ...(f.ask && onAsk ? [{ key: 'ask', label: t('ask.title'), run: onAsk }] : []),
  ];
  return { want, tr, setTr, acts, foreign };
}

/** Konuşma üstü: katlanabilir özet kartı, çeviri kartı ve AI çubuğu (birincil "Özetle" + tek "Yapay zekâ" menü düğmesi). */
export function ThreadAi({ client, th, messages, ai, state, onMenu, onQuote }: { client: KumruClient; th: Thread; messages: Message[]; ai: AiState; state: ReturnType<typeof useThreadAi>; onMenu?: () => void;
  /** Dayanak işaretine dokununca: ilgili posta açılır, alıntı vurgulanıp ona kaydırılır. */
  onQuote?: (s: AiSource) => void }) {
  const { c } = useTheme();
  const last = messages[messages.length - 1];
  const { want, tr, setTr, acts, foreign } = state;
  const [open, setOpen] = useState(true);
  const sumOn = ai.on === true && !!ai.f.summary, trOn = ai.on === true && !!ai.f.translate && !!last;
  const sum = useAi<AiSummary>(sumOn && want ? `sum:${lang()}:${th.id}:${last?.id}` : null, 24 * HOUR, () => client.aiSummary(th.id), client);
  // Bir kez istenen çeviri, "Orijinali göster" ile gizlenince de önbellekte kalır: yeniden göstermek ücretsiz ve anında.
  const [trAsked, setTrAsked] = useState(false);
  useEffect(() => { if (tr) setTrAsked(true); }, [tr]);
  const trR = useAi<{ text: string; truncated: boolean }>(trOn && (tr || trAsked) ? `tr:${lang()}:${last.id}` : null, 24 * HOUR, () => client.aiTranslate(last.id), client);
  // Boş çeviri sessiz başarısızlık sayılmaz: açık hata + yeniden dene.
  const trErr = trR.error || (trR.data && !trR.data.text?.trim() ? Object.assign(new Error(t('err.tr_empty')), { code: 'tr_empty' }) : null);
  const langName = foreign ? t(`lang.${foreign}`, null, foreign) : '';
  if (ai.on === false) return <View style={{ marginHorizontal: -16 }}><AiPanel><AiSetup text={t('ai.setup.thread')} setup={ai.setup} /></AiPanel></View>;
  if (!sumOn && !trOn && !acts.length) return null;
  // İnce şerit: "Bu posta İngilizce · Çevir"; çevrilince "Çevrildi (İngilizce) · Orijinali göster".
  const strip = trOn && foreign ? (
    <View style={{ ...card(c, radius.full), flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', alignContent: 'center', columnGap: space.s, minHeight: size.hit, paddingHorizontal: space.l }}>
      <Icon name="globe" size={16} color={c.text2} />
      <Text style={{ ...type.body, flexShrink: 1, color: c.text2 }}>{t(tr ? 'tr.done' : 'tr.strip', { lang: langName })}</Text>
      <Text style={{ ...type.body, color: c.text3 }}>{'·'}</Text>
      <Link text={tr ? t('tr.orig') : trR.data?.text?.trim() ? t('tr.again') : t('tr.show')} onPress={() => setTr(!tr)} />
    </View>
  ) : null;
  const primary = acts.find((a) => a.key === 'sum');
  const btn = (key: string, label: string, onPress: () => void, filled?: boolean, chevron?: boolean) => (
    <Pressable key={key} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [filled ? { backgroundColor: c.ink } : card(c, radius.full),
      { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: size.hit, paddingHorizontal: space.l, borderRadius: radius.full, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
      <Icon name="sparkles" size={16} color={filled ? c.onInk : c.accent} />
      <Text style={{ ...type.sub, fontWeight: '600', color: filled ? c.onInk : c.text }}>{label}</Text>
      {chevron ? <Icon name="down" size={14} color={c.text3} /> : null}
    </Pressable>
  );
  return (
    <View style={{ gap: space.s, marginTop: space.xs, marginBottom: space.xs }}>
      {strip}
      {sumOn && want ? (
        <View style={{ ...card(c, radius.card), padding: space.l, gap: space.s }}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((o) => !o)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 }}>
            <AiMark size={16} />
            <Text accessibilityRole="header" style={{ ...type.title3, flex: 1, color: c.text }}>{t('ai.summary')}</Text>
            <Icon name={open ? 'down' : 'right'} size={16} color={c.text3} />
          </Pressable>
          {!open ? null : sum.loading ? <Skeleton lines={3} /> : sum.error ? <AiError error={sum.error} retry={sum.retry} setup={ai.setup} /> : sum.data ? (
            <View style={{ gap: 6 }} accessibilityLiveRegion="polite">
              {/* v0.6: motor dayanak (sources) veriyorsa dayanağı olmayan madde gösterilmez; her maddenin yanında numaralı dayanak işareti. */}
              {sourced(sum.data).map(({ p, s }, i) => (
                <View key={i} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                  <Text style={{ ...type.body, color: c.text3 }}>{'•'}</Text>
                  <Text selectable style={{ ...type.body, flex: 1, color: c.text }}>{p}</Text>
                  {s && onQuote ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={`${t('ai.src')} ${i + 1}`} onPress={() => onQuote(s)} hitSlop={12}
                      style={({ pressed }) => ({ width: 22, height: 22, marginTop: 0, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? c.fill2 : c.accentSoft })}>
                      <Text style={{ ...type.label, fontWeight: '700', color: c.accent, fontVariant: ['tabular-nums'] }}>{i + 1}</Text>
                    </Pressable>
                  ) : null}
                </View>
              ))}
              {sum.data.sources && !sourced(sum.data).length ? <Text style={{ ...type.body, color: c.text2 }}>{t('ai.src.none')}</Text> : null}
              {sum.data.asked_of_you ? (
                <Text selectable style={{ ...type.body, color: c.text }}><Text style={{ fontWeight: '700', color: c.warn }}>{t('ai.asked')} </Text>{sum.data.asked_of_you}</Text>
              ) : null}
              {sum.data.truncated ? <Text style={{ ...type.foot, color: c.text3 }}>{t('ai.summary.truncated')}</Text> : null}
              <Text style={{ ...type.foot, color: c.text3 }}>{t('ai.note')}</Text>
              <AiSent ai={ai} />
            </View>
          ) : null}
        </View>
      ) : null}
      {tr ? (
        <View style={{ ...card(c, radius.card), padding: space.l, gap: space.s }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32 }}>
            <AiMark size={16} />
            <Text accessibilityRole="header" style={{ ...type.title3, flex: 1, color: c.text }}>{t('tr.title')}</Text>
            <Link text={t('close')} onPress={() => setTr(false)} />
          </View>
          {trR.loading ? <Skeleton lines={4} /> : trErr ? <AiError error={trErr} retry={trR.retry} setup={ai.setup} /> : trR.data ? (
            <View style={{ gap: 6 }}>
              <Text selectable style={{ ...type.body, color: c.text }}>{trR.data.text}</Text>
              {trR.data.truncated ? <Text style={{ ...type.foot, color: c.text3 }}>{t('tr.truncated')}</Text> : null}
              <Text style={{ ...type.foot, color: c.text3 }}>{t('ai.note')}</Text>
              <AiSent ai={ai} />
            </View>
          ) : null}
        </View>
      ) : null}
      {/* AI çubuğu: birincil "Özetle" (tek dokunuş, kart yukarıda açılır) + tek "Yapay zekâ" düğmesi (tüm AI eylemleri menüde). */}
      {acts.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
          {primary ? btn('sum', primary.label, primary.run, true) : null}
          {onMenu ? (acts.length ? btn('menu', t('ai.mark'), onMenu, false, true) : null)
            : acts.filter((x) => x !== primary).map((x) => btn(x.key, x.label, x.run))}
        </View>
      ) : null}
    </View>
  );
}

/** Özet maddeleri dayanaklarıyla. sources yoksa (eski motor) hepsi dayanaksız gösterilir; varsa dayanağı olmayan madde düşer. */
export function sourced(d: AiSummary): { p: string; s?: AiSource }[] {
  const all = d.points.map((p, i) => ({ p, s: d.sources?.find((x) => x.point === i + 1) }));
  return d.sources ? all.filter((x) => x.s) : all;
}

/** Arama sekmesinin başı: "Gelen kutuna sor" (doğal dil sorusu). Kaynaklara dokununca konuşma açılır. */
export function AskBox({ client, q, ai, onOpenThread }: { client: KumruClient; q: string; ai: AiState; onOpenThread: (id: number) => void }) {
  const { c } = useTheme();
  const [asked, setAsked] = useState<string | null>(null);
  const on = ai.on === true && !!ai.f.ask;
  const r = useAi<AiAnswer>(on && asked ? `ask:${lang()}:${asked}` : null, HOUR, () => client.aiAsk(asked!), client);
  if (ai.on === false) return <AiPanel><AiSetup text={t('ai.setup.ask')} setup={ai.setup} /></AiPanel>;
  if (!on) return null;
  const question = q.trim();
  const head = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <AiMark size={17} />
      <Text accessibilityRole="header" style={{ ...type.title3, color: c.text }}>{t('ask.title')}</Text>
    </View>
  );
  if (asked && asked === question) {
    return (
      <AiPanel>
        {head}
        {r.loading ? <Skeleton lines={3} /> : r.error ? <AiError error={r.error} retry={r.retry} setup={ai.setup} />
          : r.data?.no_results || (r.data && !r.data.answer) ? <Text style={{ ...type.body, color: c.text2 }}>{t('ask.none')}</Text>
          : r.data ? (
            <View style={{ gap: 8 }} accessibilityLiveRegion="polite">
              <Text selectable style={{ ...type.body, color: c.text }}>{r.data.answer}</Text>
              {r.data.sources.length ? <Text style={{ ...type.foot, fontWeight: '600', color: c.text3 }}>{t('ask.sources')}</Text> : null}
              {r.data.sources.map((s) => (
                <Pressable key={s.message_id} accessibilityRole="button" onPress={() => onOpenThread(s.thread_id)} style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
                  <Text numberOfLines={1} style={{ ...type.body, color: c.accent }}>{s.subject || t('nosubject')}</Text>
                  <Text numberOfLines={1} style={{ ...type.foot, color: c.text3 }}>{nameOf(s.from)} · {fmtShort(s.date)}</Text>
                </Pressable>
              ))}
              <Text style={{ ...type.foot, color: c.text3 }}>{t('ai.note')}</Text>
            </View>
          ) : null}
      </AiPanel>
    );
  }
  return (
    <AiPanel onPress={question ? () => setAsked(question) : undefined} label={question ? t('ask.q', { q: question }) : undefined}>
      {head}
      {question
        ? <Text numberOfLines={2} style={{ ...type.body, fontWeight: '600', color: c.accent }}>{t('ask.q', { q: question })}</Text>
        : <Text style={{ ...type.body, color: c.text2 }}>{t('ask.empty')}</Text>}
    </AiPanel>
  );
}
