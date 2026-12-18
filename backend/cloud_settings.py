"""Cloud provider preferences and individually named macOS Keychain credentials."""
import json
import re
import subprocess
import sys
import threading
import uuid
from backend.platform_support import DATA_ROOT

CONFIG = DATA_ROOT / "cloud-asr-settings.json"
PROVIDERS = {"deepgram", "openai", "groq", "qwen"}
ACCOUNT = "api-key"  # Original single-key account, retained for compatibility.
_LOCK = threading.RLock()


def settings():
    try:
        value = json.loads(CONFIG.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError, AttributeError):
        return {}


def _write(value):
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    temp = CONFIG.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    temp.replace(CONFIG)


def selection():
    value = settings().get("provider")
    return value if value in PROVIDERS else "local"


def select(provider):
    if provider not in PROVIDERS | {"local"}: raise ValueError("未知服务商")
    with _LOCK:
        value = settings(); value["provider"] = provider; _write(value)


def set_qwen_workspace(workspace):
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,61}[a-z0-9]", workspace):
        raise ValueError("工作空间 ID 格式无效，请填写小写字母、数字和连字符。")
    with _LOCK:
        value = settings(); value["qwen_workspace"] = workspace; _write(value)


def require_mac():
    if sys.platform != "darwin": raise ValueError("当前云端密钥存储仅支持 macOS 钥匙串")


def service(provider):
    if provider not in PROVIDERS: raise ValueError("未知服务商")
    return f"com.meetingasr.{provider}"


def _account(key_id):
    if key_id == "legacy": return ACCOUNT
    if not re.fullmatch(r"[0-9a-f]{32}", key_id): raise ValueError("无效的密钥 ID")
    return "key-" + key_id


def _read_key(provider, key_id):
    require_mac()
    result = subprocess.run(["/usr/bin/security", "find-generic-password", "-s", service(provider), "-a", _account(key_id), "-w"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, timeout=15)
    return result.stdout.rstrip("\n") if result.returncode == 0 else ""


def _items(provider, value):
    service(provider)
    entries = value.get("keys", {}).get(provider, [])
    entries = [dict(x) for x in entries if isinstance(x, dict) and re.fullmatch(r"[0-9a-f]{32}", str(x.get("id", ""))) and isinstance(x.get("name"), str)] if isinstance(entries, list) else []
    if sys.platform == "darwin" and _read_key(provider, "legacy"):
        entries.insert(0, {"id": "legacy", "name": value.get("legacy_names", {}).get(provider, "原有密钥")})
    return entries


def list_keys(provider):
    with _LOCK:
        value = settings(); entries = _items(provider, value)
        active = value.get("active_keys", {}).get(provider)
        if active not in [entry["id"] for entry in entries]: active = entries[0]["id"] if entries else None
        return [{**entry, "active": entry["id"] == active} for entry in entries]


def active_key_id(provider):
    return next((entry["id"] for entry in list_keys(provider) if entry["active"]), None)


def get_key(provider="deepgram", key_id=None):
    key_id = key_id or active_key_id(provider)
    return _read_key(provider, key_id) if key_id else ""


def _validate_name(name):
    name = name.strip()
    if not name or len(name) > 60 or any(ord(c) < 32 for c in name): raise ValueError("请输入 1 到 60 个字符的密钥名称。")
    return name


def _store_key(provider, key_id, key):
    require_mac()
    if not key or len(key) > 512 or any(c not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for c in key): raise ValueError("API Key 格式无效")
    command = f'add-generic-password -U -s {service(provider)} -a {_account(key_id)} -w {key}\n'
    result = subprocess.run(["/usr/bin/security", "-i"], input=command, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=15)
    if result.returncode != 0 or _read_key(provider, key_id) != key: raise ValueError("无法写入 macOS 钥匙串，请检查系统权限")


def save_key(key, provider="deepgram"):
    """Original API compatibility; writes the original account only."""
    _store_key(provider, "legacy", key)


def add_key(provider, name, key):
    name = _validate_name(name)
    with _LOCK:
        value = settings()
        existing = _items(provider, value)
        if any(entry["name"].casefold() == name.casefold() for entry in existing): raise ValueError("该服务商已有同名密钥。")
        key_id = uuid.uuid4().hex
        _store_key(provider, key_id, key)
        try:
            value.setdefault("keys", {}).setdefault(provider, []).append({"id": key_id, "name": name})
            if not value.setdefault("active_keys", {}).get(provider): value["active_keys"][provider] = existing[0]["id"] if existing else key_id
            _write(value)
        except Exception:
            _delete_keychain(provider, key_id)
            raise
        return key_id


def select_key(provider, key_id):
    with _LOCK:
        value = settings()
        if key_id not in [entry["id"] for entry in _items(provider, value)]: raise ValueError("密钥不存在。")
        if not _read_key(provider, key_id): raise ValueError("钥匙串中找不到该密钥。")
        value.setdefault("active_keys", {})[provider] = key_id; _write(value)


def rename_key(provider, key_id, name):
    name = _validate_name(name)
    with _LOCK:
        value = settings(); entries = _items(provider, value)
        if not any(entry["id"] == key_id for entry in entries): raise ValueError("密钥不存在。")
        if any(entry["id"] != key_id and entry["name"].casefold() == name.casefold() for entry in entries): raise ValueError("该服务商已有同名密钥。")
        if key_id == "legacy": value.setdefault("legacy_names", {})[provider] = name
        else:
            for entry in value["keys"][provider]:
                if entry.get("id") == key_id: entry["name"] = name
        _write(value)


def _delete_keychain(provider, key_id):
    require_mac()
    result = subprocess.run(["/usr/bin/security", "delete-generic-password", "-s", service(provider), "-a", _account(key_id)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15)
    if result.returncode and _read_key(provider, key_id): raise ValueError("无法从钥匙串删除密钥")


def delete_named_key(provider, key_id):
    with _LOCK:
        value = settings(); entries = _items(provider, value)
        if not any(entry["id"] == key_id for entry in entries): raise ValueError("密钥不存在。")
        _delete_keychain(provider, key_id)
        if key_id == "legacy": value.setdefault("legacy_names", {}).pop(provider, None)
        else: value.setdefault("keys", {})[provider] = [entry for entry in value.get("keys", {}).get(provider, []) if entry.get("id") != key_id]
        remaining = [entry for entry in entries if entry["id"] != key_id]
        if value.setdefault("active_keys", {}).get(provider) == key_id:
            if remaining: value["active_keys"][provider] = remaining[0]["id"]
            else: value["active_keys"].pop(provider, None)
        if not remaining and value.get("provider") == provider: value["provider"] = "local"
        _write(value)


def delete_key(provider="deepgram"):
    key_id = active_key_id(provider)
    if key_id: delete_named_key(provider, key_id)
