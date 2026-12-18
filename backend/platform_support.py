"""Platform-specific storage defaults and local file opening."""
from __future__ import annotations

import os
import platform
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
IS_WSL = sys.platform == "linux" and "microsoft" in platform.release().lower()
LEGACY_ROOT = Path("/mnt/e/meeting-asr")


def default_user_data_root() -> Path:
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
        return base / "Meeting ASR"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Meeting ASR"
    base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    return base / "meeting-asr"


DEFAULT_USER_DATA_ROOT = default_user_data_root()
DEFAULT_STORAGE_ROOT = LEGACY_ROOT if IS_WSL and LEGACY_ROOT.is_dir() else DEFAULT_USER_DATA_ROOT
DEFAULT_DATA_ROOT = PROJECT_ROOT / "backend" / "data" if IS_WSL else DEFAULT_USER_DATA_ROOT / "data"


def env_path(name: str, fallback: Path) -> Path:
    return Path(os.environ.get(name) or str(fallback)).expanduser().resolve()


STORAGE_ROOT = env_path("MEETING_STORAGE_ROOT", DEFAULT_STORAGE_ROOT)
DATA_ROOT = env_path("MEETING_WEB_DATA_DIR", DEFAULT_DATA_ROOT)
OUTPUT_ROOT = env_path("MEETING_OUTPUT_ROOT", STORAGE_ROOT / "output")
INPUT_ROOT = env_path("MEETING_INPUT_ROOT", STORAGE_ROOT / "input")


def native_path(path: Path) -> str:
    if IS_WSL:
        try:
            return subprocess.check_output(["wslpath", "-w", str(path)], text=True).strip()
        except (OSError, subprocess.CalledProcessError):
            return str(path)
    return str(path.resolve())


def open_path(path: Path) -> str:
    resolved = path.resolve()
    if IS_WSL:
        subprocess.Popen(["explorer.exe", native_path(resolved)], close_fds=True)
    elif sys.platform == "win32":
        os.startfile(str(resolved))  # type: ignore[attr-defined]
    else:
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(resolved)], close_fds=True)
    return native_path(resolved)
