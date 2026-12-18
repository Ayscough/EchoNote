"""Last successful display data, never a source of authentication."""
from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path

from backend.platform_support import DATA_ROOT


class DisplayCache:
    def __init__(self, root: Path):
        self.path = root / "chatgpt-display.json"
        self.auth = root.parent / ".echonote-codex" / "auth.json"
        self._lock = threading.Lock()
        self._generation = 0

    def _revision(self):
        # Only use file metadata. A different local login must not inherit a preview.
        try:
            info = self.auth.stat()
            return [info.st_ino, info.st_mtime_ns, info.st_size]
        except OSError:
            return None

    def _load(self):
        try:
            if self.path.stat().st_size > 512_000:
                return {}
            data = json.loads(self.path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("version") == 1:
                return data
        except (OSError, ValueError, RecursionError):
            pass
        return {}

    @staticmethod
    def _display(data):
        # Whitelist both on write and read. No labels, credentials or transcript data.
        result = {}
        if isinstance(data.get("models"), list):
            result["models"] = [
                {"id": m["id"], "name": m.get("name") or m["id"],
                 "efforts": [e for e in m.get("efforts", []) if isinstance(e, str)]}
                for m in data["models"] if isinstance(m, dict) and isinstance(m.get("id"), str)
                and isinstance(m.get("name"), (str, type(None))) and isinstance(m.get("efforts", []), list)
            ]
        quota = data.get("quota")
        if isinstance(quota, dict) and type(quota.get("observed")) is int and isinstance(quota.get("windows"), list):
            windows = [
                {"minutes": w.get("minutes"), "remaining": w["remaining"], "reset": w.get("reset")}
                for w in quota["windows"] if isinstance(w, dict)
                and type(w.get("remaining")) in (int, float) and 0 <= w["remaining"] <= 100
                and all(w.get(k) is None or type(w[k]) is int for k in ("minutes", "reset"))
            ]
            if windows:
                result["quota"] = {"observed": quota["observed"], "windows": windows}
        return result

    def preview(self):
        with self._lock:
            data = self._load()
            revision = self._revision()
            client = data.get("client")
            if (not revision or revision != data.get("revision") or not isinstance(client, str)
                    or not re.fullmatch(r"codex:[0-9a-f]{64}", client)):
                return None
            return {"client": client, **self._display(data)}

    def begin(self):
        with self._lock:
            return self._generation

    def record(self, generation, action, client, reply):
        if action not in {"status", "login", "logout", "models", "read"}:
            return
        with self._lock:
            auth = action in {"login", "logout"}
            if not auth and generation != self._generation:
                return
            if action in {"status", "login", "logout"}:
                client = reply["active"]
            previous = self._load()
            old = previous.copy()
            if auth or old.get("client", "") != client:
                self._generation += 1
                old = {}
            revision = self._revision()
            data = {"version": 1}
            if client and revision:
                if action == "read":
                    old["quota"] = reply
                if action == "models":
                    old["models"] = reply
                data.update(client=client, revision=revision, **self._display(old))
            if data == previous or (not self.path.exists() and len(data) == 1):
                return
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                temp = self.path.with_suffix(f".{os.getpid()}.tmp")
                with open(temp, "w", encoding="utf-8",
                          opener=lambda path, flags: os.open(path, flags, 0o600)) as out:
                    json.dump(data, out, allow_nan=False)
                os.replace(temp, self.path)
            except (OSError, ValueError):
                # Losing a display cache must not break a successful login or request.
                pass


display_cache = DisplayCache(DATA_ROOT)

