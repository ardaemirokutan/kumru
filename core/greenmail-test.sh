#!/bin/sh
# GreenMail uçtan uca testleri: kabı rastgele boş portlarla açar, testleri çalıştırır, kabı her durumda kaldırır.
# Kullanım: core/greenmail-test.sh [kumru-mail|kumru-core] (verilmezse ikisi)
set -e
DIR=$(cd "$(dirname "$0")" && pwd)
NAME="kumru-greenmail-$$"
free_port() {
  python3 -c 'import socket,random
while True:
    p = random.randint(20000, 29999); s = socket.socket()
    try:
        s.bind(("127.0.0.1", p)); s.close(); print(p); break
    except OSError:
        pass'
}
KUMRU_GM_SMTP=$(free_port)
KUMRU_GM_IMAP=$(free_port)
export KUMRU_GM_SMTP KUMRU_GM_IMAP
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT INT TERM
docker run -d --rm --name "$NAME" -p "127.0.0.1:$KUMRU_GM_SMTP:3025" -p "127.0.0.1:$KUMRU_GM_IMAP:3143" \
  -e 'GREENMAIL_OPTS=-Dgreenmail.setup.test.smtp -Dgreenmail.setup.test.imap -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=ben:sifre123@example.com,ali:sifre456@example.com' \
  greenmail/standalone:2.1.9 >/dev/null
i=0
until python3 -c "import socket,sys; s=socket.create_connection(('127.0.0.1',$KUMRU_GM_IMAP),2); sys.exit(0 if s.recv(64).startswith(b'* OK') else 1)" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 90 ]; then echo "GreenMail açılmadı"; exit 1; fi
  sleep 1
done
cd "$DIR/kumru-mail"
for p in ${1:-kumru-core}; do
  ./docker-cargo.sh cargo test -p "$p" --features greenmail --test ${KUMRU_GM_TEST:-greenmail} -- --nocapture
done
