@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Meeting ASR 启动.ps1"
exit /b %errorlevel%
