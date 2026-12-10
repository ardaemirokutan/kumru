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
  'guard.title': ['Bu ekran açılamadı', "This screen couldn't open"],
  'guard.detail': ['Uygulamanın geri kalanı çalışıyor. Hata, Ayarlar > Gelişmiş > Hata günlüğü\'ne yazıldı.', 'The rest of the app still works. The error was saved to Settings > Advanced > Error log.'],
  'guard.copy': ['Hata ayrıntısını kopyala', 'Copy error details'],
  'guard.copied': ['Kopyalandı', 'Copied'],
  'errlog.title': ['Hata günlüğü', 'Error log'],
  'errlog.h': ['Bu cihazda açılamayan ekranların son 20 hatası. Posta içeriği yazılmaz; yalnız hata mesajı ve yığın.', 'The last 20 errors of screens that failed on this device. No mail content, only the error message and stack.'],
  'errlog.empty': ['Kayıtlı hata yok.', 'No errors recorded.'],
  'errlog.copy': ['Tümünü kopyala', 'Copy all'],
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
  'set.advanced.h': ['Kurallar, reddedilen göndericiler, okul postası, depolama ve cihaz eşleştirme.', 'Rules, blocked senders, school mail, storage and device pairing.'],
  // v0.6: Okul sekmesi, arama süzgeçleri, eşitleme durumu, depolama, özet dayanakları, AI ana anahtarı.
  'cat.school': ['Okul', 'School'],
  'sf.from': ['Kimden', 'From'], 'sf.attach': ['Ekli', 'Attachments'], 'sf.unread': ['Okunmamış', 'Unread'], 'sf.folder': ['Klasör', 'Folder'], 'sf.date': ['Tarih', 'Date'],
  'sf.from.ph': ['Ad ya da e-posta adresi', 'Name or email address'],
  'sf.today': ['Bugün', 'Today'], 'sf.yesterday': ['Dün', 'Yesterday'], 'sf.week': ['Bu hafta', 'This week'], 'sf.pick': ['Tarih seç', 'Pick a date'],
  'sf.k.from': ['Kimden', 'From'], 'sf.k.to': ['Kime', 'To'], 'sf.k.subject': ['Konu', 'Subject'], 'sf.k.in': ['Klasör', 'Folder'], 'sf.k.category': ['Sekme', 'Tab'],
  'sf.k.has': ['Ek', 'Has'], 'sf.k.is': ['Durum', 'Status'], 'sf.k.after': ['{v} ve sonrası', '{v} and later'], 'sf.k.before': ['{v} öncesi', 'before {v}'],
  'sf.remove': ['Süzgeci kaldır: {f}', 'Remove filter: {f}'], 'sf.title': ['Arama süzgeçleri', 'Search filters'],
  'sort.date': ['En yeni', 'Newest'], 'sort.relevance': ['En alakalı', 'Most relevant'], 'sort.label': ['Sıralama', 'Sort'],
  'sync.line': ['Son eşitleme: {when}', 'Last sync: {when}'], 'sync.never': ['Henüz eşitlenmedi', 'Not synced yet'],
  'ago.now': ['az önce', 'just now'], 'ago.m': ['{n} dk önce', '{n} min ago'], 'ago.h': ['{n} sa önce', '{n} h ago'],
  'st.title': ['Depolama', 'Storage'], 'st.h': ['Postaların ve eklerin bu cihazda kapladığı yer.', 'Space your mail and attachments take on this device.'],
  'st.mail': ['Postalar ve arama dizini', 'Mail and search index'], 'st.att': ['Ekler', 'Attachments'], 'st.cache': ['Profil resimleri', 'Profile pictures'], 'st.total': ['Toplam', 'Total'],
  'st.clear': ['Önbelleği temizle', 'Clear cache'],
  'st.clear.h': ['Profil resimleri ve posta sunucusundan yeniden indirilebilen ek kopyaları silinir. Postaların silinmez; bir eki açınca yeniden iner.', 'Profile pictures and attachment copies that can be downloaded again are removed. Your mail is not deleted; an attachment downloads again when you open it.'],
  'st.clear.q': ['Önbellek temizlensin mi? Postaların silinmez.', 'Clear the cache? Your mail is not deleted.'],
  'st.cleared': ['{n} boşaltıldı', '{n} freed'],
  'st.keep': ['Ekleri cihazda tut', 'Keep attachments on device'], 'st.keep.h': ['Süre dolunca yalnız yeniden indirilebilen eklerin kopyası silinir; posta kalır.', 'After this time only attachment copies that can be downloaded again are removed; the mail stays.'],
  'st.days': ['{n} gün', '{n} days'], 'st.always': ['Hep', 'Always'],
  'sch.title': ['Okul alan adları', 'School domains'], 'sch.h': ['Bu alan adlarından gelen posta Okul sekmesine ayrılır.', 'Mail from these domains goes to the School tab.'],
  'sch.field': ['Alan adı ekle', 'Add a domain'], 'sch.add': ['Ekle', 'Add'], 'sch.remove': ['Kaldır', 'Remove'], 'sch.none': ['Henüz alan adı yok.', 'No domains yet.'],
  'sch.q': ['{d} okul postası mı?', 'Is {d} school mail?'], 'sch.q.d': ['Evet dersen bu alandan gelen postalar Okul sekmesine ayrılır.', 'If yes, mail from this domain goes to the School tab.'],
  'sch.yes': ['Evet, Okul sekmesine ayır', 'Yes, use the School tab'], 'sch.no': ['Hayır', 'No'],
  'ai.src': ['Dayanağı göster', 'Show source'], 'ai.src.none': ['Postada dayanağı bulunan madde yok.', 'No point could be traced back to the mail.'],
  'quote.full': ['Postanın tamamını göster', 'Show the whole message'], 'quote.t': ['Özetin dayanağı vurgulandı', 'Summary source highlighted'],
  'ai.master': ['Yapay zekâ', 'AI'], 'ai.master.h': ['Kapalıyken hiçbir AI isteği yapılmaz ve AI öğeleri gizlenir; Kumru AI olmadan da eksiksiz çalışır.', 'When off, no AI request is made and AI items are hidden; Kumru works fully without AI.'],
  'ai.f.today': ['Bugün', 'Today'], 'ai.f.summary': ['Özet', 'Summary'], 'ai.f.draft': ['Yanıt önerisi', 'Reply suggestions'], 'ai.f.classify': ['Sınıflandırma', 'Classification'],
  'ai.f.translate': ['Çeviri', 'Translation'], 'ai.f.ask': ['Sor', 'Ask'],
  'ai.f.auto_summary': ['Otomatik özet', 'Automatic summary'], 'ai.f.auto_summary.h': ['Uzun okul postası açılınca özet kendiliğinden istenir.', 'A summary is requested on its own when you open a long school message.'],
  // Yazma ekranı: gönderim seçenekleri (sonra gönder, hatırlat, hazır yanıt).
  'send.opts': ['Gönderim seçenekleri', 'Send options'], 'send.now': ['Hemen', 'Now'], 'send.schedule': ['Zamanla', 'Schedule'], 'send.at': ['{when} gidecek', 'Goes out {when}'],
  'remind.n': ['{n} gün', '{n} days'], 'remind.week': ['1 hafta', '1 week'],
  'tpl.where': ['Ayarlar > Hazır yanıtlar bölümünden ekleyebilirsiniz.', 'You can add some in Settings > Templates.'],
  // Uygulamada bağlantı tarayıcıda açılır (web: yeni sekme).
  'unsub.link': ['{who} yalnız bir bağlantı veriyor. {host} sayfası tarayıcıda açılacak.', '{who} only offers a link. The page at {host} will open in your browser.'],
  // Kalan eşitlik: giden kutusunda yarıda kalan gönderim, hatırlatma listesi boşken.
  'outbox.retry.q': ['Bu posta gitmiş olabilir; yeniden denerseniz alıcıya iki kez gidebilir. Yine de gönderilsin mi?', 'This message may already be delivered; retrying could send it twice. Send anyway?'],
  'outbox.retry.ok': ['Yine de gönder', 'Send anyway'],
  'set.reminders.h': ['Yanıt gelmezse hatırlatılacak gönderdiğin postalar.', 'Messages you sent that you will be reminded about if no reply comes.'],
  'set.reminders.none': ['Bekleyen hatırlatma yok. Yazarken "Yanıt gelmezse hatırlat" ile kurulur.', 'No pending reminders. Set one with "Remind me if no reply" while writing.'],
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
