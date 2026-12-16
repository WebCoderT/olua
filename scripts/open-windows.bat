@echo off
REM Open one window per process (most reliable on Windows; no Windows Terminal syntax).
REM Each window title carries zone/channel; logs stream live in that window.
REM Windows Terminal still opens these tabs if it is the default terminal.
SETLOCAL
SET "ROOT=%~dp0.."
SET "SCR=%~dp0"

echo [build] Compiling server ...
PUSHD "%ROOT%\server"
call npm.cmd run build
IF %ERRORLEVEL% NEQ 0 ( echo [ERROR] build failed & POPD & exit /b 1 )
POPD

echo Opening 7 windows (Redis / Proxy / API / Core / push-self / push-map / push-combat) ...
START "OLUA Redis5 :6380"    cmd /k ""%SCR%run-redis.cmd""
START "OLUA Proxy :3100"     cmd /k ""%SCR%run-proxy.cmd""
START "OLUA API :3200"       cmd /k ""%SCR%run-server.cmd""
START "OLUA Core :3101"      cmd /k ""%SCR%run-core.cmd""
START "OLUA Push z1/self"    cmd /k ""%SCR%run-push-self.cmd""
START "OLUA Push z1/map"     cmd /k ""%SCR%run-push-map.cmd""
START "OLUA Push z1/combat"  cmd /k ""%SCR%run-push-combat.cmd""

echo Done. 7 windows opened.
ENDLOCAL
