// Sahtecilik uyarısı (AI'sız): saklanan Authentication-Results + görünen ad / adres çelişkisi.
// Yanlış alarmı az tutmak için kurallar bilerek dardır: yalnız kesin "fail" sonuçları ve adın açıkça başka bir kimlik iddia ettiği durumlar.

// Görünen adın BAŞINDA geçerse o markanın alan adlarından biri beklenir.
const BRANDS = {
  paypal: ['paypal'], apple: ['apple', 'icloud'], google: ['google', 'youtube', 'gmail'], microsoft: ['microsoft', 'outlook', 'live', 'office'],
  amazon: ['amazon'], netflix: ['netflix'], instagram: ['instagram', 'facebookmail', 'meta'], facebook: ['facebook', 'facebookmail', 'meta'], whatsapp: ['whatsapp', 'meta'],
  spotify: ['spotify'], binance: ['binance'], garanti: ['garanti', 'garantibbva'], akbank: ['akbank'], 'iş bankası': ['isbank'], isbank: ['isbank'], ziraat: ['ziraat'],
  'yapı kredi': ['yapikredi'], halkbank: ['halkbank'], vakıfbank: ['vakifbank'], 'e-devlet': ['turkiye.gov.tr'], ptt: ['ptt'], turkcell: ['turkcell'], vodafone: ['vodafone'],
  trendyol: ['trendyol'], hepsiburada: ['hepsiburada'], getir: ['getir'], yemeksepeti: ['yemeksepeti'], sahibinden: ['sahibinden'], steam: ['steampowered', 'valvesoftware'],
};
const fold = (s) => String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFKD').replace(/[̀-ͯ]/g, '');

/**
 * Authentication-Results (RFC 8601) -> {spf, dkim, dmarc}. Güvenilen başlık: yalnız postadaki EN ÜSTTEKİ Authentication-Results
 * (store.js yalnız onu saklar): alıcı sunucu kendi başlığını en üste ekler, gönderenin koyduğu sahte başlık altta kalır.
 * Sınır: alıcı sunucu hiç başlık eklemiyorsa en üstteki gönderenin olabilir; sahte "pass" o durumda yalnız zaten üretilemeyecek
 * bir uyarıyı gizler. Başlığın içinde gönderenin denetimindeki değerler (smtp.mailfrom, header.from, yorumlar) sonuç sayılmaz:
 * yalnız her ';' bölümünün başındaki "yöntem=sonuç" okunur.
 */
export function parseAuthResults(header, fromDomain = null) {
  let h = String(header || '').replace(/"(?:[^"\\]|\\.)*"/g, '""'); // tırnaklı değerler
  for (let prev; prev !== h;) { prev = h; h = h.replace(/\([^()]*\)/g, ' '); } // (iç içe) yorumlar
  const out = { spf: null, dkim: [], dmarc: [] };
  for (const seg of h.split(';').slice(1)) { // ilk bölüm authserv-id [sürüm]
    const m = /^\s*(spf|dkim|dmarc)\s*=\s*([a-z]+)(?=\s|$)([^]*)$/i.exec(seg);
    if (!m) continue;
    const method = m[1].toLowerCase(), result = m[2].toLowerCase();
    if (method === 'spf') out.spf ??= result;
    else if (method === 'dmarc') out.dmarc.push(result);
    else {
      // DKIM "pass" yalnız imzalayan alan (header.d) From alanıyla aynı kuruluşsa sayılır: herkes kendi alanıyla geçerli imza atabilir.
      const d = /(?:^|\s)header\.d\s*=\s*([a-z0-9.-]+)/i.exec(m[3])?.[1]?.toLowerCase();
      out.dkim.push(result === 'pass' && fromDomain && !(d && sameSite(d, fromDomain)) ? 'unaligned' : result);
    }
  }
  return {
    spf: out.spf,
    dkim: out.dkim.includes('pass') ? 'pass' : out.dkim.find((r) => r !== 'unaligned') || out.dkim[0] || null,
    dmarc: out.dmarc.includes('fail') ? 'fail' : out.dmarc.includes('pass') ? 'pass' : out.dmarc[0] || null, // fail, pass'e üstündür
  };
}

/** -> null ya da {level: 'danger' | 'warning', reasons: [...], claimed?: 'paypal'}. m: {auth_results, from_name, from_email} */
// mine: From, kullanıcının kendi adresi. Gelen postada bu bir güvence DEĞİLDİR (herkes From'a o adresi yazabilir): kimlik doğrulama
// sonucu yine değerlendirilir; yalnız ad/marka çelişkisi denetimi atlanır (kullanıcı kendi görünen adını seçer).
export function senderWarning(m, { mine = false } = {}) {
  if (!m.from_email) return null;
  const reasons = [];
  const domain = m.from_email.split('@')[1] || '';
  const a = parseAuthResults(m.auth_results, domain);
  if (a.dmarc === 'fail') reasons.push('dmarc_fail');
  else if (a.dmarc !== 'pass') {
    // DMARC sonucu yoksa: ancak SPF de DKIM de geçmediyse ve biri açıkça "fail" ise uyar (softfail/neutral/none uyarı değildir).
    if (a.spf === 'fail' && a.dkim !== 'pass') reasons.push('spf_fail');
    if (a.dkim === 'fail' && a.spf !== 'pass') reasons.push('dkim_fail');
  }
  const name = mine ? '' : String(m.from_name || '').trim();
  // Görünen adda başka alan adından bir e-posta adresi: "destek@banka.example" <x@baska.example>
  const inName = /[^\s<>"'()]+@([a-z0-9.-]+\.[a-z]{2,})/i.exec(name);
  if (inName && !sameSite(inName[1].toLowerCase(), domain)) reasons.push('name_address_mismatch');
  let claimed = null;
  const n = fold(name);
  for (const [brand, tokens] of Object.entries(BRANDS)) {
    const b = fold(brand);
    if (!(n === b || n.startsWith(b + ' ') || n.startsWith(b + ',') || n.startsWith(b + '.'))) continue;
    // Marka yalnız KAYITLI alan adında aranır: "paypal.kotu-site.example" gibi alt alan adı markayı doğrulamaz.
    const owner = site(domain).split('.')[0];
    if (!tokens.some((t) => (t.includes('.') ? domain === t || domain.endsWith('.' + t) : owner === t))) { claimed = brand; reasons.push('brand_mismatch'); }
    break;
  }
  if (!reasons.length) return null;
  const auth = reasons.some((r) => r.endsWith('_fail')), ident = reasons.some((r) => r.endsWith('mismatch'));
  return { level: reasons.includes('dmarc_fail') || (auth && ident) || reasons.includes('name_address_mismatch') ? 'danger' : 'warning', reasons, ...(claimed ? { claimed } : {}) };
}

// shortcut: kayıtlı alan adı (eTLD+1) Public Suffix List olmadan bulunur: iki harfli ülke uzantısının altındaki yaygın ikinci düzey
// ekler (com.tr, co.uk, com.au, gov.tr ...) için son üç, diğerlerinde son iki etiket. Listede olmayan ekte (ör. *.github.io gibi özel
// ekler ya da nadir ülke ekleri) farklı sahipler aynı kuruluş sayılabilir; yanlış sonuç görülürse SECOND'a eklenir ya da PSL'e geçilir.
const SECOND = new Set(['com', 'co', 'org', 'net', 'gov', 'edu', 'ac', 'mil', 'gen', 'web', 'bel', 'av', 'k12', 'pol', 'tsk', 'bbs', 'name', 'info', 'biz', 'tv', 'or', 'ne', 'go', 'nom', 'ltd', 'plc', 'sch']);
function site(d) {
  const p = String(d).toLowerCase().split('.').filter(Boolean);
  return p.slice(p.length > 2 && p[p.length - 1].length === 2 && SECOND.has(p[p.length - 2]) ? -3 : -2).join('.');
}
function sameSite(a, b) { return site(a) === site(b); }
