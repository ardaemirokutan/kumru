#!/usr/bin/env node
// Büyük kutu ölçümü: GreenMail'e N çeşitli posta yükler, Rust motorunu (release) ayrı veri klasörüyle açar ve ölçer.
// Kullanım: node core/tools/buyuk-kutu.mjs [N=5000] [--esik]   (--esik: eşik aşılırsa çıkış kodu 1; yalnız N=5000 için)
// Ortam: KUMRU_BIN (varsayılan ~/.cache/kumru-target-perf/release/kumru). Docker ister (tek konteyner: greenmail).
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const N = Number(process.argv.slice(2).find(a => /^\d+$/.test(a)) || 5000);
const ESIK = process.argv.includes('--esik');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BIN = process.env.KUMRU_BIN || path.join(os.homedir(), '.cache/kumru-target-perf/release/kumru');
const FOLDERS = 20;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => performance.now();
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]; };

// Eşikler: 2026-12-10 ölçümünün (5.000 posta: arama p95 22 ms, sayfa p95 18 ms, RSS 40 MB, eşitleme 28 sn, soğuk 140 ms) ~4-5 katı pay; yavaş makineyi değil gerilemeyi yakalar.
const ESIKLER = { aramaP95Ms: 100, sayfaP95Ms: 100, rssMB: 150, ilkEsitlemeSn: 90, soguk_baslatmaMs: 1000 };

// ---- Sahte posta üretimi (tohumlu, tekrarlanabilir)
let seed = 12345;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const pick = a => a[Math.floor(rnd() * a.length)];
const KELIME = 'fatura toplantı rapor sipariş proje bütçe ödeme kargo sunum öğle çalışma müşteri teklif sözleşme yarın acil lütfen onay güncelleme şikâyet iade çözüm özgür ığdır şişli çağrı'.split(' ');
const KISI = [['Ayşe Yılmaz', 'ayse@sirket.example.com'], ['Mehmet Öztürk', 'mehmet@ornek.example.org'], ['Selin Aydın', 'selin@sirket.example.com'], ['Çağlar Şahin', 'caglar@firma.example.net'], ['Destek', 'destek@magaza.example.com'], ['Bülten', 'bulten@haber.example.com']];
const cumle = n => Array.from({ length: n }, () => pick(KELIME)).join(' ');
const b64 = (buf, ) => Buffer.from(buf).toString('base64').replace(/.{76}/g, '$&\r\n');
const enc = s => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);
const rfcDate = d => d.toUTCString().replace('GMT', '+0000');
const imapDate = d => { const m = d.toUTCString().split(' '); return `${m[1]}-${m[2]}-${m[3]} ${m[4]} +0000`; };

function uret(i, klasorMsgIds) {
  const [ad, ep] = pick(KISI);
  const tarih = new Date(Date.UTC(2026, 11, 9, 12) - i * 3 * 3600e3 - Math.floor(rnd() * 3600e3)); // en yeni son indekse yakın
  const tur = i % 10; // 0-3 düz, 4-6 HTML, 7-8 ekli, 9 uzun konu
  let konu = cumle(2 + Math.floor(rnd() * 4));
  if (tur === 9) konu = cumle(40); // ~250 karakter
  const yanit = klasorMsgIds.length > 5 && rnd() < 0.3 ? pick(klasorMsgIds) : null;
  if (yanit) konu = 'Re: ' + konu;
  const id = `<kutu-${i}-${Math.floor(rnd() * 1e9)}@sirket.example.com>`;
  const govde = Array.from({ length: 3 + Math.floor(rnd() * 12) }, () => cumle(8 + Math.floor(rnd() * 14)) + '.').join('\r\n');
  const baslik = [`From: ${enc(ad)} <${ep}>`, 'To: ben@example.com', `Subject: ${enc(konu)}`, `Date: ${rfcDate(tarih)}`, `Message-ID: ${id}`, 'MIME-Version: 1.0',
    ...(yanit ? [`In-Reply-To: ${yanit}`, `References: ${yanit}`] : [])];
  const metin = (t, ct) => `Content-Type: ${ct}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(t)}`;
  const html = `<html><body><h2>${cumle(3)}</h2><p>${govde.replace(/\r\n/g, '</p><p>')}</p><table><tr><td><a href="https://ornek.example.com/x?u=${i}">${cumle(2)}</a></td></tr></table><img src="https://ornek.example.com/p.png"></body></html>`;
  let ham;
  if (tur >= 4 && tur <= 6) {
    ham = [...baslik, 'Content-Type: multipart/alternative; boundary="alt"', '', '--alt', metin(govde, 'text/plain'), '--alt', metin(html, 'text/html'), '--alt--', ''].join('\r\n');
  } else if (tur === 7 || tur === 8) {
    const ek = Buffer.alloc(2048 + Math.floor(rnd() * 20000)); for (let k = 0; k < ek.length; k++) ek[k] = Math.floor(rnd() * 256);
    ham = [...baslik, 'Content-Type: multipart/mixed; boundary="mix"', '', '--mix', metin(govde, 'text/plain'), '--mix',
      `Content-Type: application/pdf; name="belge-${i}.pdf"\r\nContent-Disposition: attachment; filename="belge-${i}.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(ek)}`, '--mix--', ''].join('\r\n');
  } else ham = [...baslik, metin(govde, 'text/plain'), ''].join('\r\n');
  return { id, ham, tarih };
}

// ---- Asgari IMAP istemcisi (CREATE + APPEND)
class Imap {
  constructor(port) { this.port = port; this.buf = ''; this.tag = 0; }
  async baglan() {
    this.s = net.connect(this.port, '127.0.0.1'); this.s.setEncoding('latin1');
    this.s.on('data', d => { this.buf += d; this.uyan?.(); });
    const yok = new Promise((_, rej) => { this.s.on('error', rej); this.s.on('close', () => rej(new Error('bağlantı kapandı'))); setTimeout(() => rej(new Error('selam gelmedi')), 3000).unref(); });
    await Promise.race([this.bekle(/^\* OK[^\n]*\r\n/), yok]);
  }
  bekle(re) {
    return new Promise(res => { const dene = () => { const m = re.exec(this.buf); if (m) { this.buf = this.buf.slice(m.index + m[0].length); this.uyan = null; res(m[0]); } else this.uyan = dene; }; dene(); });
  }
  async komut(c, literal) {
    const t = `A${++this.tag}`;
    this.s.write(`${t} ${c}\r\n`, 'latin1');
    if (literal != null) { await this.bekle(/^\+[^\n]*\r\n/m); this.s.write(literal + '\r\n', 'latin1'); }
    const son = await this.bekle(new RegExp(`^${t} (OK|NO|BAD)[^\\n]*\\r\\n`, 'm'));
    if (!/OK/.test(son)) throw new Error(`${c.slice(0, 40)} -> ${son}`);
  }
  kapat() { this.s.end(); }
}

// ---- Yardımcılar
const run = (c, a) => execFileSync(c, a, { encoding: 'utf8' }).trim();
async function motorAc(dir, port0) {
  const t0 = now();
  const p = spawn(BIN, ['--no-open', '--port', '0', '--print-ready', '--exit-on-stdin-close', '--web', path.join(ROOT, 'web'), '--data', dir], { stdio: ['pipe', 'pipe', 'pipe'] });
  let err = ''; p.stderr.on('data', d => (err += d));
  const ready = await new Promise((res, rej) => {
    let b = ''; p.stdout.on('data', d => { b += d; const l = b.split('\n')[0]; if (b.includes('\n')) res(JSON.parse(l)); });
    p.on('exit', c => rej(new Error(`motor çıktı ${c}: ${err}`)));
  });
  const readyMs = now() - t0;
  const api = { origin: ready.origin, cookie: '', pid: p.pid, proc: p, readyMs };
  const r = await fetch(`${ready.origin}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ready.origin }, body: JSON.stringify({ key: ready.key }) });
  api.cookie = r.headers.get('set-cookie').split(';')[0];
  api.get = async u => { const x = await fetch(ready.origin + u, { headers: { cookie: api.cookie } }); if (!x.ok) throw new Error(`${u} ${x.status}`); return x.json(); };
  api.post = async (u, b) => { const x = await fetch(ready.origin + u, { method: 'POST', headers: { 'content-type': 'application/json', origin: ready.origin, cookie: api.cookie }, body: JSON.stringify(b) }); return { status: x.status, json: await x.json() }; };
  api.loginMs = now() - t0;
  api.kapat = async () => { p.stdin.end(); await new Promise(r => p.on('exit', r)); };
  return api;
}
const rssMB = (pid, k = 'VmHWM') => Number(fs.readFileSync(`/proc/${pid}/status`, 'utf8').match(new RegExp(`${k}:\\s+(\\d+) kB`))[1]) / 1024;
const dbBoyut = dir => ['kumru.db', 'kumru.db-wal', 'kumru.db-shm'].reduce((t, f) => t + (fs.existsSync(path.join(dir, f)) ? fs.statSync(path.join(dir, f)).size : 0), 0) / 1048576;

// ---- Ana akış
const yuk = fs.readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).join(' ');
const uptime = run('uptime');
if (!fs.existsSync(BIN)) throw new Error(`motor ikilisi yok: ${BIN}`);
const imapPort = 20000 + Math.floor(Math.random() * 9000), smtpPort = imapPort + 1;
const ad = `kumru-kutu-${process.pid}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kumru-kutu-'));
const temizle = () => { try { run('docker', ['rm', '-f', ad]); } catch {} fs.rmSync(dir, { recursive: true, force: true }); };
process.on('SIGINT', () => { temizle(); process.exit(130); });
let sonuc;
try {
  run('docker', ['run', '-d', '--rm', '--name', ad, '-p', `127.0.0.1:${smtpPort}:3025`, '-p', `127.0.0.1:${imapPort}:3143`, '-e',
    'GREENMAIL_OPTS=-Dgreenmail.setup.test.smtp -Dgreenmail.setup.test.imap -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=ben:sifre123@example.com', 'greenmail/standalone:2.1.9']);
  for (let i = 0; ; i++) { try { const c = new Imap(imapPort); await c.baglan(); c.kapat(); break; } catch { if (i > 90) throw new Error('GreenMail açılmadı'); await sleep(1000); } }

  // Yükleme
  const tY = now();
  const c = new Imap(imapPort); await c.baglan();
  await c.komut('LOGIN ben sifre123');
  const klasor = ['INBOX', ...Array.from({ length: FOLDERS - 1 }, (_, k) => `Klasor${String(k + 1).padStart(2, '0')}`)];
  for (const k of klasor.slice(1)) await c.komut(`CREATE ${k}`);
  const idler = klasor.map(() => []);
  let bayt = 0;
  for (let i = 0; i < N; i++) {
    const f = i % FOLDERS, m = uret(i, idler[f]);
    idler[f].push(m.id); bayt += m.ham.length;
    await c.komut(`APPEND ${klasor[f]} () "${imapDate(m.tarih)}" {${Buffer.byteLength(m.ham, 'latin1')}}`, m.ham);
  }
  c.kapat();
  const yukleSn = (now() - tY) / 1000;

  // İlk eşitleme
  const m1 = await motorAc(dir);
  const hesap = { provider: 'other', name: 'Ben', email: 'ben@example.com', username: 'ben', password: 'sifre123',
    imap: { host: '127.0.0.1', port: imapPort, security: 'none' }, smtp: { host: '127.0.0.1', port: smtpPort, security: 'none' } };
  const t0 = now();
  const ek = await m1.post('/api/accounts', hesap);
  if (ek.status !== 200) throw new Error(`hesap eklenemedi: ${JSON.stringify(ek.json)}`);
  let ilk50 = null, tamami = null, toplam = 0;
  while (tamami == null) {
    if (now() - t0 > 600e3) throw new Error(`eşitleme zaman aşımı (toplam=${toplam})`);
    toplam = (await m1.get('/api/folders')).folders.reduce((t, f) => t + (f.total || 0), 0);
    if (ilk50 == null && toplam >= 50) {
      const l = await m1.get('/api/threads?box=all&limit=50');
      if (l.threads.length >= 50) ilk50 = now() - t0;
    }
    if (toplam >= N) tamami = now() - t0; else await sleep(100);
  }
  const rssEsitleme = rssMB(m1.pid);

  // Liste sayfalama (box=all, sayfa 50), 2 tur
  const sayfa = []; let sayfaSayisi = 0, gorulen = 0;
  for (let tur = 0; tur < 2; tur++) {
    let cur = null;
    do {
      const t = now();
      const r = await m1.get(`/api/threads?box=all&limit=50${cur ? `&cursor=${encodeURIComponent(cur)}` : ''}`);
      sayfa.push(now() - t); if (tur === 0) { sayfaSayisi++; gorulen += r.threads.length; }
      cur = r.next_cursor;
    } while (cur);
  }

  // Arama: 10 sorgu x 5 tekrar
  const SORGULAR = ['fatura', 'toplantı', 'from:ayse', 'subject:rapor', 'has:attachment', 'bütçe sunum', 'is:unread kargo', 'in:inbox sipariş', 'after:2026-10-01 proje', 'çağrı'];
  const arama = {}; const tum = [];
  for (const q of SORGULAR) {
    await m1.get(`/api/threads?box=all&limit=50&q=${encodeURIComponent(q)}`); // ısınma
    const ms = []; let n = 0;
    for (let k = 0; k < 5; k++) { const t = now(); const r = await m1.get(`/api/threads?box=all&limit=50&q=${encodeURIComponent(q)}`); ms.push(now() - t); n = r.threads.length; }
    arama[q] = { sonuc: n, ortMs: ms.reduce((a, b) => a + b, 0) / ms.length }; tum.push(...ms);
  }
  const rssTepe = rssMB(m1.pid);
  await m1.kapat();
  const dbMB = dbBoyut(dir);

  // Soğuk başlatma
  const m2 = await motorAc(dir);
  const tl = now();
  const ilkListe = await m2.get('/api/threads?box=inbox&limit=50');
  const sogukListeMs = now() - tl;
  const sogukMs = m2.loginMs + sogukListeMs;
  const rssSoguk = rssMB(m2.pid, 'VmRSS');
  await m2.kapat();

  sonuc = {
    n: N, klasor: FOLDERS, yukleSn, hamMB: bayt / 1048576, yuk, uptime,
    ilk50Ms: ilk50, tamamiSn: tamami / 1000, rssEsitlemeMB: rssEsitleme, rssTepeMB: rssTepe, dbMB,
    aramaP50Ms: pct(tum, 50), aramaP95Ms: pct(tum, 95), aramaMaxMs: Math.max(...tum), arama,
    sayfaSayisi, gorulenKonusma: gorulen, sayfaP50Ms: pct(sayfa, 50), sayfaP95Ms: pct(sayfa, 95), sayfaMaxMs: Math.max(...sayfa),
    sogukHazirMs: m2.readyMs, sogukIlkListeMs: sogukMs, sogukRssMB: rssSoguk, sogukListeSayisi: ilkListe.threads.length,
  };
} finally { temizle(); }

console.log(JSON.stringify(sonuc, null, 2));
if (ESIK && N === 5000) {
  const ihlal = [];
  if (sonuc.aramaP95Ms > ESIKLER.aramaP95Ms) ihlal.push(`arama p95 ${sonuc.aramaP95Ms.toFixed(0)} ms > ${ESIKLER.aramaP95Ms}`);
  if (sonuc.sayfaP95Ms > ESIKLER.sayfaP95Ms) ihlal.push(`sayfa p95 ${sonuc.sayfaP95Ms.toFixed(0)} ms > ${ESIKLER.sayfaP95Ms}`);
  if (sonuc.rssTepeMB > ESIKLER.rssMB) ihlal.push(`RSS ${sonuc.rssTepeMB.toFixed(0)} MB > ${ESIKLER.rssMB}`);
  if (sonuc.tamamiSn > ESIKLER.ilkEsitlemeSn) ihlal.push(`eşitleme ${sonuc.tamamiSn.toFixed(0)} sn > ${ESIKLER.ilkEsitlemeSn}`);
  if (sonuc.sogukIlkListeMs > ESIKLER.soguk_baslatmaMs) ihlal.push(`soğuk başlatma ${sonuc.sogukIlkListeMs.toFixed(0)} ms > ${ESIKLER.soguk_baslatmaMs}`);
  if (ihlal.length) { console.error('EŞİK AŞILDI:\n' + ihlal.join('\n')); process.exit(1); }
  console.error('eşikler geçti');
}
