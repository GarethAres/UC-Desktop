#!/bin/sh
# Use the checkout's installed TypeScript runner, without a global pnpm.
set -eu
export UC_DESKTOP_CALLER_CWD="$(pwd)"
cd -- "$(dirname -- "$(readlink -f -- "$0")")"
if [ ! -f dist/renderer/index.html ] || [ ! -f dist/main/backend_entry.py ]; then
  printf '%s\n' '请先按 README 安装依赖并运行 pnpm build。' >&2
  exit 1
fi
exec node --import tsx scripts/browser.ts "$@"
