#!/usr/bin/env python3
"""Read-only release audit. Prints paths and dependency metadata, never secret values."""
import json
import subprocess
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
def listed(*args):
    paths = subprocess.check_output(["git", "ls-files", "-z", *args], cwd=ROOT)
    return set(paths.decode().split("\0")) - {""}


def sensitive(name):
    path = Path(name.lower())
    if path.as_posix() == "backend/data/.gitkeep":
        return False
    return (
        path.as_posix().startswith(("storage/", "backend/data/", ".toolchain/", ".agents/skills/"))
        or any(part.startswith(".venv") or part.endswith(".app")
               or part in {"models", ".echonote-codex", ".codex"} for part in path.parts)
        or path.name in {"auth.json", ".env"}
        or (path.name.startswith(".env.") and path.name != ".env.example")
        or path.suffix in {".pem", ".p12", ".key", ".pfx", ".p8", ".mobileprovision",
                           ".dmg", ".safetensors", ".gguf", ".pt", ".onnx", ".bin",
                           ".wav", ".mp3", ".mp4", ".m4a", ".webm"}
        or ".sqlite" in path.name
    )


candidates = listed("--cached") | listed("--others", "--exclude-standard")
blocked = sorted(name for name in candidates if sensitive(name))
lock = json.loads((ROOT / 'frontend/package-lock.json').read_text())
packages = [{'name': name.removeprefix('node_modules/'), 'version': meta.get('version'), 'license': meta.get('license', 'REVIEW REQUIRED')} for name, meta in lock.get('packages', {}).items() if name]
report = {'candidate_sensitive_or_generated_paths': blocked, 'root_license_present': (ROOT / 'LICENSE').exists(), 'frontend_dependencies': packages, 'notice': 'Metadata inventory only; does not establish code ownership or license compliance. Git history requires separate secret scanning.'}
print(json.dumps(report, ensure_ascii=False, indent=2))
raise SystemExit(1 if blocked else 0)
