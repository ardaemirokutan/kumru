#!/bin/sh
# Konakta Rust yok: cargo resmî imajda çalışır. Kullanım: ./docker-cargo.sh cargo test
# Kayıt önbelleği kalıcı dizinde. Sandık core/ çalışma alanının üyesidir: çalışma alanı bağlanır, çıktı core/target/ altındadır.
IMAGE=${KUMRU_RUST_IMAGE:-rust:1.100.1}
CACHE=${KUMRU_CARGO_CACHE:-$HOME/.cache/kumru-cargo}
DIR=$(cd "$(dirname "$0")" && pwd)
exec docker run --rm --name "kumru-mail-build-$$" --network host -u "$(id -u):$(id -g)" -e HOME=/tmp -e CARGO_HOME=/usr/local/cargo -e KUMRU_GM_IMAP -e KUMRU_GM_SMTP \
  -v "$CACHE/registry:/usr/local/cargo/registry" -v "$CACHE/git:/usr/local/cargo/git" \
  -v "$DIR/../..:/w" -w /w/core/kumru-mail "$IMAGE" "$@"
