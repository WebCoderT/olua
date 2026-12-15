# 拆分模式 · Windows Terminal 多标签启动器（每个标签一个进程，日志实时可见）
# 用法：PowerShell 里 `.\scripts\split-windows.ps1`
#
# 打开 7 个标签：Redis / 代理 / 存档 / 计算核心 / push-self / push-map / push-combat
# 每个标签标题带区/频道，日志直接打在自己窗口里，互不干扰。

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

# 先编译（拆分入口走 dist）
Write-Host "[build] 编译服务端 ..." -ForegroundColor Cyan
Push-Location "$root\server"
& npm run build | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Error "编译失败"; Pop-Location; exit 1 }
Pop-Location

$tabs = @(
  @{ Title = "REDIS5 :6380";   Cmd = "run-redis.cmd" },
  @{ Title = "PROXY :3100";    Cmd = "run-proxy.cmd" },
  @{ Title = "SERVER :3200";   Cmd = "run-server.cmd" },
  @{ Title = "CORE :3101";     Cmd = "run-core.cmd" },
  @{ Title = "PUSH z1/self";   Cmd = "run-push-self.cmd" },
  @{ Title = "PUSH z1/map";    Cmd = "run-push-map.cmd" },
  @{ Title = "PUSH z1/combat"; Cmd = "run-push-combat.cmd" }
)

$wtArgs = @("--window")
foreach ($tab in $tabs) {
  $cmdPath = Join-Path $PSScriptRoot $tab.Cmd
  $wtArgs += @("--title", $tab.Title, "cmd", "/c", "`"$cmdPath`"")
}
Write-Host "[wt] 打开 $($tabs.Count) 个标签（Redis/代理/存档/核心/三推送）" -ForegroundColor Green
& wt @wtArgs
