#!/bin/sh
# Resmî rust imajında clippy yok: atılan kapta (root) kurulur. Kaynak ve kayıt önbelleği SALT OKUNUR bağlanır,
# derleme çıktısı kabın içinde kalır; böylece çalışma ağacına root sahipli dosya düşmez.
IMAGE=${KUMRU_RUST_IMAGE:-rust:1.100.1}
CACHE=${KUMRU_CARGO_CACHE:-$HOME/.cache/kumru-cargo}
DIR=$(cd "$(dirname "$0")" && pwd)
exec docker run --rm --name "kumru-mail-clippy-$$" -e CARGO_TARGET_DIR=/tmp/t \
  -v "$CACHE/registry:/usr/local/cargo/registry:ro" -v "$DIR/../..:/w:ro" -w /w/core/kumru-mail "$IMAGE" \
  sh -c 'rustup component add clippy >/dev/null 2>&1 && cargo clippy --offline --all-targets --all-features -- -D warnings'
