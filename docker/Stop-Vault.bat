@echo off
REM Stops Tusk's Vault (Docker). Everything you made is kept.
REM This file only runs vault.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0vault.ps1" stop
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
