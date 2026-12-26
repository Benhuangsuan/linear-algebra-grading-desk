@echo off
setlocal
chcp 65001 >nul
set "PSModulePath="
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\upgrade-v2.17.ps1" -Source Folder -SourceDirectory "%~dp0."
set "UPDATE_EXIT=%errorlevel%"
echo.
pause
exit /b %UPDATE_EXIT%
