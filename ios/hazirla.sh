#!/bin/bash
# Xcode derlemesinden önce çalışır (macOS): Rust kitaplığını derler, web/ kopyasını ve uygulama simgesini üretir.
# Kullanım: ios/hazirla.sh [rust hedefi ...]   (varsayılan: aarch64-apple-ios-sim)
set -euo pipefail
cd "$(dirname "$0")"
[ $# -gt 0 ] || set -- aarch64-apple-ios-sim
mkdir -p build

# Gömülü SQLite'ın C derlemesi de uygulamayla aynı en düşük iOS sürümünü hedeflesin (project.yml: deploymentTarget).
export IPHONEOS_DEPLOYMENT_TARGET=16.0

for target in "$@"; do
  # rustc, statik kitaplığın bağlanırken istediği sistem kitaplıklarını "native-static-libs" notuyla yazar.
  cargo rustc --manifest-path kumru-ffi/Cargo.toml --release --locked --lib --target "$target" -- --print native-static-libs 2>&1 | tee "build/cargo-$target.log"
  libs=$(sed -n 's/.*native-static-libs: //p' "build/cargo-$target.log" | tail -n 1)
  # Not yalnız gerçekten derleme olduysa çıkar; çıkmadıysa önceki dosya kalır.
  if [ -n "$libs" ]; then echo "KUMRU_RUST_LIBS = $libs" > build/Rust.xcconfig; fi
done
test -f build/Rust.xcconfig || { echo "build/Rust.xcconfig yok: kumru-ffi/target klasörünü silip yeniden deneyin" >&2; exit 1; }
cat build/Rust.xcconfig

# Arayüz: depoda tek kopya web/ altında; uygulama paketine buradan girer.
rm -rf build/web
cp -R ../web build/web

# Simge: mevcut logo (tam kaplayan 512 px sürüm) 1024 px'e büyütülür.
sips -s format png -z 1024 1024 ../web/icons/kumru-maskable-512.png --out Kumru/Assets.xcassets/AppIcon.appiconset/kumru-1024.png >/dev/null
