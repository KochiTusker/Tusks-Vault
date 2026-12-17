@echo off
REM Updates Tusk's Vault (Docker) to the newest version and starts it.
REM This file only runs vault.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
REM The update can rewrite this file while it runs, and cmd reads a batch file
REM line by line, so everything from here is one block, read before it runs.
(
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0vault.ps1" update
  if errorlevel 1 (
    echo.
    pause
    exit /b 1
  )
  echo.
  pause
  exit /b 0
)
