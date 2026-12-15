@echo off
REM 从 Windows 终端/Cmd 调用 Git Bash 跑单进程前台启动器；日志实时显示在窗口
REM 关键：不能用 `WHERE bash` —— Windows 自带 C:\Windows\System32\bash.exe 是个占位
REM stub（未装 WSL 时起不来），会盖过真正的 Git Bash。按优先级显式探测 Git Bash。
SETLOCAL
SET "ROLE=%~1"
SET "BASH_EXE="

IF EXIST "%ProgramFiles%\Git\bin\bash.exe" SET "BASH_EXE=%ProgramFiles%\Git\bin\bash.exe"
IF EXIST "%ProgramFiles(x86)%\Git\bin\bash.exe" SET "BASH_EXE=%ProgramFiles(x86)%\Git\bin\bash.exe"
IF EXIST "%LOCALAPPDATA%\Programs\Git\bin\bash.exe" SET "BASH_EXE=%LOCALAPPDATA%\Programs\Git\bin\bash.exe"
IF NOT "%GIT_BASH%"=="" IF EXIST "%GIT_BASH%" SET "BASH_EXE=%GIT_BASH%"

IF "%BASH_EXE%"=="" (
  echo [错误] 找不到 Git Bash。请安装 Git for Windows，或设置环境变量 GIT_BASH 指向 bash.exe。
  echo.
  pause
  exit /b 1
)

"%BASH_EXE%" scripts/run-one.sh %ROLE%
ENDLOCAL
