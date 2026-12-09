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
  // Bugün sekmesi (A sabah özeti / B yapılacaklar / C zaman çizelgesi).
  'today.g.reply': ['Yanıtlaman gerekenler', 'Needs your reply'], 'today.g.important': ['Önemli', 'Important'], 'today.g.info': ['Bilgi için', 'For your information'],
  'today.hide': ['Gizle', 'Hide'], 'today.done': ['Yapıldı', 'Done'],
  'today.act.reply': ['Yanıtla', 'Reply'], 'today.act.date': ['Tarihe bak', 'Check date'], 'today.act.read': ['Oku', 'Read'],
  'today.todo.n': ['Bugün {n} iş var', '{n} things for today'],
  'today.todo.r': ['{r} yanıt', '{r} to reply'], 'today.todo.o': ['{o} okuma', '{o} to read'],
  'today.todo.none': ['Bugün yapılacak bir şey yok', 'Nothing to do today'], 'today.todo.all': ['Hepsi tamam', 'All done'],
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
