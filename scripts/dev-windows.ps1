# 开发模式 · Windows Terminal 双标签启动器（改代码自动重启）
# 用法：PowerShell 里 `.\scripts\dev-windows.ps1`
#
# 打开 2 个标签：存档(:3100) + 实时(:3101，SPLIT=false)。改 server/src 下 .ts 自动重启。

# 不用 ErrorActionPreference=Stop：node/npm 往 stderr 写正常进度会被误判为终止错误
$ErrorActionPreference = "Continue"
# 清掉受限终端注入的 NODE_OPTIONS shim（会让 node 子进程静默起不来）
$env:NODE_OPTIONS = ""
$tabs = @(
  @{ Title = "DEV 存档 :3100";  Cmd = "run-dev-server.cmd" },
  @{ Title = "DEV 实时 :3101";  Cmd = "run-dev-realtime.cmd" }
)

# 标签间用 `;` + `new-tab` 分隔；整条命令 `"cmd /c <path>"` 作为一个参数传给 wt
$q = [char]34
$wtArgs = @("--window")
for ($i = 0; $i -lt $tabs.Count; $i++) {
  $cmdPath = Join-Path $PSScriptRoot $tabs[$i].Cmd
  $oneCmd = "cmd /c " + $q + $cmdPath + $q
  if ($i -gt 0) { $wtArgs += @(";", "new-tab") }
  $wtArgs += @("--title", $tabs[$i].Title, $oneCmd)
}
Write-Host "[wt] 打开 $($tabs.Count) 个标签（开发模式：存档+实时）" -ForegroundColor Green
& wt @wtArgs
