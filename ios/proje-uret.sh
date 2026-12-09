#!/bin/bash
# ios/Kumru.xcodeproj dosyasını project.yml'den üretir (macOS). Önce hazirla.sh çalışmış olmalı (build/ klasörü).
# XcodeGen kurulu değilse resmî sürüm arşivini indirir; sürüm ve SHA-256 özeti burada sabittir.
set -euo pipefail
cd "$(dirname "$0")"
SURUM=2.49.0
OZET=ae5598b33a19ad1e23e775d6648f97375c3529c970905f489358a21055b65e53

if command -v xcodegen >/dev/null; then
  xcodegen generate --spec project.yml
  exit
fi
tmp=$(mktemp -d)
curl -fsSL -o "$tmp/xcodegen.zip" "https://github.com/yonaskolb/XcodeGen/releases/download/$SURUM/xcodegen.zip"
echo "$OZET  $tmp/xcodegen.zip" | shasum -a 256 -c -
unzip -q "$tmp/xcodegen.zip" -d "$tmp"
"$tmp/xcodegen/bin/xcodegen" generate --spec project.yml
rm -rf "$tmp"
