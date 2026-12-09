# iOS hattı: durum

Oturum kesilirse buradan devam edilir. Dal: `ios-kabuk` (yalnız bu dala itilir; `origin/main` üzerine kurulu).

## Tur 2: gerçek motor (kumru-core, demo kipi)

- **BİTTİ: YEŞİL.** CI denemesi (bu tur): 12 / 12. Son çalışma (deneme 12):
  https://github.com/ardaemirokutan/kumru/actions/runs/48214245359 (c066880): 8/8 demo sınaması + 1/1 gerçek kip
  sınaması geçti, simctl doğrulaması ve cihaz (Release, imzasız) derlemesi geçti, TestFlight işi atlandı (hiç çalıştırılmadı).
  Görüntüler: `/home/arda/projeler/kumru-tasarim/ios/gercek/` (10-dis-baglantidan-donus.png deneme 10'dan kalmadır).
- **Sıradaki adım:** gerçek cihaz (TestFlight: README'deki 8 adım, kullanıcının kararı); gerçek posta hesabıyla iOS'ta
  deneme; dış bağlantıdan dönüş için titrek olmayan bir doğrulama; bildirim köprüsü.
- **Deneme 11** (https://github.com/ardaemirokutan/kumru/actions/runs/48180665689, 01db617): KIRMIZI, demo 6/8.
  Tanı kodunun silinmesi bir şey bozmadı (yazma sınaması dahil 6 sınama geçti). Düşen: dış bağlantı sınamasında
  Safari öne geldi, Safari sonlandırıldı, ardından `app.activate()` 30 sn'de "Timed out attempting to launch app"
  verdi. Aynı adım deneme 4, 7, 9, 10'da geçmiş, 3 ve 11'de düşmüştü: TİTREK (simülatör/sınama aracı; uygulamanın
  hatalı olduğuna dair kanıt yok, çökme raporu yok). Ardından arka plan sınaması da düştü: basamaklı etki; uygulama
  o sınamada İngilizce arayüzle ve durdurma bayrağı olmadan çalışıyordu, yani önceki sınamanın yarım kalan açılışı
  devralınmıştı (deneme 8'de de aynı ikili düşmüştü).
- **Deneme 12'de değişen:** dış bağlantı sınaması DARALTILDI ve adı değişti (`test7DisBaglantiSafariyiAcar`): yalnız
  "Safari öne gelir"i kanıtlar; "Kumru kendi kökeninde kaldı" dönüş adımı titrek olduğu için çıkarıldı (README
  "Doğrulanmayanlar"da yazılı; gevşetme/beklenen hata yok). Sınama sonunda iki uygulama da kapatılır ki sonraki
  sınama temiz başlasın. Kırmızı çıkarsa: başka itme yok; altyapı kaynaklıysa aynı commit `gh run rerun --failed`.
- **KLAVYE ÇÖKMESİ ÇÖZÜLDÜ (deneme 10, https://github.com/ardaemirokutan/kumru/actions/runs/48176019251, 0de3829,
  YEŞİL, 13/13):** kök neden web görünümünün SwiftUI içinde barındırılmasıydı. SwiftUI kaldırılınca (UIKit sahne
  temsilcisi, `AppDelegate.swift`) klavye açıkken Konu alanına, liste satırına ve posta gövdesine dokunuş çökmedi;
  `delaysContentTouches` anahtarı olmadan da geçti (o ölçüm gereksiz çıktı, silindi). Görüntü `4-yazma-klavye.png`:
  pencere klavyenin üstünde, yazılan metin gövdede görünüyor. Mekanizma Apple kodunda; gerçek cihazda bilinmiyor.
- **Deneme 11:** tanı sınıfı ve anahtarları silindi; README güncellendi. Beklenen: 8 demo + 1 gerçek kip sınaması yeşil.
- **KANITLANANLAR (deneme 9, https://github.com/ardaemirokutan/kumru/actions/runs/48166071520, a0c4dc4; ilk koşuda
  koşucu atanmadı, yeniden başlatıldı):** tam motor (kumru-mail, rustls + **ring 0.17.14**) macOS'ta sınandı ve
  `aarch64-apple-ios-sim` + `aarch64-apple-ios` için derlendi (2 dk 37 sn + 2 dk 22 sn), uygulamaya bağlandı;
  **gerçek kip** (Release, demo yok) simülatörde açıldı, ilk açılışta hesap sihirbazı geldi, `Application
  Support/Kumru` içinde veritabanı dosyası var (`KumruGercekKipUITests` geçti, görüntü `13-gercek-kip-sihirbaz.png`);
  cihaz hedefi Release imzasız derlendi. Demo sınamaları 7/8 (dış bağlantı katı hâliyle geçti).
- **Klavye çökmesi, deneme 9 ölçümleri:** kabuğun görünüm ayarları olmadan ÇÖKTÜ; İngilizce klavyeyle ÇÖKTÜ; öğe
  dokunuşuyla ÇÖKTÜ; arama kutusu odaktayken LİSTE SATIRINA dokununca da ÇÖKTÜ (yani metin alanı şart değil).
  Çökmeyenler: klavyeyi önce "Bitti" ile kapatıp Konu'ya dokunmak; araç çubuğundaki "Sonraki" ile odak değiştirmek;
  başlığa dokunmak (deneme 8). Özet: klavye açıkken web görünümünde ODAĞI DEĞİŞTİREN/kaldıran bir dokunuş çökertiyor.
  ÇIKMAZ (tekrarlama): görünüm ayarları, dil, dokunuş türü, küçültme yöntemi (SwiftUI/UIKit/sabitleme) etken değil.
- **Deneme 10'da değişen:** SwiftUI tamamen kaldırıldı (UIKit sahne temsilcisi: `AppDelegate.swift`); varsayım:
  dokunuşları geciktiren hareket tanıyıcı SwiftUI barındırma görünümünden geliyor. Aynı denemede ikinci ölçüm:
  `-kumruTaniGecikmesiz` (web içeriğindeki kaydırma görünümlerinde `delaysContentTouches = false`). Dört tanı sınaması:
  (UIKit | gecikmesiz) x (Konu alanı | liste satırı). İkisi de çöküyorsa: kök neden bizim kodumuzda bulunamadı;
  deneme 11'de tanı kodu silinir, yazma sınaması odak değiştirmeden doğrular ve kusur açıkça raporlanır.
- **Deneme 1** (https://github.com/ardaemirokutan/kumru/actions/runs/48057647118, 84fbac2): KIRMIZI, 6/8 sınama geçti.
  Görülenler: kumru-core + gömülü SQLite iki iOS hedefine derlendi (`core/` değişmeden), bağlandı
  (`KUMRU_RUST_LIBS = -framework CoreFoundation -liconv -lSystem -lc -lm`), macOS'ta `cargo test` geçti; simülatörde
  gerçek demo gelen kutusu, konuşma + özet, arama (FTS5), ayarlar > görünüm stili, "Kodu kopyala" -> "Kopyalandı",
  ek indirme -> paylaşım sayfası, arka plandan dönüş geçti. TestFlight kapısı "istenmedi, 4 gizli değer eksik" yazdı,
  TestFlight işi atlandı.
  Düşenler: (a) yazma penceresi: `typeText` web `textarea`'sında "keyboard focus yok" hatası verdi (sınama aracı
  kısıtı) -> `app.typeText`; (b) dış bağlantı: Safari öndeyken ekran görüntüsü isteği zaman aşımına uğradı -> görüntü
  Kumru'ya dönünce alınıyor, Safari'nin öne geldiği ayrıca doğrulanıyor.
- **Deneme 2'de ayrıca:** güvenlik incelemesi bulgusu düzeltildi (`Shell.swift` indirme): ad boş/`.`/`..`/gizli ise
  `ek`; indirme klasörü tabloda saklanıyor ve temizlikte yalnız o siliniyor; yol klasör içinde değilse indirme iptal.
- **Deneme 2** (https://github.com/ardaemirokutan/kumru/actions/runs/48098399711, 511df89): KIRMIZI, 7/8. Dış bağlantı
  sınaması geçti ("Safari öne geldi: true"; dönüşte durum çubuğunda "Safari" geri bağlantısı ve aynı konuşma). Düşen:
  yazma penceresi; web `textarea`'sının erişilebilirlik çerçevesi yanlış geldiği için öğe "dokunulamaz" sayıldı.
  Deneme 3: alana ekran koordinatıyla dokunuluyor, önce pencerenin görüntüsü alınıyor. ÇIKMAZ: `element.tap()` /
  `element.typeText()` bu textarea'da çalışmıyor, tekrarlama.
- **Deneme 3** (https://github.com/ardaemirokutan/kumru/actions/runs/48102579755, 30ec1f2): KIRMIZI, 7/8. Yazma sınaması
  geçti. Düşen: dış bağlantı sınamasında Safari öne geldi (doğrulandı) ama ardından `app.activate()` zaman aşımına
  uğradı (deneme 2'de geçmişti: titrek). Deneme 4: dönüş bölümü katı olmayan "beklenen hata" içinde.
  GÖRÜNTÜDE BULUNAN GERÇEK KUSUR: klavye açılınca yazma penceresinin üstü (başlık, Kime, Konu) ekrandan çıkıyordu.
  Deneme 4: SwiftUI klavye alanını yok saymıyor (`ignoresSafeArea(.container)`), görünüm klavyenin üstüne küçülüyor.
  Bakılacak görüntü: `4-yazma-acik.png` ve `4-yazma-klavye.png` (başlık ve yazılan metin görünmeli).
- **Deneme 4** (https://github.com/ardaemirokutan/kumru/actions/runs/48106571509, 7f9a19e): KIRMIZI. Demo sınamaları 7/8.
  DOĞRULANDI (görüntü `4-yazma-acik.png`): klavye düzeltmesi çalışıyor; yazma penceresinin tamamı (başlık, Kimden,
  Kime, Konu, gövde, Gönder) klavyenin üstünde görünüyor.
  YENİ KUSUR: gövdeye (textarea) dokununca uygulama KAPANDI ("Application is not running"). Günlükte çökme ayrıntısı
  yok. Deneme 3'te (görünüm klavyede küçülmüyorken) aynı dokunuş çalışmıştı: şüpheli, `ignoresSafeArea(.container)`
  ile gelen yeniden boyutlanma. Kök neden BİLİNMİYOR.
  (Gerçek kip sınaması bu çalışmada demo derlemesine karşı koştuğu için düştü; anlamlı değil.)
- **Deneme 5** (8ad6910, öteki ajanın itmesi): iş akışı YAML hatasıyla hiç başlamadı (adım adında tırnaksız `:`).
- **Deneme 6'da değişen:** YAML düzeltildi; çökme raporları (`~/Library/Logs/DiagnosticReports/*Kumru*`) artifact'a
  alınıyor (`cokme/`); yazma sınaması sıkılaştırıldı (klavye açıkken başlık ve Gönder ekranda ve klavyenin üstünde,
  yazılan metin gövdede ve gövde ekranda; dokunuştan sonra uygulama hâlâ açık mı); dış bağlantı sınamasında gevşetme
  (`XCTExpectFailure`) GERİ ALINDI, dönüş durum çubuğundaki geri bağlantısıyla yapılıyor ve katı doğrulanıyor.
  Beklenti: yazma sınaması yine düşebilir; amaç çökme raporunu görmek. Sonra kök neden.
- **Deneme 6** (https://github.com/ardaemirokutan/kumru/actions/runs/48110473693, 2a52874): KIRMIZI, demo 6/8.
  Yazma sınamasının yeni katı koşulları GEÇTİ: klavye açıkken başlık ve Gönder dokunulabilir, Gönder klavyenin üstünde.
  Sonra gövdeye dokunuşta uygulama yine çöktü. Çökme raporu (`cokme/Kumru-*.ips`): ana iş parçacığı, SIGABRT,
  `-[UIGestureRecognizer _delayTouchesForEvent:inPhase:]` -> `-[__NSArrayM insertObject:atIndex:]` (nil nesne);
  yığında bizim kodumuz yok, dokunuş olayının UIKit içindeki dağıtımında. Bu, yalnız görünümü SwiftUI'nin
  küçülttüğü kipte oluyor (deneme 3'te, küçültme yokken, aynı dokunuş çalıştı).
  Dış bağlantı: Safari öne geldi; `springboard.buttons["breadcrumb"]` bu iOS'ta YOK. ÇIKMAZ: tekrarlama.
- **Deneme 7'de değişen:** küçültme SwiftUI'den alındı, UIKit'e verildi (`WebViewController`: web görünümünün altı
  `keyboardLayoutGuide.topAnchor`'a bağlı; SwiftUI bütün güvenli alanları yok sayıyor). Dış bağlantı dönüşü:
  Safari sonlandırılır, sonra `app.activate()` (deneme 4'te bu biçimde geçmişti), katı doğrulama.
  Çökme sürerse sıradaki seçenek: görünümü hiç küçültmemek + WKWebView kaydırmasını sıfırda tutmak (deneme 3 kipi).
- **Deneme 7** (https://github.com/ardaemirokutan/kumru/actions/runs/48113789051, f7554c5): KIRMIZI, demo 7/8.
  Dış bağlantı sınaması katı hâliyle GEÇTİ (Safari sonlandır + öne al). Yazma: düzen doğru (görüntü), ama gövdeye
  dokunuşta AYNI çökme (aynı yığın). Demek ki SwiftUI değil: küçültme UIKit'teyken de oluyor. ÇIKMAZ: "küçültmeyi
  SwiftUI yerine UIKit yapsın" çözüm değil, tekrarlama.
- **Deneme 8 (tanı):** `KumruKlavyeTaniUITests` iki kipi (küçült / küçültme + kaydırmayı sıfırda tut) üç dokunuş
  hedefiyle (başlık, Konu, gövde) dener; `KUMRU-TANI` satırları ve `tani-*.png` görüntüleri karar için. Geçici:
  karardan sonra sınıf ve `-kumruTestKlavyePin` anahtarı silinecek.
- **Deneme 8 sonucu** (https://github.com/ardaemirokutan/kumru/actions/runs/48119055339, 091bff2; ilk koşuda koşucu
  atanmadı, aynı çalışma yeniden başlatıldı): çökme İKİ KİPTE DE var (küçült ve sabitle), yani klavye düzeni
  yaklaşımından bağımsız. Başlığa dokunuş çökertmiyor; Konu ve gövdeye dokunuş çökertiyor (4 rapor, aynı yığın).
  Deneme 3'teki "çalıştı" yanıltıcıydı: sayfa kaymış olduğundan o dokunuş bir metin alanına denk gelmemişti.
  Sonuç: tetikleyen, klavye açıkken (Kime odakta) BAŞKA bir metin alanına dokunmak. Sabitleme kipi atıldı.
  `app.state` dokunuştan 2 sn sonra hâlâ "çalışıyor" diyor (bayat); ölüm `wait(for: .notRunning)` ile ölçülmeli.
- **Deneme 9 (tanı + birleştirme):** `origin/main` birleştirildi (tam motor: kumru-mail, rustls + ring),
  `kumru-ffi/Cargo.lock` yenilendi (yerelde Linux'ta `cargo test --locked` geçti). Tanı sınamaları tek değişken
  değiştirir: A kabuğun görünüm ayarları olmadan, B İngilizce klavye, C öğe dokunuşu, D aynı alana dokunuş,
  E klavye kapalıyken odak, F araç çubuğundaki "sonraki alan", G arama kutusu odaktayken liste satırına dokunuş.
  Gerçek kip ve cihaz derleme adımları demo sınamaları düşse de koşar (iş kırmızı kalır). Bakılacaklar:
  `KUMRU-TANI ... SONUÇ=`, ring'in iki iOS hedefinde derlenmesi, `13-gercek-kip-sihirbaz.png`.
- **Bilinen not:** yerel `main`'de itilmemiş `kumru-mail` commit'leri vardı; bu dal onları yayımlamamak için
  `origin/main` ile birleştirildi. `kumru-core` ileride `kumru-mail`'e (TLS) bağlanınca `kumru-ffi/Cargo.lock`
  yenilenmeli ve TLS sandığının iOS derlemesi bu hatta görülmeli.
- **`ring` (rustls) iOS için (2026-12-08 itibarıyla `origin/main`'de `kumru-mail` yok: SINANMADI, yalnız not):**
  `ring` C ve assembly kaynağını `cc` ile derler; macOS koşucusunda Xcode'un clang'ı ve iOS SDK'sı hazır,
  `aarch64-apple-ios` / `aarch64-apple-ios-sim` hedeflerini destekler. Gerekenler: (1) `hazirla.sh` zaten
  `IPHONEOS_DEPLOYMENT_TARGET=16.0` veriyor, `ring`'in C derlemesi de bunu kullanır; (2) `kumru-ffi/Cargo.lock`
  `core/Cargo.lock`'tan yeniden kopyalanmalı (`--locked`); (3) sertifika kökleri `rustls-native-certs` /
  `rustls-platform-verifier` ile gelirse `-framework Security` gerekir: `hazirla.sh` bağlama bayraklarını rustc'nin
  `native-static-libs` notundan okuduğu için elle eklemek gerekmemeli, `webpki-roots` ile hiç gerekmez; (4) `aws-lc-rs`
  seçilirse CMake ve (bazı sürümlerde) NASM/Go ister: `ring` sağlayıcısı (rustls `ring` özelliği) iOS için daha az riskli.
- **Sıradaki adım:** çalışmayı izle; kırmızıysa `gh run view --log-failed` + artifact'taki `sinama.log` ve ekran görüntüleri.

## Tur 1: yer tutucu motor (bitti)

2 denemede yeşil. Son çalışma: https://github.com/ardaemirokutan/kumru/actions/runs/48044733706 (commit cfa7ff5).
Koşucu `macos-26` (arm64, macOS 26.7.2), Xcode 26.6 (17F113), Rust 1.100.1, XcodeGen 2.49.0, iPhone 17 Pro / iOS 26.5.
