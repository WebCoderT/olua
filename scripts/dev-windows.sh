#!/usr/bin/env bash
# 从 Git Bash 一键开「开发模式」Windows Terminal 多标签（存档 + 实时）
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$ROOT/scripts/dev-windows.ps1"
