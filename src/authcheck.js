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

/** Authentication-Results başlığından {spf, dkim, dmarc} ("pass" | "fail" | "softfail" | "none" | ... | null). */
export function parseAuthResults(header) {
  const h = String(header || '').replace(/\([^)]*\)/g, ' '); // yorumlar
  const res = (k) => {
    const all = [...h.matchAll(new RegExp(`\\b${k}=([a-z]+)`, 'gi'))].map((m) => m[1].toLowerCase());
    return all.includes('pass') ? 'pass' : all[0] || null; // birden çok DKIM imzasından biri geçtiyse yeter
  };
  return { spf: res('spf'), dkim: res('dkim'), dmarc: res('dmarc') };
}

/** -> null ya da {level: 'danger' | 'warning', reasons: [...], claimed?: 'paypal'}. m: {auth_results, from_name, from_email} */
export function senderWarning(m, { mine = false } = {}) {
  if (mine || !m.from_email) return null;
  const reasons = [];
  const a = parseAuthResults(m.auth_results);
  if (a.dmarc === 'fail') reasons.push('dmarc_fail');
  else if (a.dmarc !== 'pass') {
    // DMARC sonucu yoksa: ancak SPF de DKIM de geçmediyse ve biri açıkça "fail" ise uyar (softfail/neutral/none uyarı değildir).
    if (a.spf === 'fail' && a.dkim !== 'pass') reasons.push('spf_fail');
    if (a.dkim === 'fail' && a.spf !== 'pass') reasons.push('dkim_fail');
  }
  const domain = m.from_email.split('@')[1] || '';
  const name = String(m.from_name || '').trim();
  // Görünen adda başka alan adından bir e-posta adresi: "destek@banka.example" <x@baska.example>
  const inName = /[^\s<>"'()]+@([a-z0-9.-]+\.[a-z]{2,})/i.exec(name);
  if (inName && !sameSite(inName[1].toLowerCase(), domain)) reasons.push('name_address_mismatch');
  let claimed = null;
  const n = fold(name);
  for (const [brand, tokens] of Object.entries(BRANDS)) {
    const b = fold(brand);
    if (!(n === b || n.startsWith(b + ' ') || n.startsWith(b + ',') || n.startsWith(b + '.'))) continue;
    if (!tokens.some((t) => (t.includes('.') ? domain === t || domain.endsWith('.' + t) : domain.split('.').includes(t)))) { claimed = brand; reasons.push('brand_mismatch'); }
    break;
  }
  if (!reasons.length) return null;
  const auth = reasons.some((r) => r.endsWith('_fail')), ident = reasons.some((r) => r.endsWith('mismatch'));
  return { level: reasons.includes('dmarc_fail') || (auth && ident) || reasons.includes('name_address_mismatch') ? 'danger' : 'warning', reasons, ...(claimed ? { claimed } : {}) };
}

// shortcut: "aynı kuruluş" son iki etiketle karşılaştırılır (co.uk, com.tr gibi eklerde son üç); tam liste (PSL) gerekirse eklenir.
function site(d) { const p = d.split('.'); return p.slice(/^(com?|org|net|gov|edu|ac)$/.test(p[p.length - 2] || '') && p.length > 2 ? -3 : -2).join('.'); }
function sameSite(a, b) { return site(a) === site(b); }
