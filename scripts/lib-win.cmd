@echo off
REM 从 Windows 终端/Cmd 调用 Git Bash 跑单进程前台启动器；日志实时显示在窗口
SETLOCAL
SET ROLE=%~1
WHERE bash >nul 2>&1
IF %ERRORLEVEL% NEQ 0 (
  SET "BASH_EXE=%LOCALAPPDATA%\Microsoft\WindowsApps\bash.exe"
) ELSE (
  FOR /F "delims=" %%b IN ('WHERE bash') DO SET "BASH_EXE=%%b"
)
"%BASH_EXE%" scripts/run-one.sh %ROLE%
ENDLOCAL
