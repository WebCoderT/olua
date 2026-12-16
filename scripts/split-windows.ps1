# 拆分模式 · Windows Terminal 多标签启动器（每个标签一个进程，日志实时可见）
# 用法：PowerShell 里 `.\scripts\split-windows.ps1`，或 `make split-windows`
#
# 打开 7 个标签：Redis / 代理 / 存档 / 计算核心 / push-self / push-map / push-combat
# 每个标签标题带区/频道，日志直接打在自己窗口里，互不干扰。

# 注意：不要用 ErrorActionPreference=Stop —— npm/node 会往 stderr 写正常进度，
# 在 Stop 模式下会被当成终止错误（症状：编译明明成功却报「编译失败」）。
$ErrorActionPreference = "Continue"
# 清掉受限终端注入的 NODE_OPTIONS shim（会让 node 子进程静默起不来，见 Makefile 顶部注释）
$env:NODE_OPTIONS = ""
$root = Split-Path -Parent $PSScriptRoot

# 先编译（拆分入口走 dist）；不用管道，直接输出，靠 $LASTEXITCODE 判断
Write-Host "[build] 编译服务端 ..." -ForegroundColor Cyan
Push-Location "$root\server"
# 必须显式 npm.cmd：PATH 里的 npm.ps1 包装在脚本内 `& npm` 时会把参数吃错
# （"Unknown command: pm"），npm.cmd 直接转发参数，无此问题。
& npm.cmd run build
$buildCode = $LASTEXITCODE
Pop-Location
if ($buildCode -ne 0) {
  Write-Host "[错误] 编译失败（code=$buildCode），已中止开窗" -ForegroundColor Red
  exit 1
}

$tabs = @(
  @{ Title = "REDIS5 :6380";   Cmd = "run-redis.cmd" },
  @{ Title = "PROXY :3100";    Cmd = "run-proxy.cmd" },
  @{ Title = "SERVER :3200";   Cmd = "run-server.cmd" },
  @{ Title = "CORE :3101";     Cmd = "run-core.cmd" },
  @{ Title = "PUSH z1/self";   Cmd = "run-push-self.cmd" },
  @{ Title = "PUSH z1/map";    Cmd = "run-push-map.cmd" },
  @{ Title = "PUSH z1/combat"; Cmd = "run-push-combat.cmd" }
)

# Windows Terminal 多标签语法：标签之间用 `;` 分隔，后续标签以 `new-tab` 开头。
# 关键：整条命令 `"cmd /c <path>"` 必须作为**一个**参数传给 wt，否则 wt 会把 cmd 后面的
# token 拆开、连同 --title 一起丢给 cmd.exe（症状：0x80070002 / 'xxx' 不是内部命令）。
$q = [char]34
$wtArgs = @("--window")
for ($i = 0; $i -lt $tabs.Count; $i++) {
  $cmdPath = Join-Path $PSScriptRoot $tabs[$i].Cmd
  $oneCmd = "cmd /c " + $q + $cmdPath + $q   # 整条命令单参数
  if ($i -gt 0) { $wtArgs += @(";", "new-tab") }
  $wtArgs += @("--title", $tabs[$i].Title, $oneCmd)
}
Write-Host "[wt] 打开 $($tabs.Count) 个标签（Redis/代理/存档/核心/三推送）" -ForegroundColor Green
& wt @wtArgs
