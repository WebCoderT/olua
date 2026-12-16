@echo off
REM Launch a single-process runner via Git Bash; logs stream in this window.
REM Do NOT use `WHERE bash`: Windows ships a stub at System32\bash.exe (no WSL)
REM that shadows the real Git Bash. Probe known Git install paths explicitly.
SETLOCAL
SET "ROLE=%~1"
SET "BASH_EXE="

IF EXIST "%ProgramFiles%\Git\bin\bash.exe" SET "BASH_EXE=%ProgramFiles%\Git\bin\bash.exe"
IF EXIST "%ProgramFiles(x86)%\Git\bin\bash.exe" SET "BASH_EXE=%ProgramFiles(x86)%\Git\bin\bash.exe"
IF EXIST "%LOCALAPPDATA%\Programs\Git\bin\bash.exe" SET "BASH_EXE=%LOCALAPPDATA%\Programs\Git\bin\bash.exe"
IF NOT "%GIT_BASH%"=="" IF EXIST "%GIT_BASH%" SET "BASH_EXE=%GIT_BASH%"

IF "%BASH_EXE%"=="" (
  echo [ERROR] Git Bash not found. Install Git for Windows or set GIT_BASH to bash.exe.
  echo.
  pause
  exit /b 1
)

"%BASH_EXE%" scripts/run-one.sh %ROLE%
ENDLOCAL
