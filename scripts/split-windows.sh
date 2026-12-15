#!/usr/bin/env bash
# 从 Git Bash 一键开「拆分模式」Windows Terminal 多标签（Redis+代理+存档+核心+三推送）
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$ROOT/scripts/split-windows.ps1"
