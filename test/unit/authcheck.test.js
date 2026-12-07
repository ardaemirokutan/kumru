// Sahtecilik uyarısı: Authentication-Results ayrıştırma + görünen ad / alan adı çelişkisi. Yanlış alarm sınırları da sınanır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAuthResults, senderWarning } from '../../src/authcheck.js';

const w = (from_name, from_email, auth_results = null) => senderWarning({ from_name, from_email, auth_results });
const AR_PASS = 'mx.example.com; dkim=pass header.i=@banka.example.com header.d=banka.example.com; spf=pass smtp.mailfrom=banka.example.com; dmarc=pass (p=REJECT) header.from=banka.example.com';

test('uyarı yok: kimliği doğrulanmış ya da doğrulama bilgisi olmayan sıradan posta', () => {
  assert.equal(w('Elif Kaya', 'elif@example.net', AR_PASS), null);
  assert.equal(w('Elif Kaya', 'elif@example.net'), null, 'başlık yoksa uyarı yok');
  assert.equal(w('Bülten', 'bulten@liste.example.org', 'mx.example.com; spf=softfail smtp.mailfrom=x.example.org; dkim=none'), null, 'softfail/none uyarı değildir');
  assert.equal(w('Liste', 'a@liste.example.org', 'mx.example.com; spf=fail smtp.mailfrom=esp.example.net; dkim=pass header.d=liste.example.org'), null, 'hizalı DKIM geçtiyse SPF fail uyarı değildir (iletilmiş posta)');
});

test('uyarı: DMARC fail, SPF/DKIM fail', () => {
  assert.deepEqual(w('Banka', 'guvenlik@banka.example.com', 'mx.example.com; spf=fail smtp.mailfrom=kotu.example.net; dkim=none; dmarc=fail header.from=banka.example.com'), { level: 'danger', reasons: ['dmarc_fail'] });
  assert.deepEqual(w('Ali', 'ali@example.net', 'mx.example.com; spf=fail smtp.mailfrom=example.net; dkim=none'), { level: 'warning', reasons: ['spf_fail'] });
  assert.deepEqual(w('Ali', 'ali@example.net', 'mx.example.com; dkim=fail header.d=example.net; spf=none'), { level: 'warning', reasons: ['dkim_fail'] });
});

test('Authentication-Results: gönderenin denetimindeki değerler sonucu değiştiremez', () => {
  // özellik değerine ve yoruma gömülmüş sahte "pass"
  const forged = 'mx.example.com; spf=fail smtp.mailfrom="x dmarc=pass spf=pass"@kotu.example.net; dkim=none (dkim=pass); dmarc=fail (dmarc=pass) header.from=banka.example.com';
  assert.deepEqual(parseAuthResults(forged, 'banka.example.com'), { spf: 'fail', dkim: 'none', dmarc: 'fail' });
  assert.equal(w('Banka', 'a@banka.example.com', forged).reasons[0], 'dmarc_fail');
  // ayraçsız özellik değeri
  assert.equal(parseAuthResults('mx.example.com; spf=fail smtp.mailfrom=dmarc=pass@kotu.example.net', 'x.example').dmarc, null);
  // DMARC'ta fail, pass'e üstündür
  assert.equal(parseAuthResults('mx.example.com; dmarc=pass header.from=a.example; dmarc=fail header.from=a.example', 'a.example').dmarc, 'fail');
  // DKIM pass yalnız From alanıyla hizalı imzada sayılır
  assert.equal(parseAuthResults('mx.example.com; dkim=pass header.d=kotu.example.net; dkim=fail header.d=banka.example.com', 'banka.example.com').dkim, 'fail');
  assert.equal(parseAuthResults('mx.example.com; dkim=fail header.d=x.example.net; dkim=pass header.d=posta.banka.example.com', 'banka.example.com').dkim, 'pass');
  assert.deepEqual(w('Ali', 'ali@banka.example.com', 'mx.example.com; spf=fail smtp.mailfrom=banka.example.com; dkim=pass header.d=kotu.example.net').reasons, ['spf_fail']);
  // authserv-id sonuç sayılmaz; sürüm numarası atlanır
  assert.deepEqual(parseAuthResults('spf=pass.example.com 1; spf=fail smtp.mailfrom=a.example', 'a.example'), { spf: 'fail', dkim: null, dmarc: null });
  assert.deepEqual(parseAuthResults('mx.example.com; none', 'a.example'), { spf: null, dkim: null, dmarc: null });
});

test('görünen ad çelişkisi: marka adı + ilgisiz alan; alt alan adına saklanan marka da yakalanır', () => {
  assert.deepEqual(w('PayPal', 'destek@odeme-dogrulama.example.net'), { level: 'warning', reasons: ['brand_mismatch'], claimed: 'paypal' });
  assert.equal(w('PayPal Güvenlik', 'x@paypal.kotu-site.example').claimed, 'paypal', 'marka yalnız kayıtlı alan adında aranır, alt alan adında değil');
  assert.equal(w('PayPal', 'x@paypal.com.kotu.example.org').claimed, 'paypal');
  assert.equal(w('Garanti', 'x@garanti.kotu.example.com.tr')?.claimed, 'garanti');
  assert.equal(w('PayPal', 'service@paypal.com'), null);
  assert.equal(w('PayPal', 'service@mail.paypal.co.uk'), null);
  assert.equal(w('Garanti BBVA', 'bilgi@garantibbva.com.tr'), null);
  assert.equal(w('e-Devlet', 'bilgi@turkiye.gov.tr'), null);
  assert.equal(w('Google', 'no-reply@accounts.google.com'), null);
  assert.equal(w('Ali (Google Cloud ekibinden)', 'ali@example.net'), null, 'marka adın başında değilse uyarı yok');
  assert.equal(w('Applegate Çiftliği', 'x@example.org'), null, 'sözcük sınırı');
  assert.deepEqual(w('destek@banka.example.com', 'x@baska.example.net'), { level: 'danger', reasons: ['name_address_mismatch'] });
  assert.equal(w('ali@example.net', 'ali@posta.example.net'), null, 'aynı kuruluşun alt alanı çelişki değildir');
  assert.equal(w('PayPal', 'x@kotu.example.net', 'mx.example.com; dmarc=fail').level, 'danger');
  assert.equal(senderWarning({ from_name: 'PayPal', from_email: 'ben@example.com' }, { mine: true }), null);
});
