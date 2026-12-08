# iOS hattı: durum

Oturum kesilirse buradan devam edilir. Dal: `ios-kabuk` (yalnız bu dala itilir; `origin/main` üzerine kurulu).

## Tur 2: gerçek motor (kumru-core, demo kipi)

- **CI denemesi (bu tur):** 1 / 12 (itildi, sonuç bekleniyor)
- **Yapılan:** `kumru-ffi` artık `kumru-core`'u sarıyor (`src/engine.rs`), `core/` değişmedi. Yerelde (Docker
  `rust:1.100.1`, Linux) `cargo test --locked` geçti: anahtarla giriş, demo postası, FTS5 araması, yeni anahtar,
  durdur/yeniden başlat. Kabuk: indirme (paylaşım sayfası), `window.open`, demo bayrağı (Debug), paket kimliği
  `dev.ardaemiro.kumru`. XCUITest 8 sınama. İş akışına TestFlight kapısı ve işi eklendi (çalıştırılmadı).
- **Henüz görülmeyen (CI'da çıkacak):** gömülü SQLite ve kumru-core'un iOS hedeflerine derlenmesi, bağlayıcı
  bayrakları (`build/Rust.xcconfig`), yeni Swift kodu, 8 arayüz sınaması.
- **Bilinen not:** yerel `main`'de itilmemiş `kumru-mail` commit'leri vardı; bu dal onları yayımlamamak için
  `origin/main` ile birleştirildi. `kumru-core` ileride `kumru-mail`'e (TLS) bağlanınca `kumru-ffi/Cargo.lock`
  yenilenmeli ve TLS sandığının iOS derlemesi bu hatta görülmeli.
- **Sıradaki adım:** çalışmayı izle; kırmızıysa `gh run view --log-failed` + artifact'taki `sinama.log` ve ekran görüntüleri.

## Tur 1: yer tutucu motor (bitti)

2 denemede yeşil. Son çalışma: https://github.com/ardaemirokutan/kumru/actions/runs/48044733706 (commit cfa7ff5).
Koşucu `macos-26` (arm64, macOS 26.7.2), Xcode 26.6 (17F113), Rust 1.100.1, XcodeGen 2.49.0, iPhone 17 Pro / iOS 26.5.
