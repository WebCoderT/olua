#!/usr/bin/env bash
# 测试模式：模拟线上拆分部署（1 计算核心 + 3 无状态推送进程 + Redis5，全部本地）
#
#   REALTIME_SPLIT=true
#   代理      ws-proxy.cjs     → http://localhost:3100/api（客户端只认这个端口，按路径分流）
#   存档进程  main.js         → :3200（登录 / 取票，经代理转发）
#   计算核心  main.realtime.js → 全部游戏状态与计算，不持客户端 socket
#   推送 self main.push.js     → ws://localhost:3111/api/realtime
#   推送 map  main.push.js     → ws://localhost:3112/api/realtime/map
#   推送 combat main.push.js   → ws://localhost:3113/api/realtime/combat
#   Redis 5                   → localhost:$REDIS_PORT（Streams 总线）
#
# 每个进程日志单独写到 server/logs/local-*，按区/频道分开看。
# 用法：bash scripts/test-split.sh   （Ctrl+C 停止全部；先 npm run build）
set -u
source "$(dirname "$0")/lib-env.sh"

need node
cd "$ROOT/server"

# 前置：编译（拆分入口走 dist）
echo "[build] 编译服务端 ..."
npm run build >/dev/null 2>&1 || { echo "编译失败" >&2; exit 1; }

start_redis
mkdir -p logs

echo "────────────────────────────────────────────────────────"
echo " 拆分测试模式（1 核心 + 3 推送 + Redis5）"
echo "   API      http://localhost:3100/api（代理，客户端直连这个）"
echo "   存档     :3200  (HTTP，经代理)"
echo "   核心     :3101  (REALTIME_SPLIT=true)"
echo "   WS self  ws://localhost:3111/api/realtime"
echo "   WS map   ws://localhost:3112/api/realtime/map"
echo "   WS combat ws://localhost:3113/api/realtime/combat"
echo "   日志     server/logs/local-*.log"
echo "   客户端：Cocos 预览直连 3100；WS 需按上面的端口（见下方说明）"
echo "────────────────────────────────────────────────────────"

PIDS=()
run() {
  local name="$1"; shift
  echo "[start] $name"
  ( "$@" >"logs/local-$name.log" 2>&1 ) &
  PIDS+=($!)
}

cleanup() {
  echo "\n[test-split] 停止所有服务..."
  for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done
  stop_redis
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

NODE_FLAGS="--disable-warning=ExperimentalWarning"

# 存档进程（登录 / 取票 / HTTP 接口）：改到 3200，代理占 3100
run server env PORT=3200 node $NODE_FLAGS dist/main.js

# 本地反向代理（3100）：模拟线上 nginx 的 /api/realtime* 分流，客户端无感
run proxy node "$ROOT/scripts/ws-proxy.cjs"

# 计算核心（SPLIT=true，把成品帧发布到 Redis Streams）
run core env REALTIME_SPLIT=true REDIS_URL=redis://127.0.0.1:$REDIS_PORT \
  node $NODE_FLAGS dist/main.realtime.js

# 三条推送进程（各服务一个频道，实例 id 带区号，日志按频道分文件）
run push-self env REALTIME_SPLIT=true REDIS_URL=redis://127.0.0.1:$REDIS_PORT \
  REALTIME_PORT=3111 PUSH_CHANNEL=self PUSH_ZONE_ID=1 PUSH_INSTANCE_ID=z1-self-1 \
  node $NODE_FLAGS dist/main.push.js
run push-map env REALTIME_SPLIT=true REDIS_URL=redis://127.0.0.1:$REDIS_PORT \
  REALTIME_PORT=3112 PUSH_CHANNEL=map PUSH_ZONE_ID=1 PUSH_INSTANCE_ID=z1-map-1 \
  node $NODE_FLAGS dist/main.push.js
run push-combat env REALTIME_SPLIT=true REDIS_URL=redis://127.0.0.1:$REDIS_PORT \
  REALTIME_PORT=3113 PUSH_CHANNEL=combat PUSH_ZONE_ID=1 PUSH_INSTANCE_ID=z1-combat-1 \
  node $NODE_FLAGS dist/main.push.js

wait
