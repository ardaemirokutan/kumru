#!/bin/bash
# Rust motorunu (ios/kumru-ffi -> core/kumru-core) yerel modül için statik kitaplık olarak derler.
# EAS kancaları (package.json): iOS eas-build-pre-install (pod install post-install kancasından önce koşar ve .a o anda
# var olmalı; EAS 40878d20), Android eas-build-post-install (NDK sürümü node_modules/react-native'den okunur). Elle: scripts/motor.sh ios|ios-sim|android
#   ios      -> aarch64-apple-ios          (cihaz)          çıktı: modules/kumru-engine/ios/
#   ios-sim  -> aarch64-apple-ios-sim + x86_64-apple-ios (simülatör, lipo ile tek .a)
#   android  -> aarch64-linux-android + x86_64-linux-android  çıktı: modules/kumru-engine/android/rust/<abi>/
set -euo pipefail
cd "$(dirname "$0")/.."
KOK=$(cd ../.. && pwd)
FFI="$KOK/ios/kumru-ffi"
MOD=modules/kumru-engine
export CARGO_TARGET_DIR="$PWD/$MOD/build/rust" # ios/ klasörüne yazılmasın

HEDEF=${1:-}
if [ -z "$HEDEF" ]; then
  # EAS: platform derleme ortamından, iOS simülatör mü cihaz mı eas.json'daki MOTOR_IOS'tan.
  case "${EAS_BUILD_PLATFORM:-}" in
    ios) HEDEF=${MOTOR_IOS:-ios} ;;
    android) HEDEF=android ;;
    *) echo "Kullanım: $0 ios|ios-sim|android"; exit 1 ;;
  esac
fi

if ! command -v cargo >/dev/null; then
  [ -f "$HOME/.cargo/env" ] || curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  # shellcheck disable=SC1091
  source "$HOME/.cargo/env"
fi

# derle <rust hedefi> <çıktı klasörü>: libkumru_ffi.a + kumru.h + rust-libs.txt (rustc'nin native-static-libs notu).
derle() {
  rustup target add "$1"
  mkdir -p "$2"
  cargo rustc --manifest-path "$FFI/Cargo.toml" --release --locked --lib --target "$1" -- --print native-static-libs 2>&1 | tee "$2/cargo.log"
  cp "$CARGO_TARGET_DIR/$1/release/libkumru_ffi.a" "$2/"
  libs=$(sed -n 's/.*native-static-libs: //p' "$2/cargo.log" | tail -n 1)
  # Önbellekten gelen derlemede not yazılmaz: önceki dosya kalır.
  if [ -n "$libs" ]; then echo "$libs" > "$2/rust-libs.txt"; fi
  test -s "$2/rust-libs.txt" || { echo "rust-libs.txt yok: $CARGO_TARGET_DIR/$1 silinip yeniden deneyin" >&2; exit 1; }
}

case "$HEDEF" in
  ios|ios-sim)
    export IPHONEOS_DEPLOYMENT_TARGET=15.1 # podspec ile aynı en düşük sürüm (gömülü SQLite'ın C derlemesi de)
    if [ "$HEDEF" = ios ]; then
      derle aarch64-apple-ios "$MOD/ios"
    else
      # Simülatör derlemesi arm64 + x86_64 bağlar (EAS f1a60149: x86_64 için kumru_* bulunamadı): iki dilim tek .a'da.
      derle aarch64-apple-ios-sim "$MOD/ios"
      derle x86_64-apple-ios "$MOD/build/ios-x86_64"
      lipo -create "$CARGO_TARGET_DIR/aarch64-apple-ios-sim/release/libkumru_ffi.a" "$CARGO_TARGET_DIR/x86_64-apple-ios/release/libkumru_ffi.a" -output "$MOD/ios/libkumru_ffi.a"
    fi
    cp "$FFI/include/kumru.h" "$MOD/ios/"
    ;;
  android)
    SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
    NDK=${ANDROID_NDK_HOME:-}
    # React Native'in istediği NDK sürümü varsa o, yoksa kurulu en yenisi.
    RN_NDK=$(sed -n 's/^ndkVersion = "\(.*\)"/\1/p' node_modules/react-native/gradle/libs.versions.toml 2>/dev/null || true)
    if [ -z "$NDK" ] && [ -n "$SDK" ]; then
      if [ -n "$RN_NDK" ] && [ -d "$SDK/ndk/$RN_NDK" ]; then NDK="$SDK/ndk/$RN_NDK"; else NDK=$(ls -d "$SDK"/ndk/* 2>/dev/null | sort -V | tail -n 1); fi
    fi
    [ -n "$NDK" ] && [ -d "$NDK" ] || { echo "Android NDK bulunamadı (ANDROID_NDK_HOME ya da ANDROID_HOME/ndk)" >&2; exit 1; }
    TC=$(ls -d "$NDK"/toolchains/llvm/prebuilt/* | head -n 1)/bin
    API=24 # React Native'in en düşük Android sürümü (minSdk)
    for pair in aarch64-linux-android:arm64-v8a x86_64-linux-android:x86_64; do
      T=${pair%%:*}; ABI=${pair##*:}; V=$(echo "$T" | tr 'a-z-' 'A-Z_'); v=$(echo "$T" | tr '-' '_')
      # Gömülü SQLite ve ring'in C/asm kaynakları NDK clang'ıyla derlenir.
      export "CC_$v=$TC/$T$API-clang" "AR_$v=$TC/llvm-ar" "CARGO_TARGET_${V}_LINKER=$TC/$T$API-clang"
      derle "$T" "$MOD/android/rust/$ABI"
    done
    cp "$FFI/include/kumru.h" "$MOD/android/rust/"
    ;;
  *) echo "Bilinmeyen hedef: $HEDEF" >&2; exit 1 ;;
esac
