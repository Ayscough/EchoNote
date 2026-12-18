"""Local model catalog and honest installation/validation state for Apple Silicon."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
import re
import uuid
from pathlib import Path
from typing import Any

from backend.platform_support import DATA_ROOT, PROJECT_ROOT

CATALOG = {
    'qwen3-asr-1.7b': {'name': 'Qwen3-ASR 1.7B', 'repo': 'mlx-community/Qwen3-ASR-1.7B-bf16', 'directory': 'Qwen3-ASR-1.7B-bf16', 'size': '约 4 GB'},
    'qwen3-asr-0.6b': {'name': 'Qwen3-ASR 0.6B', 'repo': 'mlx-community/Qwen3-ASR-0.6B-bf16', 'directory': 'Qwen3-ASR-0.6B-bf16', 'size': '约 1.5 GB'},
}
DEFAULT = 'qwen3-asr-1.7b'
FROZEN = bool(getattr(sys, 'frozen', False))
LEGACY_MODEL_ROOT = DATA_ROOT.parent / 'models'
MODEL_ROOT = PROJECT_ROOT / 'models'
if FROZEN:
    MODEL_ROOT = LEGACY_MODEL_ROOT
    if sys.platform == 'darwin' and not os.getenv('MEETING_WEB_DATA_DIR'):
        MODEL_ROOT = Path.home() / 'Library' / 'Application Support' / 'EchoNote' / 'models'
PYTHON = PROJECT_ROOT / '.venv-asr' / 'bin' / 'python'
HF = PROJECT_ROOT / '.venv-asr' / 'bin' / 'hf'
CONFIG = DATA_ROOT / 'model-settings.json'
CUSTOM_CONFIG = DATA_ROOT / 'custom-models.json'
_lock = threading.RLock()
_operations: dict[str, dict[str, Any]] = {}
_verified: dict[str, tuple[float, str]] = {}


def _load_custom() -> None:
    try:
        data = json.loads(CUSTOM_CONFIG.read_text(encoding='utf-8'))
        if isinstance(data, dict):
            for model_id, info in data.items():
                if re.fullmatch(r'custom-[0-9a-f]{32}', model_id) and isinstance(info, dict) and info.get('source') in ('local', 'huggingface') and isinstance(info.get('path'), str):
                    CATALOG[model_id] = info
    except (OSError, ValueError, TypeError):
        pass


_load_custom()


def add_model(name: str, source: str, location: str) -> str:
    name, location = name.strip(), location.strip()
    if not name or len(name) > 80 or any(ord(c) < 32 for c in name): raise ValueError('请输入有效的模型名称（最多 80 字）。')
    model_id = 'custom-' + uuid.uuid4().hex
    if source == 'huggingface':
        if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,95}/[A-Za-z0-9][A-Za-z0-9._-]{0,95}', location) or '..' in location:
            raise ValueError('请填写 Hugging Face 仓库 ID，例如 mlx-community/Qwen3-ASR-1.7B-bf16。')
        path = MODEL_ROOT / model_id
        info = {'name': name, 'repo': location, 'path': str(path), 'source': source, 'size': '下载后确定'}
    elif source == 'local':
        path = Path(location).expanduser().resolve()
        if not path.is_dir(): raise ValueError('请选择包含模型文件的文件夹。')
        info = {'name': name, 'repo': '', 'path': str(path), 'source': source, 'size': '本地文件夹'}
    else: raise ValueError('未知模型来源。')
    with _lock:
        CATALOG[model_id] = info
        try:
            if source == 'local':
                ok, message = check_files(model_id)
                if not ok: raise ValueError(message)
            CUSTOM_CONFIG.parent.mkdir(parents=True, exist_ok=True)
            temp = CUSTOM_CONFIG.with_suffix('.tmp')
            temp.write_text(json.dumps({key: value for key, value in CATALOG.items() if key.startswith('custom-')}, ensure_ascii=False, indent=2), encoding='utf-8')
            temp.replace(CUSTOM_CONFIG)
        except Exception:
            CATALOG.pop(model_id, None)
            raise
    return model_id


def selected() -> str:
    try:
        selected_id = json.loads(CONFIG.read_text(encoding='utf-8')).get('selected', DEFAULT)
        return selected_id if selected_id in CATALOG else DEFAULT
    except (OSError, ValueError, AttributeError):
        return DEFAULT


def model_path(model_id: str) -> Path:
    info = CATALOG[model_id]
    if info.get('path'):
        return Path(info['path'])
    target = MODEL_ROOT / info['directory']
    legacy = LEGACY_MODEL_ROOT / info['directory']
    if FROZEN and not target.exists() and (legacy / 'config.json').is_file():
        return legacy
    return target


def check_files(model_id: str) -> tuple[bool, str]:
    path = model_path(model_id)
    if not (path / 'config.json').is_file():
        if CATALOG[model_id].get('source') == 'local':
            return False, '本地模型路径已失效或缺少配置，请在模型管理中重新添加并选择权重文件夹。'
        return False, '缺少模型配置，请在模型管理中下载或添加本地权重。'
    if model_id.startswith('custom-'):
        try:
            config = json.loads((path / 'config.json').read_text(encoding='utf-8'))
            if config.get('model_type') != 'qwen3_asr': return False, '目前仅支持 Qwen3-ASR MLX 格式；请检查模型类型。'
        except (OSError, ValueError, AttributeError): return False, '模型配置文件无效。'
    indexes = list(path.glob('*.safetensors.index.json'))
    if indexes:
        try:
            weights = set(json.loads(indexes[0].read_text(encoding='utf-8'))['weight_map'].values())
            if not weights or any(Path(name).name != name or not (path / name).is_file() or (path / name).stat().st_size == 0 for name in weights):
                return False, '模型权重不完整'
        except (OSError, ValueError, KeyError, TypeError):
            return False, '模型索引无效'
    elif not any(f.stat().st_size > 0 for f in path.glob('*.safetensors')):
        return False, '模型权重不存在'
    return True, '文件完整，尚未验证加载'


def available_models() -> dict[str, Any]:
    with _lock:
        result = []
        for model_id, info in CATALOG.items():
            exists, message = check_files(model_id)
            operation = _operations.get(model_id, {})
            verified = _verified.get(model_id)
            status = operation.get('status') or ('verified' if exists and verified else 'installed' if exists else 'missing')
            result.append({'id': model_id, 'name': info['name'], 'repo': info.get('repo', ''), 'size': info.get('size', ''), 'source': info.get('source', 'builtin'), 'path': str(model_path(model_id)) if model_id.startswith('custom-') else '', 'selected': selected() == model_id, 'installed': exists, 'status': status, 'message': operation.get('message') or (verified[1] if verified and exists else message)})
        return {'models': result, 'selected': selected(), 'platform_supported': sys.platform == 'darwin' and os.uname().machine == 'arm64' if hasattr(os, 'uname') else False, 'environment_override': bool(os.getenv('MEETING_MLX_ASR_MODEL'))}


def select_model(model_id: str) -> None:
    if model_id not in CATALOG:
        raise ValueError('未知模型')
    if os.getenv('MEETING_MLX_ASR_MODEL'):
        raise ValueError('模型由环境变量 MEETING_MLX_ASR_MODEL 指定，请先移除该设置')
    ok, message = check_files(model_id)
    if not ok:
        raise ValueError(message)
    if model_id.startswith('custom-') and model_id not in _verified:
        raise ValueError('请先验证模型加载成功，再选择此模型。')
    if sys.platform != 'darwin':
        raise ValueError('MLX 模型仅支持 Apple Silicon Mac')
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    temp = CONFIG.with_suffix('.tmp')
    with _lock:
        temp.write_text(json.dumps({'selected': model_id}, ensure_ascii=False), encoding='utf-8')
        temp.replace(CONFIG)


def start_operation(model_id: str, action: str) -> None:
    if model_id not in CATALOG:
        raise ValueError('未知模型')
    if sys.platform != 'darwin' or not hasattr(os, 'uname') or os.uname().machine != 'arm64':
        raise ValueError('MLX 模型仅支持 Apple Silicon Mac')
    if action not in ('download', 'verify'):
        raise ValueError('未知操作')
    if action == 'download' and CATALOG[model_id].get('source') == 'local':
        raise ValueError('本地文件夹无需下载。')
    if action == 'verify':
        ok, message = check_files(model_id)
        if not ok:
            raise ValueError(message)
    if not FROZEN and (not PYTHON.is_file() or (action == 'download' and not HF.is_file())):
        raise ValueError('MLX 模型环境未安装')
    with _lock:
        if any(v.get('status') in ('downloading', 'verifying') for v in _operations.values()):
            raise ValueError('已有模型操作正在进行')
        _verified.pop(model_id, None)
        _operations[model_id] = {'status': 'downloading' if action == 'download' else 'verifying', 'message': '正在下载模型，文件较大，请稍候' if action == 'download' else '正在加载模型以验证运行环境'}
    threading.Thread(target=_run, args=(model_id, action), daemon=True).start()


def _run(model_id: str, action: str) -> None:
    env = {**os.environ, 'HF_HOME': str(MODEL_ROOT / '.cache' / 'huggingface'), 'HF_HUB_DISABLE_TELEMETRY': '1'}
    try:
        if action == 'download':
            MODEL_ROOT.mkdir(parents=True, exist_ok=True)
            subprocess.run(([sys.executable, 'model-download', CATALOG[model_id]['repo'], str(model_path(model_id))] if FROZEN else [str(HF), 'download', CATALOG[model_id]['repo'], '--local-dir', str(model_path(model_id))]), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=7200, check=True)
            ok, message = check_files(model_id)
            if not ok:
                raise RuntimeError(message)
            with _lock:
                _operations[model_id] = {'status': 'verifying', 'message': '下载完成，正在验证模型加载'}
        code = 'import sys; import mlx.core as mx; from mlx_audio.stt import load; m=load(sys.argv[1]); m.set_dtype(mx.float16); mx.eval(m.parameters()); print("ok")'
        subprocess.run(([sys.executable, 'model-verify', str(model_path(model_id))] if FROZEN else [str(PYTHON), '-c', code, str(model_path(model_id))]), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=180, check=True)
        with _lock:
            _verified[model_id] = (time.time(), '模型已成功加载；尚未运行音频识别测试')
            _operations.pop(model_id, None)
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        with _lock:
            _operations[model_id] = {'status': 'error', 'message': f'{"下载" if action == "download" else "验证"}失败：{type(exc).__name__}；请检查网络、模型文件和 MLX 环境后重试'}
