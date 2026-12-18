#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
cd "$root"
out=${ECHONOTE_BUILD_DIR:-"$root/.release"}
export PYINSTALLER_CONFIG_DIR="$out/pyinstaller-cache"
if [ -e "$out/dist/echonote-backend" ]; then
  echo 'Use a fresh ECHONOTE_BUILD_DIR to preserve the previous backend.' >&2
  exit 1
fi
.venv-asr/bin/python -m PyInstaller --onedir --name echonote-backend \
  --distpath "$out/dist" --workpath "$out/build" --specpath "$out" --paths "$root" \
  --collect-all sherpa_onnx --collect-submodules mlx_audio.stt.models.qwen3_forced_aligner \
  --collect-data mlx --collect-binaries mlx --collect-data mlx_audio \
  --collect-submodules mlx_audio.stt.models.qwen3_asr --collect-all tiktoken --collect-all soundfile \
  --hidden-import mlx._reprlib_fix --hidden-import mlx.__array_api_info \
  --hidden-import mlx_audio.stt.models.qwen3_asr --hidden-import backend.macos_asr \
  --hidden-import backend.ai_summary --hidden-import jwt --hidden-import jwt.algorithms \
  --hidden-import uvicorn.logging --hidden-import uvicorn.loops.auto \
  --hidden-import uvicorn.protocols.http.auto --hidden-import uvicorn.protocols.websockets.auto \
  --hidden-import uvicorn.lifespan.on --add-data "${ECHONOTE_FRONTEND_DIST:-$root/frontend/dist}:frontend/dist" backend/release_sidecar.py

# Tauri may flatten PyInstaller's libmlx symlink. Load next to mlx.metallib
# regardless of the outer app path, for both verification and transcription.
mlx="$out/dist/echonote-backend/_internal/mlx"
test -s "$mlx/lib/mlx.metallib"
test -s "$mlx/lib/libmlx.dylib"
for core in "$mlx"/core*.so; do
  install_name_tool -change @rpath/libmlx.dylib @loader_path/lib/libmlx.dylib "$core"
  otool -L "$core" | grep -F '@loader_path/lib/libmlx.dylib'
  codesign --force --sign - "$core"
  codesign --verify "$core"
done

# Optional macOS Codex app-server for an app-owned, isolated usage login.
if [ -n "${ECHONOTE_CODEX_BIN:-}" ]; then
  dest="$out/dist/echonote-backend/codex"
  mkdir "$dest"
  cp "$ECHONOTE_CODEX_BIN" "$dest/codex"
  cp "${ECHONOTE_CODEX_LICENSE:?Set the Codex license path}" "$dest/LICENSE"
  "$dest/codex" --version
fi
