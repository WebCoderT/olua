#!/usr/bin/env bash
# 单进程前台启动器（供 Windows Terminal 每个标签页调用）
# 用法：bash scripts/run-one.sh <role>
#   role ∈ redis | proxy | server | core | push-self | push-map | push-combat | dev-server | dev-realtime
#
# 日志直接打到当前终端窗口（不重定向到文件），窗口标题带区/频道，多窗口互不干扰。
set -u
# 清掉受限终端注入的 NODE_OPTIONS shim（会让 node 子进程静默起不来；普通终端无此变量，无害）
unset NODE_OPTIONS
source "$(dirname "$0")/lib-env.sh"

ROLE="${1:?用法: bash scripts/run-one.sh <role>}"
cd "$ROOT/server"

# 设置终端/窗口标题（Git Bash 的 conhost 与 Windows Terminal 都认这个 ANSI 序列）
title() { printf '\033]0;%s\007' "$1"; }

case "$ROLE" in
  redis)
    title "OLUA · Redis5 :$REDIS_PORT"
    echo "=== Redis 5（Streams）:$REDIS_PORT ==="
    # 前台运行，Ctrl+C 停；日志直接输出到本窗口
    exec "$REDIS_SERVER" --port "$REDIS_PORT" --save "" --appendonly no
    ;;

  proxy)
    title "OLUA · 代理 :3100"
    echo "=== 本地代理 :3100（API→3200 / self→3111 map→3112 combat→3113 admin→3101）==="
    exec node "$ROOT/scripts/ws-proxy.cjs"
    ;;

  server)
    title "OLUA · 存档 :3200"
    echo "=== 存档进程 :3200（登录/取票等 HTTP）==="
    exec env PORT=3200 node --disable-warning=ExperimentalWarning dist/main.js
    ;;

  dev-server)
    title "OLUA · 开发 存档 :3100"
    echo "=== 开发模式 存档 :3100（改 src 自动重启）==="
    exec ./node_modules/.bin/nodemon --watch src --ext ts --delay 1.5s --legacy-watch \
      --exec "node --disable-warning=ExperimentalWarning -r ts-node/register" src/main.ts
    ;;

  dev-realtime)
    title "OLUA · 开发 实时 :3101"
    echo "=== 开发模式 实时 :3101（SPLIT=false，改 src 自动重启）==="
    exec env REALTIME_SPLIT=false ./node_modules/.bin/nodemon --watch src --ext ts --delay 1.5s --legacy-watch \
      --exec "node --disable-warning=ExperimentalWarning -r ts-node/register" src/main.realtime.ts
    ;;

  core)
    title "OLUA · 计算核心 :3101"
    echo "=== 计算核心 :3101（SPLIT=true，全部游戏状态与计算，不持客户端 socket）==="
    exec env REALTIME_SPLIT=true REDIS_URL=redis://127.0.0.1:$REDIS_PORT \
      node --disable-warning=ExperimentalWarning dist/main.realtime.js
    ;;

  push-self)
    title "OLUA · z1/self :3111"
    echo "=== 推送 区1/self :3111（日志上下文 Push:z1/self）==="
    exec env REALTIME_SPLIT=true REDIS_URL=redis://127.0.0.1:$REDIS_PORT \
      REALTIME_PORT=3111 PUSH_CHANNEL=self PUSH_ZONE_ID=1 PUSH_INSTANCE_ID=z1-self-1 \
      node --disable-warning=ExperimentalWarning dist/main.push.js
    ;;

  push-map)
    title "OLUA · z1/map :3112"
    echo "=== 推送 区1/map :3112（日志上下文 Push:z1/map）==="
    exec env REALTIME_SPLIT=true REDIS_URL=redis://127.0.0.1:$REDIS_PORT \
      REALTIME_PORT=3112 PUSH_CHANNEL=map PUSH_ZONE_ID=1 PUSH_INSTANCE_ID=z1-map-1 \
      node --disable-warning=ExperimentalWarning dist/main.push.js
    ;;

  push-combat)
    title "OLUA · z1/combat :3113"
    echo "=== 推送 区1/combat :3113（日志上下文 Push:z1/combat）==="
    exec env REALTIME_SPLIT=true REDIS_URL=redis://127.0.0.1:$REDIS_PORT \
      REALTIME_PORT=3113 PUSH_CHANNEL=combat PUSH_ZONE_ID=1 PUSH_INSTANCE_ID=z1-combat-1 \
      node --disable-warning=ExperimentalWarning dist/main.push.js
    ;;

  *)
    echo "未知 role: $ROLE" >&2
    exit 1
    ;;
esac
