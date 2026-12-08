# iOS hattı: durum

Oturum kesilirse buradan devam edilir. Dal: `ios-kabuk` (yalnız bu dala itilir; `origin/main` üzerine kurulu).

## Tur 2: gerçek motor (kumru-core, demo kipi)

- **CI denemesi (bu tur):** 3 / 12 (itildi, sonuç bekleniyor)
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
- **Bilinen not:** yerel `main`'de itilmemiş `kumru-mail` commit'leri vardı; bu dal onları yayımlamamak için
  `origin/main` ile birleştirildi. `kumru-core` ileride `kumru-mail`'e (TLS) bağlanınca `kumru-ffi/Cargo.lock`
  yenilenmeli ve TLS sandığının iOS derlemesi bu hatta görülmeli.
- **Sıradaki adım:** çalışmayı izle; kırmızıysa `gh run view --log-failed` + artifact'taki `sinama.log` ve ekran görüntüleri.

## Tur 1: yer tutucu motor (bitti)

2 denemede yeşil. Son çalışma: https://github.com/ardaemirokutan/kumru/actions/runs/48044733706 (commit cfa7ff5).
Koşucu `macos-26` (arm64, macOS 26.7.2), Xcode 26.6 (17F113), Rust 1.100.1, XcodeGen 2.49.0, iPhone 17 Pro / iOS 26.5.
