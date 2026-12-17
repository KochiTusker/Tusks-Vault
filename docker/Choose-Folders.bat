@echo off
REM Chooses your lore folder and Obsidian vault for Tusk's Vault (Docker).
REM This file only runs vault.ps1 beside it; every command lives there. The
REM PowerShell it starts is for this one window and changes no setting on
REM your PC.
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0vault.ps1" choose-folders
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
