#!/usr/bin/env bash
# 开发模式：单进程、改代码实时生效（ts-node + nodemon 监听 server/src 自动重启）
#
#   REALTIME_SPLIT=false
#   存档进程 main.ts        → http://localhost:3100/api
#   实时进程 main.realtime.ts → ws://localhost:3101/api/realtime
#   Redis 5                  → localhost:$REDIS_PORT（dev 不用 split，但一起起，方便随时切换）
#
# 用法：bash scripts/dev.sh        （Ctrl+C 停止全部）
set -u
source "$(dirname "$0")/lib-env.sh"

need node
cd "$ROOT/server"
start_redis

echo "────────────────────────────────────────────────────────"
echo " 开发模式（改 server/src 下任意 .ts 自动重启）"
echo "   API      http://localhost:3100/api"
echo "   WS       ws://localhost:3101/api/realtime"
echo "   Redis    localhost:$REDIS_PORT"
echo "   客户端：Cocos 编辑器打开 client/，预览自动连 3100"
echo "────────────────────────────────────────────────────────"

PIDS=()
cleanup() {
  echo "\n[dev] 停止所有服务..."
  for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done
  stop_redis
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

NODEMON="./node_modules/.bin/nodemon"
EXEC_CMD="node --disable-warning=ExperimentalWarning -r ts-node/register"

# 存档进程（3100）：与 npm run dev 同口径
"$NODEMON" --watch src --ext ts --delay 1.5s --legacy-watch --exec "$EXEC_CMD" src/main.ts &
PIDS+=($!)

# 实时进程（3101）：SPLIT=false，单进程既算又推
REALTIME_SPLIT=false "$NODEMON" --watch src --ext ts --delay 1.5s --legacy-watch --exec "$EXEC_CMD" src/main.realtime.ts &
PIDS+=($!)

wait
