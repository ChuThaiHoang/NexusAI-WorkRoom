#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo "[LOI] Chua tim thay Node.js. Hay cai Node.js 18+ roi chay lai." >&2
  exit 1
fi
exec node "$ROOT_DIR/orca-vn/server.mjs" "$@"
