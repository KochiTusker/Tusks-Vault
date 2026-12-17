@echo off
REM Signs in to Claude Code inside Tusk's Vault (Docker).
REM This file only runs vault.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0vault.ps1" login-claude
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
