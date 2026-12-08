#!/bin/sh
# Xcode derlemesinden önce çalışır (macOS): Rust kitaplığını derler, web/ kopyasını ve uygulama simgesini üretir.
# Kullanım: ios/hazirla.sh [rust hedefi ...]   (varsayılan: aarch64-apple-ios-sim)
set -eu
cd "$(dirname "$0")"
[ $# -gt 0 ] || set -- aarch64-apple-ios-sim

for target in "$@"; do
  cargo build --manifest-path kumru-ffi/Cargo.toml --release --locked --target "$target"
done

# Arayüz: depoda tek kopya web/ altında; uygulama paketine buradan girer.
rm -rf build/web
mkdir -p build
cp -R ../web build/web

# Simge: mevcut logo (tam kaplayan 512 px sürüm) 1024 px'e büyütülür.
sips -s format png -z 1024 1024 ../web/icons/kumru-maskable-512.png --out Kumru/Assets.xcassets/AppIcon.appiconset/kumru-1024.png >/dev/null
