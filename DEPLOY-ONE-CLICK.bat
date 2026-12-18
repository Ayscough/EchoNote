@echo off
setlocal EnableExtensions

set "DISTRO=Ubuntu-24.04"

for /f "delims=" %%I in ('wsl.exe -d %DISTRO% -- wslpath -a "%~dp0"') do set "PACKAGE_WSL=%%I"
if not defined PACKAGE_WSL (
  echo 无法读取当前部署包路径。
  pause
  exit /b 1
)

echo 正在部署 Meeting ASR 到 WSL...
wsl.exe -d %DISTRO% -- bash -lc "set -e; src='%PACKAGE_WSL%'; target=$HOME/projects/qwen3-asr-hf-test; mkdir -p \"$target\"; cp -a \"$src\"/. \"$target\"/; test -x \"$target/.venv/bin/python\"; uv pip install --python \"$target/.venv/bin/python\" -r \"$target/backend/requirements-web.txt\"; cd \"$target/frontend\"; npm install; npm run build; if ! ss -ltn 2>/dev/null | grep -q '127.0.0.1:8000'; then cd \"$target\"; nohup env HOST=127.0.0.1 uv run python app.py > /tmp/meeting-asr-server.log 2>&1 & fi"
if errorlevel 1 (
  echo 部署失败。请确认 WSL、uv、npm 和现有模型环境可用。
  pause
  exit /b 1
)

echo 正在等待本地服务...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ready = $false; 1..30 | ForEach-Object { try { Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8000/api/health -TimeoutSec 1 | Out-Null; $ready = $true; break } catch { Start-Sleep -Milliseconds 500 } }; if (-not $ready) { exit 1 }"
if errorlevel 1 (
  echo 服务未能在 30 秒内就绪。请查看 WSL 中的 /tmp/meeting-asr-server.log。
  pause
  exit /b 1
)

start "" "http://localhost:8000"
echo 部署完成，浏览器已打开。
endlocal
