#!/bin/sh
# Start the built application without requiring Node on the user's PATH.
set -eu
APP_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ ! -f "$APP_DIR/dist/main/index.cjs" ]; then
  printf '%s\n' '请先按 README 安装依赖并运行 pnpm build。' >&2
  exit 1
fi
if [ -x "$APP_DIR/node_modules/electron/dist/electron" ]; then
  exec "$APP_DIR/node_modules/electron/dist/electron" "$APP_DIR" "$@"
fi
printf '%s\n' '未找到 Electron。请先执行 pnpm exec install-electron。' >&2
exit 1
