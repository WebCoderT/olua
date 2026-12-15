#!/usr/bin/env bash
# 开发模式 · tmux 多窗口启动器（macOS / Linux；每个窗口一个进程，日志实时可见）
# 用法：bash scripts/dev-tmux.sh
# 打开 2 个窗口：存档(:3100) + 实时(:3101)，改 server/src 自动重启。
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
command -v tmux >/dev/null 2>&1 || { echo "需要 tmux：brew install tmux / apt install tmux" >&2; exit 1; }
SESSION=olua-dev
tmux kill-session -t "$SESSION" 2>/dev/null || true
tmux new-session -d -s "$SESSION" -n "api-3100"  "cd '$ROOT' && bash scripts/run-one.sh dev-server"
tmux new-window  -t "$SESSION" -n "realtime-3101" "cd '$ROOT' && bash scripts/run-one.sh dev-realtime"
tmux select-window -t "$SESSION:api-3100"
tmux attach -t "$SESSION"
