@echo off
REM Starts Tusk's Vault (Docker) and opens it in your browser.
REM This file only runs vault.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0vault.ps1" start
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
