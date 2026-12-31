; 允许局域网访问游戏与管理端（默认仅放行本机网关端口，内部服务端端口不对外）
!macro customInstall
  ExecWait 'netsh advfirewall firewall delete rule name="molongjue"'
  ExecWait 'netsh advfirewall firewall add rule name="molongjue" dir=in action=allow protocol=TCP localport=3100,18081'
!macroend

!macro customUnInstall
  ExecWait 'netsh advfirewall firewall delete rule name="molongjue"'
!macroend
