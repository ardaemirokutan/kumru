# iOS hattı: durum

Oturum kesilirse buradan devam edilir. Dal: `ios-kabuk` (yalnız bu dala itilir; `origin/main` üzerine kurulu).

## Tur 2: gerçek motor (kumru-core, demo kipi)

- **CI denemesi (bu tur):** 4 / 12 (itildi, sonuç bekleniyor)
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
