@echo off
cd /d "%~dp0"
where uv >nul 2>nul
if errorlevel 1 (
  echo Please install uv first: https://docs.astral.sh/uv/getting-started/installation/
  pause
  exit /b 1
)
uv run --project . python app.py
if errorlevel 1 pause
