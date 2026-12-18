"""Discover only local Ollama listeners. Never forward credentials or follow redirects."""
import json
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, build_opener

from backend.chatgpt_login import NoRedirect


def _output(*args):
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=2).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return ""


def local_url(value):
    if not value:
        return ""
    try:
        parsed = urlsplit(value if "://" in value else "http://" + value)
        if (parsed.scheme != "http" or parsed.hostname not in {"localhost","127.0.0.1","0.0.0.0","::","::1"}
                or parsed.username is not None or parsed.path.rstrip("/") not in ("", "/v1")
                or parsed.query or parsed.fragment or not parsed.port):
            return ""
        host = "[::1]" if parsed.hostname == "::1" else "127.0.0.1"
        return f"http://{host}:{parsed.port}"
    except ValueError:
        return ""


def discover(address="", start=False):
    app = Path("/Applications/Ollama.app")
    if start:
        if not app.is_dir():
            raise ValueError("未找到 Ollama.app，请安装后重试。")
        _output("/usr/bin/open", "-g", str(app))
    if address:
        candidates = [local_url(address.strip())]
        if not candidates[0]:
            raise ValueError("仅检测本机 HTTP 端口，例如 http://127.0.0.1:11434/v1。")
    else:
        candidates = [local_url(os.getenv("OLLAMA_HOST")), local_url(_output("/bin/launchctl", "getenv", "OLLAMA_HOST"))]
        listeners = _output("/usr/sbin/lsof", "-nP", "-a", "-c", "ollama", "-iTCP", "-sTCP:LISTEN", "-Fn")
        for host, port in re.findall(r"^n(127\.0\.0\.1|\*|\[::1\]):(\d+)$", listeners, re.M):
            candidates.append(local_url(("127.0.0.1" if host == "*" else host) + ":" + port))
        candidates.append("http://127.0.0.1:11434")
    opener = build_opener(ProxyHandler({}), NoRedirect)
    servers = []
    for base in list(dict.fromkeys(filter(None, candidates)))[:8]:
        try:
            with opener.open(base + "/api/version", timeout=1) as response:
                version = json.loads(response.read(4096))["version"]
            if not isinstance(version, str) or not version:
                continue
            with opener.open(base + "/api/tags", timeout=3) as response:
                items = json.loads(response.read(4_000_000))["models"]
            if not isinstance(items, list):
                continue
            models = [{"id": m["name"], "size": m.get("size", 0), "cloud": bool(m.get("remote_host") or ":cloud" in m["name"])}
                      for m in items if isinstance(m, dict) and isinstance(m.get("name"), str)]
            servers.append({"url": base + "/v1", "version": version, "models": models})
        except (OSError, ValueError, TypeError, KeyError):
            continue
    return {"installed": app.is_dir(), "servers": servers}

