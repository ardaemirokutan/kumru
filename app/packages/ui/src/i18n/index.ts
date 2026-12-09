// Çeviri: web/js/i18n.js ile aynı davranış (sözlük strings.ts'te, birebir kopya).
import { D as WEB } from './strings';

// Yalnız yerel uygulamada olan metinler (web'de karşılığı yok).
const D: Record<string, [string, string]> = {
  ...WEB,
  // Telefonda adımlar şifre kutusunun yanında değil üstünde durur (web yan yana gösterir).
  'wiz.password.h': ['Normal şifreniz değil; yukarıdaki adımlarla aldığınız özel şifre.', 'Not your normal password; the special one from the steps above.'],
  // AI'nın görünür yüzü (telefon/masaüstü uygulaması).
  'ai.mark': ['Yapay zekâ', 'AI'],
  'ai.setup.t': ['Yapay zekâyı aç', 'Turn on AI'],
  'ai.setup.d': ['Günün özeti, uzun postalarda özet, yanıt önerileri ve "Gelen kutuna sor" için bir sağlayıcı seç.', 'Pick a provider for a daily summary, summaries of long mail, reply suggestions and "Ask your inbox".'],
  'ai.setup.go': ['Ayarla', 'Set up'],
  'ai.setup.thread': ['Özet, çeviri ve yanıt önerileri için yapay zekâyı aç', 'Turn on AI for summaries, translation and reply suggestions'],
  'ai.setup.compose': ['Yazdığını düzeltmek, kısaltmak ya da tonunu değiştirmek için yapay zekâyı aç.', 'Turn on AI to fix, shorten or change the tone of what you write.'],
  'ai.setup.ask': ['Postalarına düz cümleyle soru sormak için yapay zekâyı aç.', 'Turn on AI to ask your mail questions in plain words.'],
  'ai.settings': ['Yapay zekâ ayarları', 'AI settings'],
  'err.ai_budget_exceeded': ['Bu ayın yapay zekâ harcama sınırı doldu; AI özellikleri ay başında yeniden açılır.', "This month's AI spending limit is reached; AI features resume next month."],
  'today.line.both': ['{i} önemli, {w} yanıt bekliyor', '{i} important, {w} waiting on you'],
  'today.line.i': ['{i} önemli', '{i} important'],
  'today.line.w': ['{w} yanıt bekliyor', '{w} waiting on you'],
  'today.line.none': ['bugün sakin', 'quiet today'],
  'today.line.loading': ['hazırlanıyor…', 'preparing…'],
  'ask.q': ['Sor: "{q}"', 'Ask: "{q}"'],
  'ask.empty': ['Yukarıdaki kutuya bir soru yaz; ör. "Elektrik faturası ne kadar?"', 'Type a question above, e.g. "How much is the electricity bill?"'],
  'ai.suggest': ['Yanıt önerileri', 'Suggested replies'],
  'rw.ai': ['Yapay zekâ ile düzelt', 'Improve with AI'],
  'tr.show': ['Çevir', 'Translate'],
  'ai.suggest.do': ['Yanıt öner', 'Suggest reply'],
  'ask.go.short': ['Sor', 'Ask'],
  'set.ai.h': ['Özet, yanıt önerisi, çeviri ve "Gelen kutuna sor".', 'Summaries, reply suggestions, translation and "Ask your inbox".'],
  'set.advanced': ['Gelişmiş', 'Advanced'],
  // Bugün sekmesi.
  'today.g.reply': ['Yanıtlaman gerekenler', 'Needs your reply'], 'today.g.important': ['Önemli', 'Important'], 'today.g.info': ['Bilgi için', 'For your information'],
  'today.hide': ['Gizle', 'Hide'], 'today.done': ['Yapıldı', 'Done'],
  'today.act.reply': ['Yanıtla', 'Reply'], 'today.act.read': ['Oku', 'Read'],
  'today.todo.n': ['Bugün {n} iş var', '{n} things for today'],
  'today.todo.all': ['Hepsi tamam', 'All done'],
  // Çeviri şeridi (dil istemcide kestirilir).
  'tr.strip': ['Bu posta {lang}', 'This message is in {lang}'], 'tr.done': ['Çevrildi ({lang})', 'Translated ({lang})'],
  'tr.orig': ['Orijinali göster', 'Show original'], 'tr.again': ['Çeviriyi göster', 'Show translation'],
  'err.tr_empty': ['Çeviri boş döndü; model bir şey yazmadı.', 'The translation came back empty; the model wrote nothing.'],
  'lang.en': ['İngilizce', 'English'], 'lang.tr': ['Türkçe', 'Turkish'], 'lang.de': ['Almanca', 'German'], 'lang.fr': ['Fransızca', 'French'],
  'lang.es': ['İspanyolca', 'Spanish'], 'lang.it': ['İtalyanca', 'Italian'], 'lang.nl': ['Felemenkçe', 'Dutch'], 'lang.pt': ['Portekizce', 'Portuguese'],
  'lang.ru': ['Rusça', 'Russian'], 'lang.ar': ['Arapça', 'Arabic'], 'lang.ja': ['Japonca', 'Japanese'], 'lang.zh': ['Çince', 'Chinese'],
  // Gizlilik: AI'ya ne gitti.
  'ai.sent': ['AI: bu posta {p} sunucusuna gönderildi', 'AI: this message was sent to {p}'],
  'ai.sent.any': ['AI: bu posta seçtiğin sağlayıcıya gönderildi', 'AI: this message was sent to your chosen provider'],
  'ai.sent.local': ['AI: bu cihazdaki modelde işlendi, dışarı gitmedi', 'AI: handled by the model on this device; nothing left it'],
  'ai.sent.demo': ['AI: demo modeli, posta hiçbir yere gönderilmedi', 'AI: demo model; the message was not sent anywhere'],
  'ai.where': ['Postaların yalnız açtığın AI özellikleri için ve yalnız seçtiğin sağlayıcıya gider. Reklam ve izleme yok.', 'Your mail goes only to the provider you pick, and only for the AI features you turn on. No ads, no tracking.'],
  // Klavye kısayolları (iPad / masaüstü).
  'help.h': ['Donanım klavyesiyle; yazı alanında değilken çalışır.', 'With a hardware keyboard; works when you are not typing in a field.'],
  // Boş / hata / çevrimdışı durumları.
  'empty.inbox.done.t': ['Her şey okundu', 'All caught up'], 'empty.inbox.done.d': ['Bu sekmede bekleyen posta yok. Yeni posta gelince burada görünür.', 'Nothing waiting in this tab. New mail will show up here.'],
  'empty.first.t': ['Postaların geliyor', 'Your mail is on its way'], 'empty.first.d': ['İlk eşitleme sürüyor; postalar birkaç dakika içinde burada görünür.', 'The first sync is running; mail shows up here in a few minutes.'],
  'empty.search.q': ['"{q}" için sonuç yok', 'No results for "{q}"'],
  'search.clear': ['Aramayı temizle', 'Clear search'],
  'offline.strip': ['Çevrimdışı: posta sunucusuna ulaşılamıyor. Bağlantı gelince kendiliğinden eşitlenir.', 'Offline: cannot reach the mail server. It syncs on its own when the connection is back.'],
  'list.offline': ['Kumru\'ya ulaşılamadı', 'Could not reach Kumru'],
  'set.advanced.h': ['Kurallar, reddedilen göndericiler ve cihaz eşleştirme.', 'Rules, blocked senders and device pairing.'],
};

export type Lang = 'tr' | 'en';
let cur: Lang = 'tr';
export const lang = (): Lang => cur;

// pref: 'tr' | 'en' | başka (cihaz dili). Cihaz dili Intl'den okunur; RN'de navigator yok.
export function setLang(pref?: string | null): Lang {
  if (pref === 'tr' || pref === 'en') cur = pref;
  else {
    let loc = 'en';
    try { loc = Intl.DateTimeFormat().resolvedOptions().locale || 'en'; } catch { /* Intl yok */ }
    cur = loc.toLowerCase().startsWith('tr') ? 'tr' : 'en';
  }
  return cur;
}

export function t(key: string, vars?: Record<string, string | number> | null, fallback?: string): string {
  const e = D[key];
  let s = e ? e[cur === 'tr' ? 0 : 1] : (fallback ?? key);
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

export const errText = (e: { code?: string; message?: string }): string =>
  (e.code && D[`err.${e.code}`] ? t(`err.${e.code}`) : (e.message || t('err.internal')));
