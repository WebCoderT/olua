#!/usr/bin/env bash
# 拆分模式 · tmux 多窗口启动器（macOS / Linux；每个窗口一个进程，日志实时可见）
# 用法：bash scripts/split-tmux.sh
# 打开 7 个窗口：Redis/代理/存档/核心/三推送，标题带区/频道。
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
command -v tmux >/dev/null 2>&1 || { echo "需要 tmux：brew install tmux / apt install tmux" >&2; exit 1; }

echo "[build] 编译服务端 ..."
(cd "$ROOT/server" && npm run build >/dev/null)

SESSION=olua-split
tmux kill-session -t "$SESSION" 2>/dev/null || true
tmux new-session -d -s "$SESSION" -n "redis-6380" "cd '$ROOT' && bash scripts/run-one.sh redis"
for spec in "proxy-3100:proxy" "api-3200:server" "core-3101:core" "push-z1-self:push-self" "push-z1-map:push-map" "push-z1-combat:push-combat"; do
  win="${spec%%:*}"; role="${spec##*:}"
  tmux new-window -t "$SESSION" -n "$win" "cd '$ROOT' && bash scripts/run-one.sh $role"
done
tmux select-window -t "$SESSION:core-3101"
tmux attach -t "$SESSION"
