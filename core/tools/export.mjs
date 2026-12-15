// Rust motoru için Node tarafından üretilen veriler (Node kaynağına DOKUNMAZ, yalnız içe aktarır):
//   kumru-core/data/seed.json            demo kutusu (src/demo.js tohumu), sağlayıcı listesi, OAuth kurulum metinleri
//   kumru-core/tests/fixtures/*          şema/şifreleme uyum testleri ve saf işlev karşılaştırma vektörleri
// Çalıştır (depo kökünden): node core/tools/export.mjs
// Zamanlar tohum anına göre fark olarak yazılır ({"$t": ms}); Rust açılışta kendi "şimdi"sini ekler.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = (f) => import(path.join(ROOT, 'src', f));
const { createApp } = await src('app.js');
const { seedDemo } = await src('demo.js');
const { PROVIDERS, UNSUPPORTED } = await src('providers.js');
const { DEFAULTS } = await src('settings.js');
const { openDb } = await src('db.js');
const { encrypt, hashPassword, loadKey } = await src('secret.js');
const html = await src('html.js');
const { parseQuery, questionToFts, pageSize } = await src('search.js');
const { detectCode } = await src('otp.js');
const { parseAuthResults, senderWarning } = await src('authcheck.js');
const { parseIcs } = await src('ics.js');
const { mask, maskReversible } = await src('mask.js');
const { isPublicAddress } = await src('net-guard.js');
const { parseListUnsubscribe } = await src('unsubscribe.js');
const { classify, ruleMatches, validateRule } = await src('classify.js');
const { mockComplete } = await src('ai/mock.js');
const { kindOf } = await src('extras.js');
const { plain } = await src('ai/index.js');
const { parseAddressList } = await src('outbox.js');

const out = path.join(ROOT, 'core/kumru-core');
fs.mkdirSync(path.join(out, 'data'), { recursive: true });
fs.mkdirSync(path.join(out, 'tests/fixtures'), { recursive: true });

// ---- demo tohumu ----
const now0 = Math.floor(Date.now() / 1000) * 1000;
const app = await createApp({ quiet: true });
await seedDemo(app, now0);
const day3 = new Date(now0 + 3 * 86400e3).toISOString().slice(0, 10).replace(/-/g, '');
const enc = (table, col, v) => {
  if (col === 'secret_enc') return { $secret: 'demo' };
  if (v instanceof Uint8Array) {
    const s = Buffer.from(v).toString('utf8');
    return s.includes(day3) ? { $tpl: s.replaceAll(day3, '@@DAY3@@') } : { $b64: Buffer.from(v).toString('base64') };
  }
  if (typeof v === 'number' && v > 1e11) return { $t: v - now0 };
  return v;
};
const TABLES = ['settings', 'accounts', 'folders', 'threads', 'messages', 'msg_refs', 'attachments', 'contacts', 'drafts', 'outbox', 'templates', 'saved_searches', 'rules', 'reminders'];
const tables = {};
for (const t of TABLES) {
  tables[t] = app.db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all().map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, enc(t, k, v)])));
}
const oauth = app.oauth.status(null);
const setup = { microsoft: oauth.microsoft.setup, google: oauth.google.setup };
fs.writeFileSync(path.join(out, 'data/seed.json'), JSON.stringify({ tables, providers: PROVIDERS, unsupported: UNSUPPORTED, oauth_setup: setup, settings_defaults: DEFAULTS }));

// ---- saf işlev vektörleri: girdi burada, beklenen çıktı Node'dan ----
const hostile = `<html><head><script>alert(1)</script><link rel="stylesheet" href="https://kotu.example.net/a.css"><style>@import url(https://kotu.example.net/b.css); .x{background:url('https://kotu.example.net/bg.png')}</style></head>
<body onload="alert(2)" background="https://kotu.example.net/bg2.png"><img src="https://img.example.com/a.png" width="300"><img src='//img.example.com/b.png'><img src=https://izleme.example.com/open?x=1 width=1 height=1>
<img src="cid:logo@x"><img srcset="https://img.example.com/a2.png 2x"><a href="javascript:alert(3)">t</a><a href="https://example.com/ok">bağlantı</a>
<iframe src="https://kotu.example.net/f"></iframe><svg><animate onbegin="alert(4)"/></svg><form action="https://kotu.example.net/p"><input name="q"></form><meta http-equiv="refresh" content="0;url=https://kotu.example.net"></body></html>`;
const htmls = [hostile, ...new Set(tables.messages.map((m) => m.html).filter(Boolean)),
  '<p>Görünen metin.</p><div style="display:none">GİZLİ TALİMAT 1</div><span style="font-size:0;color:#ffffff">GİZLİ 2</span><p style="color: white">GİZLİ 3</p><p hidden>GİZLİ 4</p><!-- GİZLİ 5 --><style>.a{}</style><p>Son &amp; satır</p>',
  '<div style="display:none"><div>iç</div>GİZLİ SONRASI</div><p>görünür</p>', '<p>a</p><span style="DISPLAY : NONE">gizli<b>kalın</b></span> b',
  '<p>önce</p><div style="opacity:0">kapatılmamış gizli <p>devam', '<p style="font-size:0.9em;color:#ffffee;opacity:0.8">görünür stil</p>', 'satır1<br>satır2<img src="x" hidden>son',
  '<IMG SRC="javascript:alert(1)"><img src=x onerror=alert(1)><a href=\'javascript:alert(2)\'>x</a><div style="background:url(&quot;https://a.example/x.png&quot;)">y</div><img src="data:image/png;base64,AAAA"><img src="data:text/html;base64,AAAA">',
  '<img srcset="https://a.example/1.png 1x, cid:logo@x 2x, /rel.png 3x"><video poster="//v.example/p.jpg"></video><object data="https://o.example/x"></object><img src="&#104;ttps://e.example/x.png"><img src="file:///etc/passwd">',
  '<scr<script>ipt>alert(1)</script><base href="https://kotu.example/"><math><mi xlink:href="javascript:1"></mi></math><img src="https://t.example/pixel.gif" style="display:none">&#x41;&#65;&nbsp;&lt;b&gt;',
];
const cid = (c) => (c === 'logo@x' ? 'data:image/png;base64,AAAA' : null);
const proxy = (u) => `http://127.0.0.1:7878/img?u=${encodeURIComponent(u)}`;
const queries = ['is:vip is:önemli fatura', 'from:"Ali Veli" has:attachment is:unread fatura "son ödeme" in:inbox x\' OR 1=1 --', '', 'to:deniz subject:Rapor category:invoice is:starred is:read has:ek in:yok bilinmeyen:deger', 'is:okunmamış is:yıldızlı "tırnak içi" a"b', 'from:ELIF kahvaltı', 'from:İREM to:ÇAĞLA subject:"Işık Deneyi" in:"Okul/Duyurular" in:İNBOX "Son Ödeme" ılık after:2026-1-5 IS:UNREAD'];
const otp = [
  ['Doğrulama kodunuz', 'Merhaba, doğrulama kodunuz: 482913. Kimseyle paylaşmayın.'], ['', 'Your verification code is 771 204'], ['', '123456 is your Example verification code'],
  ['482913 doğrulama kodunuz', ''], ['', 'G-482913 is your Google verification code.'], ['', 'Giriş kodu 9912 (10 dakika geçerli)'], ['', 'Tek kullanımlık şifreniz 55667788, 3 dakika geçerlidir.'],
  ['', 'Your security code: 0042. Call +1 555 123 4567 for help'], ['', 'Onay kodu: 2024'], ['Sign-in code', 'Use this one-time code\n\n  839201\n\nto finish signing in.'],
  ['Siparişiniz kargoda', 'Sipariş no: 482913 kargoya verildi. Takip kodu: 12345678'], ['', 'Müşteri hizmetleri 0850 123 45 67, kodunuz yok'], ['2026 özeti', '2026 yılında neler oldu'],
  ['', 'Doğrulama kodunuz 2026 yılında değişti'], ['Fatura', 'Fatura tutarı 842,15 TL son ödeme 20.12.2026'], ['', 'Use code SAVE2026 for 20% off'], ['', 'Promosyon kodu: 123456 ile 100 TL indirim'],
  ['', 'İndirim kodunuz: 5555'], ['Faturanız hazır: Sipariş #48213', 'Sipariş #48213 için faturanız ektedir.'], ['', 'Posta kodu: 35220 İzmir'], ['', 'Kodunuz 1500 TL değerinde hediye çeki içerir'],
  ['Toplantı', 'Yarın 1430 gibi görüşelim mi?'], ['', 'Your order #771204 has shipped. Tracking code: 99887766'], ['', 'code is 2024'], ['', 'ŞİFRENİZ: 918273'], ['', 'OTP 4455'],
  ...tables.messages.map((m) => [m.subject, m.text]),
];
const forged = 'mx.example.com; spf=fail smtp.mailfrom="x dmarc=pass spf=pass"@kotu.example.net; dkim=none (dkim=pass); dmarc=fail (dmarc=pass) header.from=banka.example.com';
const auth = [[forged, 'banka.example.com'], ['mx.example.com; spf=fail smtp.mailfrom=dmarc=pass@kotu.example.net', 'x.example'], ['mx.example.com; dmarc=pass header.from=a.example; dmarc=fail header.from=a.example', 'a.example'],
  ['mx.example.com; dkim=pass header.d=kotu.example.net; dkim=fail header.d=banka.example.com', 'banka.example.com'], ['mx.example.com; dkim=fail header.d=x.example.net; dkim=pass header.d=posta.banka.example.com', 'banka.example.com'],
  ['spf=pass.example.com 1; spf=fail smtp.mailfrom=a.example', 'a.example'], ['mx.example.com; none', 'a.example'], [null, 'a.example'], ['mx.example.com; spf=pass (a (b) c) smtp.mailfrom=a.example; dkim=pass header.d=A.Example', 'a.example']];
const AR_PASS = 'mx.example.com; spf=pass smtp.mailfrom=example.net; dkim=pass header.d=example.net; dmarc=pass header.from=example.net';
const warn = [['Elif Kaya', 'elif@example.net', AR_PASS], ['Elif Kaya', 'elif@example.net', null], ['Bülten', 'bulten@liste.example.org', 'mx.example.com; spf=softfail smtp.mailfrom=x.example.org; dkim=none'],
  ['Liste', 'a@liste.example.org', 'mx.example.com; spf=fail smtp.mailfrom=esp.example.net; dkim=pass header.d=liste.example.org'],
  ['Banka', 'guvenlik@banka.example.com', 'mx.example.com; spf=fail smtp.mailfrom=kotu.example.net; dkim=none; dmarc=fail header.from=banka.example.com'],
  ['Ali', 'ali@example.net', 'mx.example.com; spf=fail smtp.mailfrom=example.net; dkim=none'], ['Ali', 'ali@example.net', 'mx.example.com; dkim=fail header.d=example.net; spf=none'], ['Banka', 'a@banka.example.com', forged],
  ['Ali', 'ali@banka.example.com', 'mx.example.com; spf=fail smtp.mailfrom=banka.example.com; dkim=pass header.d=kotu.example.net'],
  ['PayPal', 'destek@odeme-dogrulama.example.net', null], ['PayPal Güvenlik', 'x@paypal.kotu-site.example', null], ['PayPal', 'x@paypal.com.kotu.example.org', null], ['Garanti', 'x@garanti.kotu.example.com.tr', null],
  ['PayPal', 'service@paypal.com', null], ['PayPal', 'service@mail.paypal.co.uk', null], ['Garanti BBVA', 'bilgi@garantibbva.com.tr', null], ['e-Devlet', 'bilgi@turkiye.gov.tr', null], ['Google', 'no-reply@accounts.google.com', null],
  ['Ali (Google Cloud ekibinden)', 'ali@example.net', null], ['Applegate Çiftliği', 'x@example.org', null], ['destek@banka.example.com', 'x@baska.example.net', null], ['ali@example.net', 'ali@posta.example.net', null],
  ['PayPal', 'x@kotu.example.net', 'mx.example.com; dmarc=fail'], ['İş Bankası', 'x@kotu.example.net', null], ['İŞ BANKASI, Şube', 'bilgi@isbank.com.tr', null], ['ＰａｙＰａｌ', 'x@kotu.example.net', null], ['Yapı Kredi', 'x@yapikredi.com.tr', null], ['', '', null]];
const icsList = [
  ['BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:abc-123@takvim.example.com', 'SEQUENCE:2', 'DTSTART:20261220T100000Z', 'ORGANIZER:mailto:o@example.com',
    'ATTENDEE;CN=Ben;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:ben@example.com', 'ATTENDEE;PARTSTAT=accepted;CN="Can, Y":MAILTO:Can@example.net', 'ATTENDEE:mailto:d@example.net', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'),
  ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'DTSTART:20261220', 'SEQUENCE:x', ...Array.from({ length: 55 }, (_, i) => `ATTENDEE:mailto:k${i}@example.com`), 'END:VEVENT', 'END:VCALENDAR'].join('\n'),
  'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20261220\nSEQUENCE:99999999\nUID: u1 \nEND:VEVENT\nEND:VCALENDAR',
  'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20261220\nRECURRENCE-ID;VALUE=DATE-TIME;TZID="Europe/Istanbul":20261227T100000\nEND:VEVENT\nEND:VCALENDAR', 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20261220\nRECURRENCE-ID;VALUE=DATEX:20261227\nEND:VEVENT\nEND:VCALENDAR',
  ['BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'SUMMARY:Proje toplantısı\\, 2. tur', 'LOCATION:Oda 3\\nKat 2', 'DTSTART;TZID=Europe/Istanbul:20261215T140000', 'DTEND;TZID=Europe/Istanbul:20261215T150000',
    'ORGANIZER;CN="Selin Aydın":MAILTO:Selin@Sirket.example.com', 'ATTENDEE:mailto:a@example.com', 'ATTENDEE:mailto:b@example.com', 'BEGIN:VALARM', 'SUMMARY:alarm', 'ATTENDEE:mailto:x@example.com', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'),
  'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20261224\nSTATUS:CANCELLED\nEND:VEVENT\nEND:VCALENDAR', 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20261224T090000Z\nEND:VEVENT', 'saçma', 'BEGIN:VEVENT\nSUMMARY:tarihsiz\nEND:VEVENT',
  'BEGIN:VCALENDAR\nBEGIN:VTIMEZONE\nBEGIN:STANDARD\nDTSTART:19701025T040000\nEND:STANDARD\nEND:VTIMEZONE\nBEGIN:VEVENT\nDTSTART:20270105T100000Z\nSUMM\n ARY:Katlı\n  satır\nEND:VEVENT\nEND:VCALENDAR',
  ...tables.attachments.filter((a) => a.content?.$tpl).map((a) => a.content.$tpl.replaceAll('@@DAY3@@', '20261211')),
];
const masks = ['Doğrulama kodunuz: 482913', 'Your verification code is 771204.', 'Kart: 4111 1111 1111 1111 ile ödendi', 'IBAN: TR12 0006 4000 0011 2345 6789 01', 'TC kimlik no: 10000000146', 'Kurye: 0555 010 20 30', 'Ara: +90 532 555 01 23',
  'Toplantı 15.12.2026 saat 14.30, tutar 1.249,90 TL, sipariş 48213', 'Şifre: AB12CD ve token XY99ZZ11, pin 1234', ...tables.messages.map((m) => m.text)];
const ips = ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::1', '2001:db8::1', '2002::1', 'ff02::1',
  '93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111', '224.0.0.1', '240.0.0.1', '198.18.0.1', '192.0.2.1', 'example.com', '', '1.2.3', '::ffff:8.8.8.8', '0:0:0:0:0:ffff:10.0.0.1', '2001:0:1::1', '192.88.99.1', '203.0.113.9'];
const unsub = [['<https://liste.example.com/cik?u=1>, <mailto:cik@liste.example.com>', 'List-Unsubscribe=One-Click'], ['<mailto:unsubscribe@morningbrief.example.com?subject=unsubscribe>', ''], ['<http://k.example.org/cik>', 'List-Unsubscribe=One-Click'],
  ['<mailto:a%40b@c.example?subject=Bir%20konu&body=x+y>', ''], ['yok', ''], [null, ''], ['<mailto:bozuk>', ''], ...tables.messages.filter((m) => m.list_unsubscribe).map((m) => [m.list_unsubscribe, m.list_unsubscribe_post ? 'List-Unsubscribe=One-Click' : ''])];
const rules = [{ match: { from: 'a@b.example' }, category: 'invoice' }, { match: {}, category: 'other' }, { match: { from_domain: 'x.example' } }, { match: { subject_contains: 'x' }, actions: { archive: true } }, { match: { yok: 'x' }, category: 'other' },
  { match: { from: 'x' }, category: 'yok' }, { match: { from: 'x' }, actions: { sil: true } }, null, { match: { from: 5 }, category: 'other' }, { match: { from: 'x' }, actions: { star: false } }, { match: { from: 'x' }, actions: [] }];
const rm = [[{ match: { from_domain: '@Example.NET' } }, { from_email: 'elif@posta.example.net' }], [{ match: { from_domain: 'ample.net' } }, { from_email: 'elif@example.net' }], [{ match: { subject_contains: 'IŞIK' } }, { subject: 'ışık hızı' }],
  [{ match: { to: 'deniz' } }, { to: [{ email: 'Deniz@example.com' }] }], [{ match: { body_contains: 'x', from: 'a@b.example' } }, { from_email: 'A@b.example', text: 'y' }], [{ match: {} }, { from_email: 'a@b.example' }]];
const mock = [
  { task: 'summary', input: { messages: [{ from_name: 'Can', from_email: 'can@example.net', from_me: false, text: 'Tamam, oteli ben ayırtıyorum. Deniz, kaporayı sen gönderebilir misin? Kişi başı 1.000 TL.\n> alıntı satırı' }, { from_name: '', from_email: 'x@example.net', from_me: true, text: 'Uzun bir metin noktasız '.repeat(12) }] } },
  { task: 'draft', input: { messages: [{ from_name: 'Selin Aydın', text: 'Deniz merhaba, onay verir misin?' }], instruction: '', intent: 'accept' } },
  { task: 'draft', input: { messages: [{ from_name: 'Alex Morgan', text: 'Can you sign?' }], instruction: 'Tell him yes', intent: undefined } },
  { task: 'draft', input: { messages: [{ from_name: '', text: 'ok' }], instruction: 'Olur de', intent: 'later' } },
  { task: 'ask', input: { question: 'kapora ne kadar', candidates: [{ n: 1, subject: 'Kapadokya', from_name: 'Can', from_email: 'c@example.net', text: 'Kişi başı 1.000 TL! Sonra bakarız.' }, { n: 2, subject: 'b', from_name: '', from_email: 'd@example.net', text: 'x' }] } },
  { task: 'ask', input: { question: 'how much', candidates: [{ n: 1, subject: 'Deposit', from_name: '', from_email: 'c@example.net', text: 'no sentence end' }] } },
  { task: 'rule', input: { text: 'Sepetim postaları faturaya gitsin', senders: [{ name: 'Elif', email: 'e@example.net' }, { name: 'Sepetim', email: 'fatura@sepetim.example.com' }] } },
  { task: 'rule', input: { text: '"haftalık" geçenler bülten olsun', senders: [] } },
  { task: 'today', input: { candidates: [{ n: 1, waiting: true, from_name: 'A', from_email: 'a@example.net', text: 'Cuma gününe kadar döner misin?', subject: 's' }, { n: 2, waiting: false, from_name: '', from_email: 'b@example.net', text: 'Son tarih 15.12 unutma', subject: 's2' }, { n: 3, waiting: false, from_name: 'C', from_email: 'c@example.net', text: '', subject: 'yalnız konu' }] } },
  ...[null, 'tr', 'en', 'de'].map((language) => ({ task: 'today', input: { language, candidates: [
    { n: 1, waiting: true, from_name: 'Selin Aydın', from_email: 's@example.net', text: 'Yarın öğlene kadar onayını verebilir misin?', subject: 'Re: Re: Q4 raporu taslağı' },
    { n: 2, waiting: true, from_name: '', from_email: 'can@example.net', text: 'Kaporayı sen gönderebilir misin? cumaya kadar', subject: 'Fwd: Gezi?' },
    { n: 3, waiting: true, from_name: 'Alex Morgan', from_email: 'a@example.org', text: 'Hi, are you free tomorrow?', subject: 'Call' },
    { n: 4, waiting: true, from_name: 'Selin Aydın', from_email: 's@example.net', text: 'Tamam.', subject: '' },
    { n: 5, waiting: false, from_name: 'Banka', from_email: 'b@example.com', text: 'Hesabınızda olağan dışı hareket var.', subject: 'Güvenlik' },
    { n: 6, waiting: false, from_name: 'Liste', from_email: 'l@example.com', text: 'Yeni dönem başladı.', subject: 'Duyuru!' }] } })),
  ...['shorten', 'formal', 'friendly', 'fix', 'translate'].flatMap((mode) => [{ task: 'rewrite', input: { text: 'merhaba  dünya .  nasılsın ? iyi misin', mode, language: 'en' } }, { task: 'rewrite', input: { text: 'hello  world . how are you ? ıssız', mode, language: 'tr' } }]),
  { task: 'translate', input: { subject: 'Konu', text: 'Metin', language: 'en' } },
];
const names = [['a.PDF', ''], ['x', 'image/png'], ['rapor.xlsx', 'application/octet-stream'], ['davet.ics', 'text/calendar; method=REQUEST'], ['arsiv.tar.gz', ''], ['x.bin', 'application/zip'], ['', ''], ['not', 'text/plain'], ['v.mp4', ''], ['s.key', '']];
const plains = ['**kalın** [bağlantı](https://x.example) ![görsel](https://y.example/a.png) <b>etiket</b> <img src=x> düz', '  boşluklu  ', 'a < b ve c > d', '<notatag', 'x'.repeat(50)];
const addrs = [['a@b.example'], 'Ali Veli <ali@b.example>, "Soyad, Ad" <s@b.example>; c@d.example', [{ name: 'N', email: ' n@b.example ' }], ['bozuk'], [], null, ['<x@y.example>'], ['Ad <a@b.example>', 'b@c.example'], ['a@b'], [{ name: 'Sat\nır', email: 'a@b.example' }]];
const tryCall = (fn) => { try { return { ok: fn() }; } catch (e) { return { err: e.code || e.message }; } };
const mr = maskReversible('Kod: 482913, tel 0555 010 20 30, IBAN TR12 0006 4000 0011 2345 6789 01');
const vectors = {
  html: htmls.map((h) => ({ in: h, analyze: html.analyzeHtml(h), blocked: html.renderHtml(h, { cid }), shown: html.renderHtml(h, { cid, proxy, imgSrc: 'http://127.0.0.1:7878/img' }), text: html.htmlToText(h) })),
  query: queries.map((q) => ({ in: q, out: parseQuery(q) })), // tarihli süzgeç saat dilimine, göreli gün ana bağlı: vektörde yok (her motorun kendi testinde)
  question: ['Kapadokya gezisi için kapora ne kadar?', 'What did Alex say about the contract?', 've ile bir', '', 'IŞIK ışık İstanbul'].map((q) => ({ in: q, out: questionToFts(q) })),
  page: [[undefined, 50, 200], ['5', 50, 200], ['0', 50, 200], ['-3', 50, 200], ['2.9', 50, 200], ['999', 50, 200], ['abc', 8, 20], [null, 8, 20], ['', 8, 20]].map(([v, d, m]) => ({ in: [v ?? null, d, m], out: pageSize(v, d, m) })),
  otp: otp.map(([s, t]) => ({ in: [s, t], out: detectCode(s, t) })),
  auth: auth.map(([h, d]) => ({ in: [h, d], out: parseAuthResults(h, d) })),
  warn: warn.flatMap(([n, e, a]) => [false, true].map((mine) => ({ in: [n, e, a, mine], out: senderWarning({ from_name: n, from_email: e, auth_results: a }, { mine }) }))),
  ics: icsList.map((s) => ({ in: s, out: parseIcs(s) })),
  mask: masks.map((s) => ({ in: s, out: mask(s) })),
  mask_rev: { in: 'Kod: 482913, tel 0555 010 20 30, IBAN TR12 0006 4000 0011 2345 6789 01', text: mr.text, restored: mr.restore(`${mr.text} [KOD#9] [TELEFON#2]`) },
  ip: ips.map((s) => ({ in: s, out: isPublicAddress(s) })),
  unsub: unsub.map(([h, p]) => ({ in: [h, p], out: parseListUnsubscribe(h, p) })),
  rule_valid: rules.map((r) => ({ in: r, out: validateRule(r) })),
  rule_match: rm.map(([r, m]) => ({ in: [r, m], out: ruleMatches(r, m) })),
  classify: tables.messages.slice(0, 0), // başlıklar saklanmadığı için tohumdan yeniden üretilemez; aşağıdaki elle örnekler kullanılır
  classify_cases: [
    { m: { from_email: 'fatura@sepetim.example.com', subject: 'Faturanız hazır', text: 'x', headers: {}, to: [], attachments: [] } },
    { m: { from_email: 'bulten@x.example', subject: 'Haber', text: 'x', headers: { 'list-id': '<a>' }, to: [], attachments: [] } },
    { m: { from_email: 'no-reply@x.example', subject: 'Merhaba', text: 'x', headers: {}, to: [], attachments: [] } },
    { m: { from_email: 'x@y.example', subject: 'Merhaba', text: 'Doğrulama kodu 1234', headers: {}, to: [], attachments: [] } },
    { m: { from_email: 'elif@example.net', subject: 'Selam', text: 'Gelir misin?\n> eski soru?', headers: {}, to: [{ email: 'Deniz@example.com' }], attachments: [] } },
    { m: { from_email: 'elif@example.net', subject: 'Selam', text: 'Tamam.\n> eski soru?', headers: {}, to: [{ email: 'deniz@example.com' }], attachments: [] } },
    { m: { from_email: 'yabanci@example.net', subject: 'Selam', text: 'x?', headers: {}, to: [{ email: 'baska@example.com' }], attachments: [] } },
    { m: { from_email: 'kisi@example.net', subject: 'Belge', text: 'x', headers: { precedence: ' Bulk ' }, to: [], attachments: [{ filename: 'Invoice-1.pdf' }] } },
    { m: { from_email: 'ci@x.example', subject: 'Durum', text: 'ödeme alındı', headers: { 'auto-submitted': 'auto-generated' }, to: [], attachments: [] } },
    { m: { from_email: 'deniz@example.com', subject: 'Not', text: 'soru?', headers: {}, to: [{ email: 'deniz@example.com' }], attachments: [] } },
    { m: { from_email: 'kampanya@magaza.example.com', subject: 'Kış', text: 'İndirim https://magaza.example.com/k?utm=1', headers: {}, to: [{ email: 'deniz@example.com' }], attachments: [] } },
    { m: { from_email: 'bilgi@banka.example.com', subject: 'Giriş kodunuz', text: 'Kodunuz 482913. Siz değil misiniz?', headers: {}, to: [{ email: 'deniz@example.com' }], attachments: [] } },
    { m: { from_email: 'ayse@example.net', subject: 'Albüm', text: 'Burada: https://foto.example.com/a?id=7', headers: {}, to: [{ email: 'deniz@example.com' }], attachments: [] } },
    { m: { from_email: 'elif@example.net', subject: 'Davet: Toplantı', text: 'Gelir misin?', headers: {}, to: [{ email: 'deniz@example.com' }], attachments: [] } },
    { m: { from_email: 'elif@example.net', subject: 'Plan', text: 'Gelir misin?', headers: {}, to: [{ email: 'deniz@example.com' }], attachments: [{ filename: 'invite.ICS' }] } },
    { m: { from_email: 'elif@example.net', subject: 'Plan', text: 'Ne dersin?', headers: {}, to: [{ email: 'can@example.net' }], attachments: [] } },
    { m: { from_email: 'elif@example.net', subject: 'Rapor', text: 'Raporu LÜTFEN cumaya kadar gönder.', headers: {}, to: [{ email: 'deniz@example.com' }], attachments: [] } },
    { m: { from_email: 'alex@example.net', subject: 'Renewal', text: 'Could you sign it.\nOn Mon Alex wrote:\n> ok?', headers: {}, to: [{ email: 'deniz@example.com' }], attachments: [] } },
  ].map((c) => ({ in: c.m, out: classify({ ...c.m, headers: new Map(Object.entries(c.m.headers)) }, { myEmails: new Set(['deniz@example.com']), isContact: (e) => e === 'elif@example.net' }) })),
  mock: mock.map((r) => ({ in: r, out: mockComplete(r) })),
  kind: names.map(([f, m]) => ({ in: [f, m], out: kindOf(f, m) })),
  plain: plains.map((s) => ({ in: s, out: plain(s, 40) })),
  addr: addrs.map((a) => ({ in: a, out: tryCall(() => parseAddressList(a)) })),
};
fs.writeFileSync(path.join(out, 'tests/fixtures/vectors.json'), JSON.stringify(vectors));

// ---- şema ve şifreleme uyumu: Node'un oluşturduğu güncel veritabanı + anahtar dosyası ----
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-fixture-'));
const key = loadKey(dir);
const db = openDb(path.join(dir, 'kumru.db'));
db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('ai_key_enc', encrypt(key, 'uydurma-anahtar-çğış'));
db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('password_hash', hashPassword('dogru-parola-123'));
db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('undo_send_seconds', '25');
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
db.close();
fs.copyFileSync(path.join(dir, 'kumru.db'), path.join(out, 'tests/fixtures/node.db'));
fs.copyFileSync(path.join(dir, 'key'), path.join(out, 'tests/fixtures/node.key'));
fs.rmSync(dir, { recursive: true, force: true });
await app.close();
console.log(`tamam: ${tables.messages.length} posta, ${Object.values(vectors).reduce((n, v) => n + (Array.isArray(v) ? v.length : 1), 0)} vektör`);
