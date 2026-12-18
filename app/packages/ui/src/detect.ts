// Postanın dilini istemcide kestirir (çeviri şeridi için). Kitaplık yok: yazı sistemi + en sık sözcükler sayılır.
// Kısa ya da karışık metinde null döner (emin değilse şerit çıkmaz). Hedef: API.md §13 dilleri.
const STOP: Record<string, string> = {
  tr: 've bir bu da de için ile çok ama daha gibi olarak sonra kadar değil var yok ben sen biz siz mı mi mu mü ne nasıl şu ya veya olan merhaba teşekkürler lütfen',
  en: 'the and to of a in is you that for it on with this be are as your have at we our from will not or can by an please if all thanks',
  de: 'der die und das ist nicht zu den von mit sie ich es ein eine für auf dem sich auch wir ihr bitte haben wird oder bei vielen',
  fr: 'le la les et de des un une est pour que qui dans en du vous nous pas sur avec au ce cette merci bonjour sont votre',
  es: 'el la los las y de que en un una es por para con no se su sus al lo como más pero gracias hola usted está',
  it: 'il di che è la le per un una non con sono gli del della da questo grazie ciao anche come alla nel',
  nl: 'de het een en van is dat niet op te zijn voor met je wij ons dank bedankt hallo ook maar naar',
  pt: 'o a os as e de que em um uma é para com não por mais se do da obrigado olá você está são',
};
const SETS = Object.fromEntries(Object.entries(STOP).map(([k, v]) => [k, new Set(v.split(' '))]));

export function detectLang(text: string): string | null {
  const s = (text || '').slice(0, 3000).toLowerCase().replace(/https?:\/\/\S+|\S+@\S+/g, ' ');
  const count = (re: RegExp) => (s.match(re) || []).length;
  const letters = count(/\p{L}/gu);
  if (letters < 20) return null;
  // Latin dışı yazı sistemleri: harflerin yarısından çoğu.
  if (count(/[぀-ヿ]/g) > 5) return 'ja';
  for (const [re, l] of [[/[Ѐ-ӿ]/g, 'ru'], [/[؀-ۿ]/g, 'ar'], [/[一-鿿]/g, 'zh']] as const) if (count(re) > letters / 2) return l;
  const words = s.match(/\p{L}+/gu) || [];
  const score: Record<string, number> = {};
  for (const w of words) for (const k in SETS) if (SETS[k].has(w)) score[k] = (score[k] || 0) + 1;
  // Türkçeye özgü harfler (ğ, ı, ş) güçlü işaret.
  score.tr = (score.tr || 0) + count(/[ğış]/g) / 2;
  const [a, b] = Object.entries(score).sort((x, y) => y[1] - x[1]);
  if (!a || a[1] < 3 || (b && a[1] < b[1] * 1.5)) return null;
  return a[0];
}
