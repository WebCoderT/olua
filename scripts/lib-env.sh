#!/usr/bin/env bash
# 本地运行环境公共变量（开发模式 / 拆分测试模式共用）
# 用法：source "$(dirname "$0")/lib-env.sh"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REDIS_DIR="$ROOT/.tools/redis5"
REDIS_SERVER="$REDIS_DIR/redis-server.exe"
REDIS_CLI="$REDIS_DIR/redis-cli.exe"
# 默认 6380：避开 Windows 上可能常驻的 Redis 3.0 服务（占 6379 且非管理员停不掉）
REDIS_PORT="${REDIS_PORT:-6380}"

need() { command -v "$1" >/dev/null 2>&1 || { echo "缺少命令：$1" >&2; exit 1; }; }

# 确保 Redis 5（支持 Streams）在跑；已跑则跳过
# 检测目标端口上的 Redis 是否支持 Streams（xgroup 是 5.0+ 才有）
redis_has_streams() {
  "$REDIS_CLI" -p "$REDIS_PORT" xgroup CREATE __probe__ probe 0 MKSTREAM 2>&1 | grep -qv "unknown command"
}

start_redis() {
  need "$REDIS_SERVER"
  if "$REDIS_CLI" -p "$REDIS_PORT" ping 2>/dev/null | grep -q PONG; then
    if redis_has_streams; then
      echo "[redis] 已在 $REDIS_PORT 运行（支持 Streams）"
      return
    else
      echo "[redis] 端口 $REDIS_PORT 上是旧版 Redis（无 Streams），换端口 ${REDIS_PORT}+1 ..." >&2
      REDIS_PORT=$((REDIS_PORT + 1))
    fi
  fi
  echo "[redis] 启动 Redis 5 ($REDIS_PORT) ..."
  "$REDIS_SERVER" --port "$REDIS_PORT" --save "" --appendonly no --daemonize no \
    >"$REDIS_DIR/redis.log" 2>&1 &
  echo $! >"$REDIS_DIR/redis.pid"
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    "$REDIS_CLI" -p "$REDIS_PORT" ping 2>/dev/null | grep -q PONG && { echo "[redis] 就绪"; return; }
    sleep 0.5
  done
  echo "[redis] 启动失败，看 $REDIS_DIR/redis.log" >&2
  exit 1
}

stop_redis() {
  if [ -f "$REDIS_DIR/redis.pid" ]; then
    kill "$(cat "$REDIS_DIR/redis.pid")" 2>/dev/null || true
    rm -f "$REDIS_DIR/redis.pid"
    echo "[redis] 已停止"
  else
    "$REDIS_CLI" -p "$REDIS_PORT" shutdown 2>/dev/null || true
    echo "[redis] 已停止"
  fi
}
