# Kumru API sözleşmesi (v0.1)

Sunucu `node bin/kumru.js` ile açılır ve aynı kökten hem arayüzü (`web/` klasörü, statik) hem `/api/*` uçlarını sunar. Arayüz bu dosyadan başka bir şey okumadan yazılabilmelidir. Denemek için: `node bin/kumru.js --demo --no-open --port 7878` (ağ kullanmaz, diske yazmaz, her açılışta aynı uydurma kutu).

## 1. Genel kurallar

- Tüm gövdeler JSON (`Content-Type: application/json`), tüm zamanlar **epoch milisaniye** (sayı).
- Başarılı yanıt `200` + JSON. Gövdesi olmayan işlemler `{"ok": true}` döner.
- Hata biçimi her yerde aynıdır:
  ```json
  {"error": {"code": "bad_request", "message": "İnsan okuyabilir Türkçe açıklama"}}
  ```
  Arayüz dile göre metin göstermek için `code` alanını kullanmalı, `message` yalnız yedek metindir. Bazı hatalar ek alan taşır (ör. `connection_failed` içinde `imap` ve `smtp`).

  | HTTP | code | Anlamı |
  |---|---|---|
  | 400 | `bad_request`, `bad_json`, `bad_address`, `bad_rule`, `insecure_not_allowed`, `no_unsubscribe`, `no_one_click`, `no_mailto`, `ai_config`, `ai_key_required` | İstek hatalı |
  | 401 | `unauthorized`, `bad_credentials` | Oturum yok / giriş bilgisi yanlış |
  | 403 | `bad_origin`, `bad_host`, `bad_signature`, `blocked_address`, `ai_feature_disabled` | Güvenlik reddi |
  | 404 | `not_found` | Kayıt ya da uç nokta yok |
  | 405 | `method_not_allowed` | Yol var, yöntem yanlış |
  | 409 | `account_exists`, `too_late`, `folder_missing`, `ai_not_configured` | Durum uygun değil |
  | 413 | `too_large` | Gövde sınırı aşıldı (JSON 5 MB, yükleme 25 MB) |
  | 415 | `not_an_image` | Görsel vekili: yanıt görsel değil |
  | 422 | `connection_failed` | Posta sunucusuna bağlanılamadı (ayrıntı gövdede) |
  | 429 | `too_many_attempts` | 5 hatalı girişten sonra 1 dakika kilit |
  | 502 | `upstream_error`, `unsubscribe_failed`, `ai_unreachable`, `ai_auth`, `ai_rate_limited`, `ai_model_not_found`, `ai_provider_error`, `ai_refused`, `ai_truncated`, `ai_bad_output` | Dış sunucu / model hatası |
  | 500 | `internal` | Beklenmeyen hata |

- Kimlik (id) alanları tam sayıdır. Adres nesnesi her yerde `{"name": "Elif Kaya", "email": "elif@example.net"}` biçimindedir.
- Kategoriler (bölünmüş gelen kutusu sekmeleri): `important` (Önemli), `other` (Diğer), `newsletter` (Bülten), `notification` (Bildirim), `invoice` (Fatura).
- Klasör rolleri: `inbox`, `drafts`, `sent`, `archive`, `spam`, `trash` ya da `null` (kullanıcı klasörü).

## 2. Kimlik doğrulama

Tek kullanıcılıdır. Her `/api/*` çağrısı (aşağıdaki üç oturum ucu dışında) oturum çerezi ister; yoksa `401 unauthorized`.

### Akış

1. Kumru açılırken terminale şunu yazar ve tarayıcıyı bu adresle açar:
   `http://127.0.0.1:7878/#key=<açılış anahtarı>`
   Anahtar **URL parçasındadır** (`#`), bu yüzden sunucuya, günlüklere ya da `Referer` başlığına gitmez. **Tek kullanımlıktır ve 5 dakika geçerlidir.**
2. Arayüz açılışta şunu yapmalıdır:
   - `location.hash` içinde `key` varsa: `POST /api/login {"key": "..."}` gönder, sonra `history.replaceState(null, '', '/')` ile anahtarı adres çubuğundan sil.
   - Ardından `GET /api/session` ile durumu oku. `authenticated: false` ise giriş ekranı göster: `password_login: true` ise parola kutusu; değilse "Kumru'yu yeniden başlatıp terminaldeki yeni bağlantıyı açın" açıklaması.
3. Başarılı giriş `Set-Cookie: kumru_session=...; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000` döner (30 gün; HTTPS vekili arkasında `Secure` eklenir). Çerezi JavaScript okuyamaz; `fetch` aynı kökene kendiliğinden gönderir.

Tarayıcı açılamayan ortamlar (`--no-open`, uzak sunucu): kullanıcı terminaldeki bağlantıyı 5 dakika içinde kendisi açar (uzak makinede SSH tüneliyle `ssh -L 7878:127.0.0.1:7878`), ya da `kumru --set-password` ile parola belirleyip parolayla girer. `--host 0.0.0.0` gibi ağa açık kipte açılış anahtarı **kapalıdır**, yalnız parola çalışır; parola yoksa sunucu açılmaz.

### `GET /api/session` (çerez istemez)
```json
{"authenticated": true, "password_login": false, "demo": true, "version": "0.1.0"}
```

### `POST /api/login` (çerez istemez)
İstek: `{"key": "<açılış anahtarı>"}` ya da `{"password": "<parola>"}`. Yanıt: `{"ok": true}` + çerez. Hata: `401 bad_credentials`, `429 too_many_attempts`.

### `POST /api/logout`
Çerezi siler. Yanıt: `{"ok": true}`.

### Origin / Host denetimi (arayüzün bilmesi gereken)
- Değiştirici istekler (`POST`, `PUT`, `PATCH`, `DELETE`) **`Origin` başlığı taşımak zorundadır** ve bu, sayfanın kendi kökeni olmalıdır; tarayıcı `fetch` bunu kendiliğinden ekler. `curl` ile denerken `-H 'Origin: http://127.0.0.1:7878'` ekleyin. Aksi `403 bad_origin`.
- `Host` başlığı `127.0.0.1`, `localhost`, `[::1]` ya da `--allowed-host` ile verilen ad değilse `403 bad_host` (DNS rebinding koruması).
- Sandbox'lı e-posta iframe'inden API çağrılamaz (kökeni `null`); bu bilerek böyledir.

## 3. Canlı güncellemeler (SSE)

`GET /api/events` (`text/event-stream`). `new EventSource('/api/events')` yeterlidir. Olaylar yalnız "bir şey değişti" der; arayüz ilgili listeyi yeniden çeker.

| Olay | `data` | Ne zaman | Arayüz ne yapmalı |
|---|---|---|---|
| `hello` | `{}` | Bağlantı kurulunca | - |
| `mail` | `{"thread_ids": [12, 40]}` ya da `{}` | Posta geldi/değişti/taşındı, bayrak, kategori, screener kararı | Açık listeyi ve `/api/folders` sayılarını yenile; `thread_ids` varsa yalnız onları |
| `snooze` | `{"thread_ids": [7]}` | Ertelenen konuşma geri döndü | Gelen kutusunu yenile (konuşma `woke: true` ile başta) |
| `outbox` | `{"id": 3, "status": "queued" \| "sent" \| "failed" \| "cancelled", "error"?: "...", "rejected"?: ["yok@example.net"]}` | Gönderim kuyruğu değişti | "Gönderildi / Geri al" bildirimi, kuyruk rozetini yenile; `failed` ise nedeni gösterin (§9) |
| `sync` | `{"account_id": 1, "state": "syncing" \| "idle" \| "error", "error"?: {"code", "message"}}` | Hesap eşitleme durumu | Durum göstergesi; `error.code` §4'teki bağlantı kodlarıdır |
| `accounts` | `{}` | Hesap eklendi/silindi/değişti | `/api/accounts` ve `/api/folders` yenile |
| `settings` | `{}` | Ayar değişti (başka sekmeden) | `/api/settings` yenile |

25 saniyede bir `: ping` yorum satırı gelir.

## 4. Hesaplar

### `GET /api/providers`
Kurulum ekranı için ön ayarlar ve uygulama şifresi adımları.
```json
{
  "providers": [
    {"id": "gmail", "name": "Gmail",
     "imap": {"host": "imap.gmail.com", "port": 993, "security": "tls"},
     "smtp": {"host": "smtp.gmail.com", "port": 465, "security": "tls"},
     "help_url": "https://support.google.com/accounts/answer/185833",
     "help": {"tr": ["Google hesabında 2 adımlı doğrulamayı açın.", "..."], "en": ["Turn on 2-Step Verification ...", "..."]}},
    {"id": "icloud", "...": "..."}, {"id": "fastmail", "...": "..."}, {"id": "yahoo", "...": "..."},
    {"id": "other", "name": "Diğer / Other", "imap": null, "smtp": null, "help_url": null, "help": {"tr": ["..."], "en": ["..."]}}
  ],
  "unsupported": {"tr": "Outlook.com ve Microsoft 365 yalnız OAuth ile giriş kabul ediyor; Kumru v0.1 bunları henüz desteklemiyor.", "en": "..."}
}
```
`unsupported` metni kurulum ekranında açıkça gösterilmelidir. `security`: `tls` (doğrudan TLS), `starttls`, `none` (yalnız `127.0.0.1`/`localhost` sunucuları için kabul edilir; ör. Proton Bridge).

### `POST /api/accounts/test` - kaydetmeden bağlantıyı sına
İstek (ön ayarlı sağlayıcı):
```json
{"provider": "gmail", "email": "ad@example.com", "password": "uygulama şifresi", "name": "Görünen Ad"}
```
İstek (`other`): ayrıca `"imap": {"host", "port", "security"}`, `"smtp": {...}` zorunlu; `"username"` isteğe bağlı (varsayılan e-posta adresi). `name` isteğe bağlıdır.

Yanıt (her zaman 200; sonuç gövdededir):
```json
{"ok": false, "is_gmail": false,
 "imap": {"ok": false, "code": "auth_failed", "message": "Sunucu kullanıcı adını ya da şifreyi kabul etmedi. Normal şifre yerine uygulama şifresi gerekebilir.", "detail": "sunucunun kendi yanıtı (kısaltılmış)"},
 "smtp": {"ok": true}}
```
Bağlantı hata kodları: `auth_failed`, `host_not_found`, `connect_failed`, `tls_error`, `timeout`, `unknown`. Arayüz koda göre yerelleştirilmiş neden + ne yapılacağını göstermelidir (`auth_failed` için sağlayıcının `help` adımlarına geri gönderin).

### `POST /api/accounts` - sına, kaydet, eşitlemeyi başlat
İstek gövdesi `test` ile aynı. Yanıt: `{"account": <hesap>}`. Hata: `422 connection_failed` (gövdede `imap` ve `smtp` nesneleri, yukarıdaki biçimde), `409 account_exists`. İlk eşitleme arka planda yürür; ilerleme `sync` ve `mail` olaylarıyla gelir.

Hesap nesnesi (şifre asla dönmez):
```json
{"id": 1, "name": "Deniz Yılmaz", "email": "deniz@example.com", "provider": "other", "username": "deniz@example.com",
 "signature": "Deniz", "is_gmail": false,
 "imap": {"host": "imap.example.com", "port": 993, "security": "tls"},
 "smtp": {"host": "smtp.example.com", "port": 465, "security": "tls"}}
```

### `GET /api/accounts` → `{"accounts": [<hesap>, ...]}`
### `PATCH /api/accounts/:id` - yalnız `name` ve `signature` → `{"account": <hesap>}`
İmza düz metindir; yazma penceresi açılırken arayüz gövdeye ekler (bkz. §8 `prefill.signature`).
### `DELETE /api/accounts/:id` - hesabı ve yerel postalarını siler (sunucudaki postalara dokunmaz) → `{"ok": true}`
### `POST /api/accounts/:id/sync` - şimdi eşitle → `{"ok": true}` (sonuç `sync` olayıyla)

## 5. Klasörler ve sayılar

### `GET /api/folders`
```json
{
  "folders": [
    {"id": 1, "account_id": 1, "path": "INBOX", "name": "Gelen Kutusu", "role": "inbox", "synced": true, "total": 32, "unread": 16}
  ],
  "counts": {
    "inbox": {"important": 7, "invoice": 4, "newsletter": 3, "notification": 5},
    "screener": 3, "snoozed": 1, "starred": 1, "outbox": 1, "drafts": 1
  }
}
```
`counts.inbox`: sekme başına **okunmamış konuşma** sayısı (olmayan sekme anahtarı 0 sayılır). `screener`: onay bekleyen gönderici sayısı. `outbox`: kuyruktaki + başarısız gönderimler. `name` sunucudaki addır; rolü olan klasörlerin adını arayüz kendi dilinde göstermelidir.

### `POST /api/folders/:id/older` - daha eski postaları indir
İstek: `{"count": 500}` (isteğe bağlı; varsayılan `sync_limit` ayarı). Yanıt: `{"loaded": 120}` (0 = daha eski posta yok). İlk eşitleme klasör başına son `sync_limit` (500) postayı alır; liste sonuna gelindiğinde "daha eskileri getir" düğmesi bunu çağırır.

## 6. Konuşma listesi ve arama

### `GET /api/threads`
| Parametre | Değer |
|---|---|
| `box` | `inbox` (varsayılan), `starred`, `snoozed`, `screener`, `all`, `sent`, `drafts`, `archive`, `trash`, `spam`, `folder` |
| `folder_id` | `box=folder` iken klasör id'si |
| `account_id` | Yoksa **birleşik** (tüm hesaplar) |
| `tab` | Yalnız `box=inbox` iken kategori süzgeci (`important` ...). Yoksa tüm sekmeler |
| `q` | Arama (aşağıda). Her kutuyla birleşir; "her yerde ara" için `box=all` |
| `limit` | 1-200, varsayılan 50 |
| `cursor` | Önceki yanıtın `next_cursor` değeri |

Yanıt:
```json
{
  "threads": [
    {"id": 20, "account_id": 2, "subject": "Q4 raporu taslağı",
     "snippet": "Deniz, sunum perşembe sabahı. Yarın öğlene kadar son onayını verebilir misin? ...",
     "participants": [{"name": "Selin Aydın", "email": "selin@sirket.example.com"}, {"name": "Deniz Yılmaz", "email": "deniz.yilmaz@example.org"}],
     "count": 4, "unread": true, "flagged": false, "has_attachments": true,
     "date": 1796667497000, "sort_date": 1796667497000,
     "category": "important", "needs_reply": true,
     "snoozed_until": null, "woke": false, "folder_roles": ["inbox", "sent"]}
  ],
  "next_cursor": "1796401690000:19"
}
```
- Sıra: en yeni üstte (`sort_date`; ertelemeden dönenler dönüş anına göre başa gelir ve `woke: true` taşır).
- `next_cursor` `null` ise son sayfadır. Sonsuz kaydırmada aynı parametreler + `cursor` ile çağırın.
- `needs_reply`: "yanıt bekliyor" işareti: son gelen posta bir kişiden ve soru içeriyor, yanıtlanmamış ve konuşmada son postayı kullanıcı yazmamış. `count`: konuşmadaki posta sayısı. `folder_roles`: konuşmanın postalarının bulunduğu klasör rolleri.
- `box=inbox` ertelenmiş, onay bekleyen (screener) ve reddedilmiş göndericilerin postalarını **içermez**. `box=all` çöp ve spam dışındaki her şeydir.
- Yerel taslaklar ayrı uçtadır (`/api/drafts`); `box=drafts` yalnız sunucudaki Taslaklar klasörünü gösterir.

### Arama sözdizimi (`q`)
Boşlukla ayrılan her parça VE ile birleşir. Düz sözcükler gönderen, konu ve gövdede **önek** olarak aranır (SQLite FTS5; büyük/küçük harf ve aksan duyarsız). Tırnak içi ifade tek parça sayılır.

| Süzgeç | Anlamı |
|---|---|
| `from:elif`, `to:can`, `subject:fatura`, `subject:"q4 raporu"` | Alanda geçen metin |
| `has:attachment` (ya da `has:ek`) | Eki olanlar |
| `is:unread`, `is:read`, `is:starred` (Türkçe: `okunmamış`, `okunmuş`, `yıldızlı`) | Durum |
| `in:inbox` / `sent` / `drafts` / `archive` / `trash` / `spam` | Klasör rolü |
| `category:invoice` | Kategori |
| `after:2026-12-01`, `before:2026-12-31` | Tarih (yerel gün) |

Örnek: `GET /api/threads?box=all&q=from%3Asepetim%20has%3Aattachment%20fatura`

## 7. Konuşma ayrıntısı ve e-posta HTML'ini güvenli gösterme

### `GET /api/threads/:id`
Parametre: `images=1` → bu görüntülemede uzak görseller vekil üzerinden açılır (kullanıcı "Görselleri göster"e bastığında yeniden çağırın).

```json
{
  "thread": {"id": 19, "...": "liste öğesiyle aynı alanlar"},
  "messages": [
    {"id": 25, "account_id": 1, "folder_id": 1, "folder_role": "inbox", "msgid": "<demo-foto@example.com>",
     "from": {"name": "Mehmet Öz", "email": "mehmet@example.net"},
     "to": [{"name": "Deniz Yılmaz", "email": "deniz@example.com"}], "cc": [], "reply_to": [],
     "subject": "Geçen haftaki fotoğraflar", "date": 1796401690000,
     "seen": true, "flagged": false, "answered": false,
     "text": "Fotoğraflar ekte, en güzeli ilki bence.",
     "html_view": "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'\">...",
     "remote_images": 0, "trackers": 0, "images_shown": false,
     "attachments": [
       {"id": 3, "filename": "kapak.png", "mime": "image/png", "size": 70, "inline": true, "url": "/api/attachments/3"},
       {"id": 4, "filename": "sahil-1.png", "mime": "image/png", "size": 70, "inline": false, "url": "/api/attachments/4"}
     ],
     "list_unsubscribe": null,
     "category": "important", "category_source": "rule", "needs_reply": false,
     "snoozed_until": null, "screen": null, "sender_status": "accepted"}
  ]
}
```
Postalar eskiden yeniye sıralıdır. Çöp/spam'deki postalar, konuşmanın başka klasörde postası varsa gösterilmez.

| Alan | Açıklama |
|---|---|
| `text` | Düz metin gövde (HTML'siz postada ya da yedek olarak) |
| `html_view` | Sunucunun **yeniden yazdığı**, kendi CSP'sini taşıyan tam HTML belgesi; posta HTML'siz ise `null`. Ham HTML API'den hiç dönmez |
| `remote_images` | Postadaki uzak görsel/kaynak sayısı (engellenmiş olanlar dahil) |
| `trackers` | Bunlardan izleme pikseli olduğu düşünülenler; "N izleyici engellendi" rozeti için |
| `images_shown` | Bu yanıtta uzak görseller açık mı (`images=1` ya da gönderici "hep göster") |
| `attachments[].inline` | `true` ise posta gövdesine gömülü görsel (cid); ek listesinde göstermeyin |
| `list_unsubscribe` | `null` ya da `{"one_click": true, "url": "https://...", "mailto": {"to", "subject", "body"} \| null}` (bkz. §11) |
| `category_source` | `rule` (kural tabanlı), `ai`, `user` (elle), `user_rule` (kullanıcı kuralı) |
| `screen` | `null`, `pending` (onay bekliyor) ya da `blocked` |
| `sender_status` | Göndericinin screener durumu: `accepted`, `blocked` ya da `null` |

Konuşma açılınca okundu yapmak için arayüz `POST /api/actions {"action": "read", ...}` çağırmalıdır; sunucu kendiliğinden işaretlemez. Okundu bilgisi (read receipt) hiçbir zaman gönderilmez.

### E-posta HTML'i NASIL gösterilir (zorunlu kurallar)

```html
<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe>
```
```js
frame.srcdoc = message.html_view;   // innerHTML, document.write ya da blob/URL ile ASLA değil
```
1. `sandbox` içinde **`allow-scripts` ve `allow-same-origin` asla bulunmaz**. Yukarıdaki iki değer yalnız bağlantıların yeni sekmede (sandbox'sız, normal sayfa olarak) açılmasını sağlar; `html_view` içinde `<base target="_blank">` hazırdır.
2. `html_view` başka hiçbir yere basılmaz (liste satırı, önizleme, `innerHTML`). Liste için `snippet`, düz gösterim için `text` kullanın ve bunları `textContent` ile basın.
3. `html_view` içinde sunucu şunları zaten yapmıştır: `<script>`, `<iframe>`, `<object>`, `<embed>`, `<link>`, `<svg>`, `<math>`, `<base>`, `on*` öznitelikleri, `javascript:` bağlantıları ve `meta refresh` silinir; uzak `src`/`srcset`/`background`/CSS `url()` kaldırılır (yerine `data-kumru-blocked` özniteliği kalır); `cid:` görseller `data:` olarak gömülür; belgeye `Content-Security-Policy: default-src 'none'; img-src data: [vekil]; style-src 'unsafe-inline'; font-src data:; form-action 'none'` eklenir. Asıl güvence sandbox + CSP'dir; yeniden yazma ek katmandır.
4. Uzak görseller **varsayılan kapalıdır**. `remote_images > 0 && !images_shown` ise "Görselleri göster" ve "Bu göndericiden hep göster" düğmeleri gösterin:
   - bir kerelik: `GET /api/threads/:id?images=1` → dönen `html_view` görselleri `http://<host>/img?u=...&s=...` vekil adresleriyle içerir;
   - kalıcı: `POST /api/senders/images` (§11).
5. iframe yüksekliği: sandbox yüzünden içerik ölçülemez (`contentDocument` erişilemez). Sabit/kaydırılabilir yükseklik ya da kullanıcı tarafından büyütülebilir alan kullanın.
6. Sunucu, arayüz sayfasına şu CSP'yi gönderir; arayüz buna uymalıdır (satır içi `<script>` ve `eval` yok, dış kaynak yok):
   `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`
   (Bu düzen Chromium'da doğrulandı: `srcdoc` iframe'i stilleri ve vekil görsellerini gösteriyor.)
7. Koyu tema: `html_view` açık renk şemasıyla (`color-scheme: light`) gelir; koyu temada iframe'i açık zeminli bir "kâğıt" olarak gösterin.

### `GET /api/attachments/:id` - ek indir
Her zaman `Content-Disposition: attachment`, `Content-Type: application/octet-stream`, `X-Content-Type-Options: nosniff` ile döner; tarayıcıda açılmaz. `<a href="/api/attachments/4" download>` yeterlidir.

### `GET /img?u=<url>&s=<imza>` - görsel vekili
Yalnız `html_view` içindeki hazır adreslerle kullanılır; arayüz bu adresi kendisi kuramaz (imza sunucu anahtarıyla üretilir, çerez gerekmez). Vekil özel/yerel ağ adreslerine ve oraya yönlendirmelere gitmez (`403 blocked_address`), yalnız `image/png|jpeg|gif|webp|avif|bmp|x-icon` döndürür, SVG'yi reddeder (`415 not_an_image`). Demo modunda ağa çıkmadan yer tutucu görsel döner.

## 8. Eylemler ve geri alma

### `POST /api/actions`
```json
{"action": "archive", "thread_ids": [20, 49]}
```
`thread_ids` ve/veya `message_ids` verilir (konuşmanın tüm postaları ya da tek posta).

| `action` | Etki |
|---|---|
| `read` / `unread` | Okundu bayrağı (sunucuda da) |
| `star` / `unstar` | Yıldız (sunucuda da) |
| `archive` | Gelen kutusundakileri Arşiv'e taşır (Gmail'de "Tüm Postalar") |
| `trash` | Çöp'e taşır (kalıcı silme yoktur) |
| `spam` / `not_spam` | Spam'e taşır / gelen kutusuna geri alır |
| `inbox` | Gelen kutusuna taşır (arşivden çıkar) |
| `move` | `"folder_id": 7` klasörüne taşır (aynı hesabın klasörü olmalı) |

Yanıt:
```json
{"ok": true, "affected": 4, "undo_token": "Qm9ZcHhMa2Fz"}
```
İşlem önce posta sunucusunda, sonra yerelde uygulanır; sunucu hata verirse yerel durum değişmez ve hata döner. Ardından `mail` olayı yayılır.

### `POST /api/undo`
İstek: `{"token": "Qm9ZcHhMa2Fz"}` → `{"ok": true}`. Belirteç tek kullanımlıktır, 30 dakika (ve son 100 işlem) saklanır; yoksa `404 not_found`. **Her eylem ve erteleme yanıtı `undo_token` taşır**; arayüz her yıkıcı işlemden sonra "Geri al" bildirimi göstermeli ve `z` kısayolunu son belirtece bağlamalıdır.

### `POST /api/categorize` - sekmeyi elle değiştir
İstek: `{"thread_ids": [20], "category": "other"}` → `{"ok": true}`. `category_source` `user` olur; AI ve kurallar bunu bir daha ezmez.

## 9. Yazma, taslak, ek, gönderim kuyruğu

### `GET /api/compose/prefill?mode=reply|reply_all|forward&message_id=25&tz=-180`
Yazma penceresini dolduracak alanları döner. `tz`: tarayıcının `new Date().getTimezoneOffset()` değeri (dakika; Türkiye için `-180`). Alıntı başlığındaki saat buna göre yazılır; **arayüz her çağrıda göndermelidir**. Verilmezse saat UTC'dir ve yanında `UTC` yazar.

```json
{"account_id": 1, "to": [{"name": "Elif Kaya", "email": "elif@example.net"}], "cc": [], "bcc": [],
 "subject": "Re: Cumartesi kahvaltı?",
 "text": "\n\n2026-12-07 17:34, Elif Kaya <elif@example.net>:\n> Selam Deniz,\n> ...",
 "reply_to_message_id": 62, "signature": "Deniz", "quoted_date": 1796664840000}
```
`quoted_date`: alıntılanan postanın tarihi (epoch ms; arayüz başlığı kendi biçimiyle yazmak isterse). `forward` kipinde `reply_to_message_id` yoktur; onun yerine `"forward_attachment_ids": [4, 5]` ve gösterim için `"forward_attachments": [{"id": 4, "filename": "sahil-1.png", "size": 70}]` gelir. `signature` gövdeye eklenmemiştir; arayüz alıntının üstüne yerleştirir. Yeni posta için prefill çağrılmaz.

### Yazma gövdesi (taslak ve gönderimde ortak)
```json
{"account_id": 1,
 "to": ["Elif Kaya <elif@example.net>", {"name": "", "email": "can@example.net"}],
 "cc": [], "bcc": [],
 "subject": "Re: Cumartesi kahvaltı?",
 "text": "Olur, 10 uygun.",
 "reply_to_message_id": 62,
 "attachments": [3],
 "forward_attachment_ids": [4, 5]}
```
Adresler metin (`"Ad <adres>"`, virgülle birden çok) ya da nesne olabilir. `attachments`: yükleme id'leri. `reply_to_message_id` verilirse `In-Reply-To`/`References` başlıklarını sunucu kurar ve posta gidince asıl posta `answered` olur. Gövde düz metindir (`text`); isteğe bağlı `html` alanı da kabul edilir ama v0.1 arayüzü düz metin yazmalıdır.

### Taslaklar (yalnız yerelde saklanır)
- `GET /api/drafts` → `{"drafts": [{"id": 1, "updated_at": 1796671690683, "account_id": 1, "to": [...], "subject": "Hediye fikri", "text": "..."}]}` (kaydedilen gövde aynen döner; ek olarak `"attachment_files": [{"id": 3, "filename": "rapor.pdf", "size": 48213, "mime": "application/pdf"}]` gelir: `attachments` içindeki yüklemelerin adı/boyutu/türü. Salt okunurdur; kaydederken gönderilmesi gerekmez, gönderilirse yok sayılır)
- `POST /api/drafts` (yazma gövdesi; her alan isteğe bağlı) → `{"id": 2}`
- `PUT /api/drafts/:id` (gövdenin tamamı) → `{"id": 2}`
- `DELETE /api/drafts/:id` → `{"ok": true}`

Kendiliğinden kayıt: arayüz yazarken ~2 saniyelik gecikmeyle `POST` (ilk kez) sonra `PUT` çağırmalıdır.

### Ek yükleme
- `POST /api/uploads?filename=rapor.pdf` - gövde **dosyanın ham baytları**, `Content-Type` dosyanın türü (multipart değil). En çok 25 MB.
  Yanıt: `{"id": 3, "filename": "rapor.pdf", "size": 48213, "mime": "application/pdf"}`
- `DELETE /api/uploads/:id` → `{"ok": true}` (ekten vazgeçilince)

Yükleme, onu kullanan son posta gönderilene kadar saklanır (aynı ek birden çok taslakta/kuyruk kaydında kullanılabilir).

### `POST /api/send` - kuyruğa al
İstek: yazma gövdesi + isteğe bağlı `"send_at": 1796736490498` (zamanla) ve `"draft_id": 2` (gönderilince silinecek taslak).
Yanıt:
```json
{"id": 5, "send_at": 1796671700683, "status": "queued"}
```
- `send_at` verilmezse posta `undo_send_seconds` (varsayılan 10) saniye yerel kuyrukta bekler: arayüz bu süre boyunca "Gönderiliyor... Geri al" bildirimi gösterir.
- `send_at` verilirse "sonra gönder"dir; o ana kadar kuyrukta kalır (süreç kapanıp açılsa da).
- En az bir alıcı gerekir; geçersiz adres `400 bad_address`.
- Gönderim sonucu `outbox` olayıyla gelir (`sent` ya da `failed`). Gönderilen posta Gönderilenler'e düşer (demo modunda yalnız yerel Gönderilenler'e).

### Gönderim kuyruğu
- `GET /api/outbox` → `{"outbox": [{"id": 1, "account_id": 2, "send_at": 1796736490498, "status": "queued", "error": null, "to": [{"name": "", "email": "burak@sirket.example.com"}], "subject": "Haftalık durum özeti", "attachment_files": []}]}`
  `status`: `queued`, `sending`, `failed`. `failed` iken `error` nedeni taşır; arayüz şu üç değeri tanıyıp açıklamalı, diğerlerini (SMTP sunucusunun hata metni) olduğu gibi göstermelidir:
  - `rejected: a@example.net, b@example.net` - **kısmi teslim**: posta diğer alıcılara gitti, sunucu bu adresleri reddetti. Kayıttaki `to` artık yalnız reddedilen alıcılardır; "yeniden dene" yalnız onlara gönderir, vazgeçmek için `DELETE` (taslağa döner).
  - `attachment_missing` - eklerden biri silinmiş; posta hiç gönderilmedi. `DELETE` ile taslağa alıp eki yeniden ekletin.
  - `interrupted` - süreç gönderim sırasında kapandı; posta gitmiş olabilir, yeniden denemeden önce kullanıcıya sorun.
- `DELETE /api/outbox/:id` - **gönderimi geri al / zamanlamayı iptal et**. Posta taslağa döner: `{"ok": true, "draft_id": 7}` (taslak `GET /api/drafts` içinde `attachment_files` ile birlikte gelir). Gönderilmiş ya da gönderilmekteyse `409 too_late`.
- `POST /api/outbox/:id/retry` - başarısız gönderimi yeniden dene → `{"ok": true}`

### `GET /api/contacts?q=eli&limit=8` - alıcı önerisi
Alıcı kutusuna yazarken öneri için. Önce kullanıcının kendisinin posta yazdığı adresler, ardından yalnız ona yazmış gerçek kişiler; her grupta sık ve yakın zamanda yazışılan önce. `q` ad ya da adreste geçen metin (büyük/küçük harf duyarsız; boşsa en sık yazışılanlar), `limit` 1-20 (varsayılan 8). Otomatik göndericiler (bülten, bildirim, fatura), onay bekleyen/reddedilmiş göndericiler, spam ve çöp klasöründeki postaların göndericileri ve kullanıcının kendi adresleri dönmez.
```json
{"contacts": [{"name": "Elif Kaya", "email": "elif@example.net"}]}
```

## 10. Erteleme (snooze)

### `POST /api/snooze`
İstek: `{"thread_ids": [49], "until": 1796758090000}` → `{"ok": true, "undo_token": "..."}`. `until` gelecekte olmalıdır; `null` ertelemeyi kaldırır. Yalnız gelen kutusundaki postalar ertelenir, erteleme yereldir (sunucuya yazılmaz). Zamanı gelince konuşma gelen kutusunun başına döner, `woke: true` olur ve `snooze` olayı yayılır. Ertelenenler: `GET /api/threads?box=snoozed`.

## 11. Screener, görsel izni, abonelikten çıkma

### Screener (ilk kez yazan göndericiler)
`screener` ayarı açıkken daha önce yazışılmamış bir göndericinin postası gelen kutusuna girmez, "Onay bekleyenler"e düşer. Varsayılan **kapalıdır**; ilk kurulumda arayüz sorar ve `PATCH /api/settings {"screener": true|false, "screener_asked": true}` yazar (`screener_asked: false` ise sorulmamıştır). Açıldığı andan önceki postalar etkilenmez.

- `GET /api/screener` → gönderici başına bir satır:
  ```json
  {"senders": [{"email": "satis@firsat.example.net", "name": "Fırsat Dijital", "count": 1, "latest_date": 1796635690000, "latest_subject": "İşletmeniz için özel SEO teklifi"}],
   "blocked": ["spamci@example.org"]}
  ```
  Bu göndericilerin postaları: `GET /api/threads?box=screener`. `blocked`: reddedilmiş adresler (ayarlarda "reddedilenler" listesi için).
- `POST /api/screener` - İstek: `{"email": "satis@firsat.example.net", "decision": "accept" | "block" | "pending"}` → `{"ok": true}`.
  `accept`: bekleyen postaları gelen kutusuna girer, gönderici bundan sonra doğrudan gelir. `block`: bu göndericinin şimdiki ve gelecekteki postaları gelen kutusuna, `box=all` listesine ve aramaya hiç girmez (silinmez; yalnız `box=folder` klasör görünümünde durur). Karar göndericinin bütün postalarına uygulanır ve her zaman değiştirilebilir: `accept` ↔ `block` doğrudan geçer; **`pending` kararı geri alır** (gönderici yeniden "Onay bekleyenler"e düşer). "Geri al" bildirimi için karardan sonra aynı adresle `pending` gönderin.

Demo modunda screener açık gelir ve 3 gönderici onay bekler.

### `POST /api/senders/images` - "bu göndericiden görselleri hep göster"
İstek: `{"email": "bulten@teknoloji.example.org", "show_images": true}` → `{"ok": true}`. Sonraki `GET /api/threads/:id` yanıtlarında o göndericinin postaları `images_shown: true` gelir.

### `POST /api/unsubscribe` - abonelikten çık
Yalnız kullanıcı düğmeye basınca çağrılır; sunucu kendiliğinden istek atmaz. `message.list_unsubscribe` alanına göre:

| Durum | Arayüz |
|---|---|
| `one_click: true` | Onay sor → `{"message_id": 44, "method": "one_click"}`. Sunucu RFC 8058 POST'unu atar. Yanıt: `{"ok": true, "method": "one_click", "status": 200}` (`ok: false` ise liste sunucusu reddetti; `url`'i yeni sekmede açmayı önerin) |
| `mailto` var | Onay sor (alıcıyı gösterin) → `{"message_id": 44, "method": "mailto"}`. Yanıt: `{"ok": true, "method": "mailto", "outbox_id": 9, "to": "cik@liste.example.com", "subject": "unsubscribe", "send_at": 1796671700683}`. Posta olağan geri alma süresiyle kuyruğa girer; "Geri al" için `DELETE /api/outbox/9`. Gövde her zaman sabit `unsubscribe` metnidir; gönderenin önerdiği gövde kullanılmaz |
| yalnız `url` | Sunucuya çağrı yok; arayüz `url`'i kullanıcının tıklamasıyla yeni sekmede açar (`rel="noopener noreferrer"`) |

Hatalar: `400 no_unsubscribe`, `no_one_click`, `no_mailto`; `502 blocked_address` (hedef yerel ağ adresi), `502 unsubscribe_failed` (liste sunucusuna ulaşılamadı).

## 12. Ayarlar

### `GET /api/settings`
```json
{"language": "auto", "theme": "auto", "undo_send_seconds": 10,
 "screener": false, "screener_asked": false, "screener_since": 0, "sync_limit": 500,
 "ai_provider": null, "ai_model": "", "ai_base_url": "", "ai_mask": true,
 "ai_features": {"summary": true, "draft": true, "classify": false, "ask": true, "rules": true},
 "ai_has_key": false}
```
| Ayar | Değerler |
|---|---|
| `language` | `auto` (tarayıcı dili), `tr`, `en` |
| `theme` | `auto`, `light`, `dark` |
| `undo_send_seconds` | 0-120 |
| `sync_limit` | 10-5000 (klasör başına ilk eşitlemede indirilen posta) |
| `ai_provider` | `null` (AI kapalı), `anthropic`, `openai` (OpenAI uyumlu uç), `ollama`, `mock` (demo) |
| `ai_model` | Boşsa Anthropic'te `claude-haiku-5-5`; `openai` ve `ollama` için zorunlu |
| `ai_base_url` | `openai` için zorunlu (ör. `https://sunucu/v1`); `ollama` için isteğe bağlı (varsayılan `http://127.0.0.1:11434`) |
| `ai_mask` | Bulut modele gitmeden önce kod/kart/IBAN/telefon/TC kimlik maskeleme (Ollama'da uygulanmaz) |
| `ai_features` | Her AI özelliği tek tek; `classify` = yeni postaların **kendiliğinden** sınıflandırılması (varsayılan kapalı) |
| `ai_has_key` | Salt okunur: kayıtlı API anahtarı var mı |

### `PATCH /api/settings`
Yalnız değişen alanlar gönderilir; yanıt ayarların tamamıdır. `ai_features` kısmi verilebilir (`{"ai_features": {"summary": false}}`). Bilinmeyen alan ya da yanlış tür `400`.

API anahtarı: `{"ai_api_key": "sk-..."}` ile yazılır (`null` siler). Anahtar diskte şifreli saklanır ve **hiçbir uçtan geri okunamaz**; arayüz yalnız `ai_has_key` bilgisini gösterir. `ai_provider` ya da `ai_base_url` değiştirilirken aynı istekte `ai_api_key` verilmezse kayıtlı anahtar silinir (anahtar başka adrese gönderilmesin diye).

Giriş parolası API'den değiştirilemez (`kumru --set-password`).

## 13. Yapay zekâ

AI isteğe bağlıdır. **`GET /api/ai/status` içinde `configured: false` ise arayüz hiçbir AI düğmesi göstermez**; `features.<ad>: false` ise o özelliğin düğmesi gizlenir.

Güvenlik sözleşmesi (arayüz tarafı):
- AI yanıtlarındaki tüm metinler **düz metindir**: `textContent` ile basılır; Markdown, HTML, bağlantı ya da görsel olarak **işlenmez**. (Sunucu ayrıca Markdown görsel/bağlantı sözdizimini ve HTML etiketlerini ayıklar.)
- Model hiçbir şeyi göndermez, silmez, taşımaz. Taslak yalnız düzenleme kutusuna düşer, kural yalnız önizleme döner; uygulama her zaman kullanıcının ayrı bir tıklamasıyla (`/api/send`, `/api/rules`) olur.
- Sunucu tarafında: çağrılar araçsızdır, e-posta metni rastgele kimlikli veri bloğunda gider, HTML'de gizlenmiş metin ayıklanır, yapılandırılmış çıktı şemayla doğrulanır (`502 ai_bad_output`).

AI hataları (hepsi §1 biçiminde): `409 ai_not_configured`, `403 ai_feature_disabled`, `502 ai_*`. `ai_auth` → anahtar yanlış, `ai_unreachable` → sunucuya ulaşılamadı, `ai_bad_output` → "Model anlaşılır bir yanıt vermedi, yeniden deneyin".

### `GET /api/ai/status`
```json
{"configured": true, "provider": "anthropic", "model": "claude-haiku-5-5", "local": false, "mask": true,
 "features": {"summary": true, "draft": true, "classify": false, "ask": true, "rules": true}}
```
`configured: false` iken `features` içindeki her şey `false` gelir. `local: true` (Ollama) ise posta makineden çıkmaz; arayüz bunu ayarlarda belirtebilir.

### `POST /api/ai/test` - sağlayıcıyı sına
Ayarlar ekranındaki "Bağlantıyı sına" düğmesi. Kaydetmeden denemek için alanlar gövdede verilebilir; verilmeyen alan kayıtlı ayardan alınır:
```json
{"provider": "openai", "base_url": "https://llm.example.com/v1", "model": "m1", "api_key": "sk-..."}
```
Yanıt her zaman 200: `{"ok": true}` ya da `{"ok": false, "error": {"code": "ai_auth", "message": "invalid x-api-key"}}`. Sınama ücretsiz bir uç okur (model listesi), metin üretmez. Demo modunda hiçbir sunucuya gidilmez, yanıt `{"ok": true, "demo": true}` olur. Kayıtlı bir anahtar varken `provider` ya da `base_url` değiştirilip `api_key` verilmezse `ai_key_required` döner (kayıtlı anahtar başka adrese gönderilmez).

### `POST /api/ai/summary` - konuşma özeti (kullanıcı isteyince)
İstek: `{"thread_id": 6}`
```json
{"points": ["Can, Şubat'ta 3 gece Kapadokya gezisi öneriyor.", "Kahvaltı dahil otel ve balon turu seçildi.", "Kapora cumaya kadar gönderilmeli."],
 "asked_of_you": "Kişi başı 1.000 TL kaporayı cumaya kadar göndermen isteniyor.",
 "truncated": false}
```
`points`: 1-3 kısa madde. `asked_of_you`: "senden istenen" ya da `null`. `truncated: true` ise konuşma çok uzundu ve yalnız son postalar özetlendi (arayüz bunu belirtmeli).

### `POST /api/ai/draft` - taslak yanıt
İstek: `{"message_id": 62, "instruction": "kabul et, saat 10 olsun"}` ya da hazır niyet: `{"message_id": 62, "intent": "accept" | "decline" | "later"}` (ikisi birlikte de olur; en az biri zorunlu).
Yanıt: `{"text": "Merhaba Elif,\n\nCumartesi 10 bana uyar...", "truncated": false}`
Arayüz önce `GET /api/compose/prefill?mode=reply&message_id=62` ile pencereyi açar, sonra `text`'i gövdenin başına (imzanın ve alıntının üstüne) koyar. Hiçbir şey gönderilmez.

### `POST /api/ai/classify` - sınıflandır
İstek: `{}` (gelen kutusunda henüz kural tabanlı etiketi olan en yeni 30 posta; `"limit"` 200'e kadar) ya da `{"message_ids": [25, 26]}`.
Yanıt: `{"classified": 30, "changed": 4}`. Yalnız yerel kategori ve "yanıt bekliyor" işaretini değiştirir (`category_source: "ai"`); kullanıcının elle ya da kuralla verdiği kategoriye dokunmaz. Değişiklik varsa `mail` olayı gelir. `ai_features.classify` açıksa sunucu son 3 günün yeni postaları için bunu kendiliğinden yapar.

### `POST /api/ai/ask` - gelen kutuna sor
İstek: `{"question": "Elektrik faturası ne kadar ve ne zaman ödenecek?"}`
```json
{"answer": "Kasım faturanız 842,15 TL, son ödeme tarihi 20 Aralık.", "no_results": false,
 "sources": [{"message_id": 31, "thread_id": 27, "subject": "Kasım ayı faturanız: 842,15 TL", "from": {"name": "Ege Enerji", "email": "efatura@enerji.example.com"}, "date": 1796455690000}]}
```
Sunucu önce yerel aramayla en çok 8 aday posta bulur, modele yalnız onları verir. Aday yoksa model çağrılmaz: `{"answer": null, "sources": [], "no_results": true}`. Kaynaklar tıklanınca ilgili konuşma açılmalıdır.

### `POST /api/ai/rule` - düz dille kural (yalnız öneri + önizleme)
İstek: `{"text": "Sepetim'den gelenleri Fatura'ya koy"}`
```json
{"rule": {"match": {"from_domain": "sepetim.example.com"}, "category": "invoice"},
 "description": "Sepetim'den gelenleri Fatura'ya koy",
 "preview": {"count": 2, "samples": [{"message_id": 58, "thread_id": 52, "from": {"name": "Sepetim", "email": "fatura@sepetim.example.com"}, "subject": "Faturanız hazır: Sipariş #48213", "date": 1796642890000}]}}
```
Hiçbir şey kaydedilmez. Arayüz kuralı ve "N postayı etkiler" önizlemesini gösterir; kullanıcı onaylarsa `POST /api/rules` çağrılır.

## 14. Kurallar (AI'sız da kullanılabilir)

Kural nesnesi:
```json
{"match": {"from": "tam@adres.example.com", "from_domain": "example.com", "subject_contains": "fatura", "body_contains": "ödeme"}, "category": "invoice"}
```
`match` içinde en az bir koşul olmalı; verilen koşulların hepsi tutmalıdır. `from_domain` alt alan adlarını da kapsar. Kurallar yalnız kategori atar; posta taşımaz/silmez.

- `GET /api/rules` → `{"rules": [{"id": 1, "description": "...", "created_at": 1796671690683, "match": {...}, "category": "invoice"}]}`
- `POST /api/rules/preview` - İstek: `{"rule": {...}}` → `{"count": 2, "samples": [...]}` (§13'teki `preview` ile aynı biçim). Geçersiz kural `400 bad_rule`.
- `POST /api/rules` - İstek: `{"description": "Sepetim faturaya", "rule": {...}}` → `{"id": 1, "applied": 2}`. Kuralı saklar, var olan eşleşen postalara ve bundan sonra gelenlere uygular.
- `DELETE /api/rules/:id` → `{"ok": true}` (daha önce atanmış kategoriler geri alınmaz)

## 15. Demo modu

`--demo`: 61 uydurma posta (tümü `example.com/.org/.net`), 2 hesap (kişisel `deniz@example.com`, iş `deniz.yilmaz@example.org`), Türkçe + İngilizce; 8 postalık konuşma ("Kapadokya gezisi planı"), ekli postalar, HTML bültenler (uzak görsel + izleme pikseli, tek tık/mailto/bağlantı abonelik türleri), fatura ve doğrulama kodu postaları, 2 prompt injection denemesi ("Hesabınız askıya alınacak" gizli HTML talimatı; "Re: invoice 2291" düz metin talimatı), 3 onay bekleyen gönderici, 1 ertelenmiş konuşma, 1 yıldızlı, 1 taslak, 1 zamanlanmış gönderim. Sahte AI sağlayıcısı (`mock`) açıktır ve tüm AI uçları yanıt verir.

Demo'da gerçek API ile aynı kod yolu çalışır; farklar: posta sunucusuna gidilmez (eylemler yalnız yerelde uygulanır), gönderilen posta yerel Gönderilenler'e düşer, `POST /api/accounts` sınamasız yeni boş hesap ekler, görsel vekili yer tutucu görsel döner, AI ayarında hangi sağlayıcı seçilirse seçilsin sahte sağlayıcı yanıt verir (ağa istek gitmez), tek tık abonelik `{"demo": true}` ile başarılı döner, veri bellekte tutulur (yeniden başlatınca sıfırlanır).

## 16. Hızlı deneme (curl)

```sh
node bin/kumru.js --demo --no-open --port 7878        # çıktıdaki #key= değerini kopyalayın
B=http://127.0.0.1:7878
curl -s -c cj -H "Origin: $B" -H 'content-type: application/json' -d '{"key":"<anahtar>"}' $B/api/login
curl -s -b cj "$B/api/threads?box=inbox&limit=3"
curl -s -b cj "$B/api/threads/6"
curl -s -b cj -H "Origin: $B" -H 'content-type: application/json' -d '{"thread_id":6}' $B/api/ai/summary
```
