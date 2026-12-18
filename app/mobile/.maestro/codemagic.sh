#!/bin/bash
# Codemagic'te kumru-ios-test'i başlatır, bitmesini bekler, test.zip'i indirip açar.
# Kullanım: CODEMAGIC_TOKEN=... bash app/mobile/.maestro/codemagic.sh [dal]   (varsayılan dal: codemagic-test)
# Çıktı: ~/projeler/kumru-tasarim/yerel/codemagic/<tarih-saat>/  (Belirteç yalnız ortamdan okunur, hiçbir yere yazılmaz.)
set -euo pipefail
: "${CODEMAGIC_TOKEN:?CODEMAGIC_TOKEN gerekli}"
DAL=${1:-codemagic-test}
API=https://api.codemagic.io
REPO=https://github.com/ardaemirokutan/kumru.git
cm() { curl -fsS -H "x-auth-token: $CODEMAGIC_TOKEN" -H "Content-Type: application/json" "$@"; }

# Uygulama Codemagic'te yoksa eklenir (depo herkese açık: https adresi yeter).
APP_ID=$(cm "$API/apps" | python3 -c "import json,sys; a=[x['_id'] for x in json.load(sys.stdin)['applications'] if 'ardaemirokutan/kumru' in x.get('repository',{}).get('htmlUrl','')]; print(a[0] if a else '')")
if [ -z "$APP_ID" ]; then
  APP_ID=$(cm -X POST "$API/apps" -d "{\"repositoryUrl\":\"$REPO\"}" | python3 -c "import json,sys; print(json.load(sys.stdin)['_id'])")
fi
BUILD=$(cm -X POST "$API/builds" -d "{\"appId\":\"$APP_ID\",\"workflowId\":\"kumru-ios-test\",\"branch\":\"$DAL\"}" | python3 -c "import json,sys; print(json.load(sys.stdin)['buildId'])")
echo "app $APP_ID build $BUILD  https://codemagic.io/app/$APP_ID/build/$BUILD"

while :; do
  sleep 60
  J=$(cm "$API/builds/$BUILD")
  DURUM=$(echo "$J" | python3 -c "import json,sys; print(json.load(sys.stdin)['build']['status'])")
  echo "$(date +%H:%M) $DURUM"
  case "$DURUM" in finished|failed|canceled|timeout|skipped) break ;; esac
done

HEDEF="$HOME/projeler/kumru-tasarim/yerel/codemagic/$(date +%Y-%m-%d_%H%M)"
mkdir -p "$HEDEF"
echo "$J" | python3 -c "
import json,sys
b=json.load(sys.stdin)['build']
for s in b.get('buildActions',[]): print(s.get('status'), s.get('name'))
for a in b.get('artefacts',[]): print('ARTEFAKT', a['url'])" | tee "$HEDEF/adimlar.txt"
URL=$(sed -n 's/^ARTEFAKT //p' "$HEDEF/adimlar.txt" | grep test.zip | head -1 || true)
if [ -n "$URL" ]; then
  # Yönlendirilen depolama adresi yetki başlığıyla 403 verir: adresi al, başlıksız indir.
  IMZALI=$(curl -sS -o /dev/null -w "%{redirect_url}" -H "x-auth-token: $CODEMAGIC_TOKEN" "$URL")
  curl -fsS -o "$HEDEF/test.zip" "$IMZALI" && unzip -qo "$HEDEF/test.zip" -d "$HEDEF" && cat "$HEDEF/durum.txt"
fi
echo "$DURUM $HEDEF"
