# 开发模式 · Windows Terminal 双标签启动器（改代码自动重启）
# 用法：PowerShell 里 `.\scripts\dev-windows.ps1`
#
# 打开 2 个标签：存档(:3100) + 实时(:3101，SPLIT=false)。改 server/src 下 .ts 自动重启。

$ErrorActionPreference = "Stop"
$tabs = @(
  @{ Title = "DEV 存档 :3100";  Cmd = "run-dev-server.cmd" },
  @{ Title = "DEV 实时 :3101";  Cmd = "run-dev-realtime.cmd" }
)

$wtArgs = @("--window")
foreach ($tab in $tabs) {
  $cmdPath = Join-Path $PSScriptRoot $tab.Cmd
  $wtArgs += @("--title", $tab.Title, "cmd", "/c", "`"$cmdPath`"")
}
Write-Host "[wt] 打开 $($tabs.Count) 个标签（开发模式：存档+实时）" -ForegroundColor Green
& wt @wtArgs
