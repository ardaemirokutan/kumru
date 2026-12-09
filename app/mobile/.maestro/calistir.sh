#!/bin/bash
# Codemagic Mac'inde: simülatör kur, uygulamayı yükle, her akışı açık + koyu temada video kaydıyla koştur.
# Kullanım: calistir.sh <Uygulama.app> <çıktı klasörü>. Bir akış düşse de diğerleri koşar; sonuç durum.txt'de.
set -uo pipefail
APP=$1; OUT=$2; AKIS=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
curl -fsSL "https://get.maestro.mobile.dev" | bash
export PATH="$PATH:$HOME/.maestro/bin" MAESTRO_CLI_NO_ANALYTICS=true MAESTRO_DRIVER_STARTUP_TIMEOUT=240000

# Cihazı destekleyen en yeni iOS çalışma zamanı; iPhone 17 Pro yoksa en yeni iPhone Pro. (Bazı Mac'lerde cihaza özel
# "iOS-27-2-iPhone19-4" gibi çalışma zamanları da var; yalnız sürüme bakınca simctl create "Invalid device" verir.)
read -r RUNTIME CIHAZ < <(xcrun simctl list runtimes -j | python3 -c "
import json,sys
r=[x for x in json.load(sys.stdin)['runtimes'] if x['platform']=='iOS' and x['isAvailable']]
r.sort(key=lambda x:([int(p) for p in x['version'].split('.')], any(t['name']=='iPhone 17 Pro' for t in x.get('supportedDeviceTypes',[]))))
for x in reversed(r):
  d=[t['name'] for t in x.get('supportedDeviceTypes',[]) if t['name'].startswith('iPhone') and t['name'].endswith(' Pro')]
  if d: print(x['identifier'], 'iPhone 17 Pro' if 'iPhone 17 Pro' in d else d[-1]); break")
echo "cihaz: $CIHAZ $RUNTIME" | tee "$OUT/durum.txt"
UDID=$(xcrun simctl create Test "$CIHAZ" "$RUNTIME")
xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b
xcrun simctl spawn "$UDID" defaults write -g AppleLanguages -array tr-TR
xcrun simctl spawn "$UDID" defaults write -g AppleLocale -string tr_TR
xcrun simctl shutdown "$UDID"; xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b
xcrun simctl status_bar "$UDID" override --time 9:41 --batteryLevel 100 --batteryState charged 2>/dev/null || true
xcrun simctl install "$UDID" "$APP"

# Açılış teşhisi (Maestro'dan önce): 25 sn konsol, süreç yaşıyor mu, ekran, log show, çökme raporları -> acilis/
BID=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$APP/Info.plist")
EXE=$(/usr/libexec/PlistBuddy -c "Print :CFBundleExecutable" "$APP/Info.plist")
mkdir -p "$OUT/acilis"
xcrun simctl launch --console-pty "$UDID" "$BID" > "$OUT/acilis/konsol.txt" 2>&1 &
KONSOL=$!; sleep 25; kill "$KONSOL" 2>/dev/null
xcrun simctl spawn "$UDID" launchctl list > "$OUT/acilis/launchctl.txt" 2>&1
grep -q "$BID" "$OUT/acilis/launchctl.txt" && echo "acilis: süreç 25 sn sonra yaşıyor" >> "$OUT/durum.txt" || echo "acilis: SÜREÇ YOK (çöktü)" >> "$OUT/durum.txt"
xcrun simctl io "$UDID" screenshot "$OUT/acilis/ekran.png"
xcrun simctl spawn "$UDID" log show --last 2m --style compact --predicate "process == \"$EXE\" OR subsystem CONTAINS \"com.facebook.react\"" > "$OUT/acilis/log-show.txt" 2>&1
find ~/Library/Logs/DiagnosticReports -name "*.ips" -newer "$APP/Info.plist" -exec cp {} "$OUT/acilis/" \; 2>/dev/null
ls ~/Library/Logs/DiagnosticReports > "$OUT/acilis/raporlar.txt" 2>&1
xcrun simctl terminate "$UDID" "$BID" 2>/dev/null
xcrun simctl spawn "$UDID" log stream --level error --predicate 'process == "Kumru"' > "$OUT/log.txt" 2>&1 &

cd "$OUT"   # takeScreenshot göreli yolları buraya yazar
for tema in ${TEMALAR:-light dark}; do
  xcrun simctl ui "$UDID" appearance "$tema"
  for f in "$AKIS"/[0-9]*.yaml; do
    ad="$tema-$(basename "$f" .yaml)"
    xcrun simctl io "$UDID" recordVideo --codec h264 --force "$OUT/$ad.mp4" > /dev/null 2>&1 &
    KAYIT=$!; sleep 2
    if maestro --device "$UDID" test -e TEMA="$tema" --debug-output "$OUT/debug/$ad" --test-output-dir "$OUT/debug/$ad" "$f"; then
      echo "$ad ok" >> "$OUT/durum.txt"
    else
      echo "$ad HATA" >> "$OUT/durum.txt"
      maestro --device "$UDID" hierarchy > "$OUT/$ad-agac.json" 2>/dev/null || true
      xcrun simctl io "$UDID" screenshot "$OUT/$ad-hata.png"
    fi
    kill -INT "$KAYIT"; wait "$KAYIT" 2>/dev/null
  done
done
cat "$OUT/durum.txt"
