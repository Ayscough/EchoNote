"""AI meeting summary, action-item extraction, and OpenAI-compatible LLM configuration.

Zero external Python dependencies (uses stdlib urllib) so it runs cleanly in both
development environments and the frozen PyInstaller desktop sidecar.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

from backend import cloud_settings, chatgpt_login, ollama_local
from functools import partial
from backend.platform_support import DATA_ROOT

CONFIG_PATH = DATA_ROOT / "ai-summary-settings.json"
KEYCHAIN_SERVICE = "com.meetingasr.ai-summary"
_LOCK = threading.RLock()

PROVIDER_PRESETS: dict[str, dict[str, Any]] = {
    "chatgpt": {
        "id": "chatgpt", "label": "ChatGPT", "base_url": chatgpt_login.RESOURCE,
        "default_model": "", "requires_key": False, "local": False,
        "hint": "登录一次即可选择模型、生成纪要和查看额度。生成时将会议标题、文稿和笔记发送至 OpenAI，不发送录音。",
    },
    "openai": {
        "id": "openai",
        "label": "OpenAI",
        "base_url": "https://api.openai.com/v1",
        "default_model": "gpt-4o-mini",
        "requires_key": True,
        "local": False,
        "hint": "可复用已保存的 OpenAI 语音识别密钥，或单独配置",
    },
    "deepseek": {
        "id": "deepseek",
        "label": "DeepSeek",
        "base_url": "https://api.deepseek.com/v1",
        "default_model": "deepseek-chat",
        "requires_key": True,
        "local": False,
        "hint": "中文会议纪要性价比极高，支持 deepseek-chat / deepseek-reasoner",
    },
    "qwen": {
        "id": "qwen",
        "label": "通义千问",
        "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "default_model": "qwen-plus",
        "requires_key": True,
        "local": False,
        "hint": "阿里云百炼 DashScope 兼容接口，可复用已保存的千问密钥",
    },
    "ollama": {
        "id": "ollama",
        "label": "Ollama 本地",
        "base_url": "http://127.0.0.1:11434/v1",
        "default_model": "qwen2.5:7b",
        "requires_key": False,
        "local": True,
        "hint": "自动读取本机 Ollama 的监听端口和可用模型。云端模型会通过 Ollama 将文本发往云端。",
    },
    "custom": {
        "id": "custom",
        "label": "自定义接口",
        "base_url": "",
        "default_model": "",
        "requires_key": False,
        "local": False,
        "hint": "支持任何 OpenAI 兼容接口（LM Studio、MLX-LM、OpenRouter、中转站等）",
    },
}

TEMPLATES: list[dict[str, str]] = [
    {
        "id": "meeting",
        "label": "标准会议纪要",
        "description": "会议概览、核心要点、关键决策、行动待办与议题脉络",
    },
    {
        "id": "interview",
        "label": "访谈与交流总结",
        "description": "交流背景、受访核心观点、问答精华与后续跟进",
    },
    {
        "id": "lecture",
        "label": "课程与播客笔记",
        "description": "核心主题、知识点拆解、案例金句与复习清单",
    },
    {
        "id": "brief",
        "label": "精简要点速览",
        "description": "三句话核心结论 + 最重要的要点与待办",
    },
]

TEMPLATE_IDS = {t["id"] for t in TEMPLATES}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _read_config() -> dict[str, Any]:
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _write_config(value: dict[str, Any]) -> None:
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = CONFIG_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(CONFIG_PATH)


def _keychain_account(provider: str) -> str:
    if provider not in PROVIDER_PRESETS:
        raise ValueError("未知的 AI 模型服务商")
    return f"provider-{provider}"


def _read_dedicated_key(provider: str) -> str:
    if sys.platform != "darwin":
        return ""
    try:
        res = subprocess.run(
            [
                "/usr/bin/security",
                "find-generic-password",
                "-s",
                KEYCHAIN_SERVICE,
                "-a",
                _keychain_account(provider),
                "-w",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=15,
        )
        return res.stdout.rstrip("\n") if res.returncode == 0 else ""
    except (OSError, subprocess.SubprocessError):
        return ""


def _store_dedicated_key(provider: str, key: str) -> None:
    if sys.platform != "darwin":
        raise ValueError("当前 API Key 安全存储仅支持 macOS 钥匙串")
    cleaned = key.strip()
    if not cleaned or len(cleaned) > 512 or any(ord(c) < 33 or ord(c) > 126 for c in cleaned):
        raise ValueError("API Key 格式无效，请检查是否包含多余空格或换行。")
    cmd = f"add-generic-password -U -s {KEYCHAIN_SERVICE} -a {_keychain_account(provider)} -w {cleaned}\n"
    res = subprocess.run(
        ["/usr/bin/security", "-i"],
        input=cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
        timeout=15,
    )
    if res.returncode != 0 or _read_dedicated_key(provider) != cleaned:
        raise ValueError("无法写入 macOS 钥匙串，请检查系统权限。")


def _delete_dedicated_key(provider: str) -> None:
    if sys.platform != "darwin":
        return
    subprocess.run(
        [
            "/usr/bin/security",
            "delete-generic-password",
            "-s",
            KEYCHAIN_SERVICE,
            "-a",
            _keychain_account(provider),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=15,
    )


def _resolve_api_key(provider: str) -> tuple[str, bool]:
    """Return (api_key, inherited_from_cloud_asr)."""
    if provider in {"chatgpt", "ollama"}:
        return "", False
    dedicated = _read_dedicated_key(provider)
    if dedicated:
        return dedicated, False
    if provider in {"openai", "qwen"}:
        shared = cloud_settings.get_key(provider)
        if shared:
            return shared, True
    return "", False


def _validate_base_url(url: str) -> str:
    cleaned = url.strip().rstrip("/")
    if not cleaned:
        return ""
    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Base URL 格式无效，请输入以 http:// 或 https:// 开头的地址。")
    return cleaned


def get_public_config(*, preview_client: str = "") -> dict[str, Any]:
    with _LOCK:
        cfg = _read_config()
    provider = cfg.get("provider")
    if provider not in PROVIDER_PRESETS:
        provider = "openai"
    overrides = cfg.get("providers") if isinstance(cfg.get("providers"), dict) else {}

    providers_view: dict[str, dict[str, Any]] = {}
    for pid, preset in PROVIDER_PRESETS.items():
        p_cfg = overrides.get(pid) if isinstance(overrides.get(pid), dict) else {}
        base_url = str(p_cfg.get("base_url") or preset["base_url"])
        model = str(p_cfg.get("model") or preset["default_model"])
        key, inherited = _resolve_api_key(pid)
        providers_view[pid] = {
            **preset,
            "base_url": base_url,
            "model": model,
            "has_key": bool(key),
            "reasoning_effort": p_cfg.get("reasoning_effort", "") if pid == "chatgpt" else "",
            "uses_asr_key": inherited,
        }

    active = providers_view[provider]
    configured = bool(active["base_url"] and active["model"] and (not active["requires_key"] or active["has_key"]))
    bound = overrides.get("chatgpt", {}).get("client", "")
    if provider == "chatgpt":
        # Only the startup display may use a local hint. Test and generation
        # calls still verify the account through bound_client.
        if not preview_client or preview_client != bound:
            bound = chatgpt_login.bound_client(bound)
        configured = bool(configured and bound)
    default_template = cfg.get("default_template")
    if default_template not in TEMPLATE_IDS:
        default_template = "meeting"

    return {
        "provider": provider,
        "base_url": active["base_url"],
        "chatgpt_client": bound,
        "model": active["model"],
        "has_key": active["has_key"],
        "uses_asr_key": active["uses_asr_key"],
        "configured": configured,
        "default_template": default_template,
        "providers": providers_view,
        "templates": TEMPLATES,
    }


def update_config(
    provider: str,
    base_url: str | None = None,
    model: str | None = None,
    api_key: str | None = None,
    clear_api_key: bool = False,
    default_template: str | None = None,
    reasoning_effort: str | None = None,
) -> dict[str, Any]:
    if provider not in PROVIDER_PRESETS:
        raise ValueError("未知的 AI 模型服务商")
    preset = PROVIDER_PRESETS[provider]
    validated_url = _validate_base_url(base_url) if base_url is not None else ""
    cleaned_model = (model or "").strip()

    if provider == "chatgpt":
        client = chatgpt_login.subscription_status()["active"]
        available = chatgpt_login.models(client) if client else []
        selected = next((m for m in available if m["id"] == cleaned_model), None)
        if not selected:
            raise ValueError("请先登录 ChatGPT，并选择该账号可用的模型。")
        chatgpt_login.validate_effort(selected, reasoning_effort)
        validated_url = chatgpt_login.RESOURCE
        api_key, clear_api_key = None, False
    if clear_api_key:
        _delete_dedicated_key(provider)
    elif api_key and api_key.strip():
        _store_dedicated_key(provider, api_key.strip())

    with _LOCK:
        cfg = _read_config()
        cfg["provider"] = provider
        providers_map = cfg.setdefault("providers", {})
        if not isinstance(providers_map, dict):
            providers_map = {}
            cfg["providers"] = providers_map
        entry = providers_map.get(provider)
        if not isinstance(entry, dict):
            entry = {}
        entry["base_url"] = validated_url or preset["base_url"]
        entry["model"] = cleaned_model or preset["default_model"]
        if provider == "chatgpt":
            entry["client"] = client
            entry["reasoning_effort"] = reasoning_effort or ""
        providers_map[provider] = entry
        if default_template in TEMPLATE_IDS:
            cfg["default_template"] = default_template
        _write_config(cfg)

    return get_public_config()


def _chat_completion(
    base_url: str,
    model: str,
    api_key: str,
    messages: list[dict[str, str]],
    temperature: float = 0.2,
    timeout: int = 120,
) -> str:
    endpoint = base_url.rstrip("/")
    if not endpoint.endswith("/chat/completions"):
        endpoint = f"{endpoint}/chat/completions"

    payload: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
    }
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "EchoNote/0.1",
    }
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="replace")[:400]
        except Exception:
            pass
        if exc.code == 401:
            raise ValueError("API Key 无效或已过期（HTTP 401），请检查密钥配置。") from exc
        if exc.code == 404:
            raise ValueError(f"接口或模型不存在（HTTP 404），请确认 Base URL 与模型名「{model}」是否正确。") from exc
        raise ValueError(f"AI 接口返回错误（HTTP {exc.code}）：{err_body or exc.reason}") from exc
    except urllib.error.URLError as exc:
        raise ValueError(f"无法连接 AI 服务（{base_url}）：{exc.reason}") from exc
    except TimeoutError as exc:
        raise ValueError("AI 纪要生成超时，请检查网络或稍后重试。") from exc

    try:
        parsed = json.loads(raw)
        choices = parsed.get("choices") or []
        content = choices[0]["message"]["content"]
        if isinstance(content, list):
            content = "".join(str(part.get("text") or "") for part in content if isinstance(part, dict))
        return str(content or "").strip()
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise ValueError(f"AI 返回格式异常，无法解析响应内容。") from exc


def _completion_for(cfg, usage, override=None):
    if cfg["provider"] == "chatgpt":
        if not cfg["configured"]:
            raise ValueError("请登录 ChatGPT 并保存当前账号的模型。")
        client = cfg["chatgpt_client"]
        effort = cfg["providers"]["chatgpt"].get("reasoning_effort", "") if override is None else override
        try:
            info = chatgpt_login.model_info(client, cfg["model"])
        except ValueError:
            if effort:
                raise
            info = None  # Optional capacity metadata must not break automatic inference.
        chatgpt_login.validate_effort(info, effort)
        usage.window = info.get("context_window") if info else None
        return partial(chatgpt_login.complete, client, effort=effort, usage=usage)
    return _chat_completion


def test_connection() -> dict[str, Any]:
    cfg = get_public_config()
    provider = cfg["provider"]
    base_url = cfg["base_url"]
    model = cfg["model"]
    if not base_url or not model:
        raise ValueError("请先填写 Base URL 和模型名称。")
    api_key, _ = _resolve_api_key(provider)
    if cfg["providers"][provider]["requires_key"] and not api_key:
        raise ValueError("请先配置 API Key。")

    if provider == "ollama" and ollama_local.local_url(base_url):
        servers = ollama_local.discover(base_url)["servers"]
        if not servers:
            raise ValueError("无法连接此端口的 Ollama 服务，请重新检测。")
        if not any(m["id"] == model for m in servers[0]["models"]):
            raise ValueError("Ollama 中未找到此模型，请重新选择。")
        return {"ok": True, "model": model, "reply": "已确认本机服务和模型"}
    usage = chatgpt_login.Usage()
    reply = _completion_for(cfg, usage)(
        base_url=base_url,
        model=model,
        api_key=api_key,
        messages=[
            {"role": "system", "content": "Reply with OK only."},
            {"role": "user", "content": "ping"},
        ],
        temperature=0.0,
        timeout=90 if provider == "chatgpt" else 25,
    )
    return {"ok": True, "model": model, "reply": reply[:60], "usage": usage.report()}


def _format_ts(seconds: float) -> str:
    sec = max(0, int(round(seconds)))
    m, s = divmod(sec, 60)
    h, m = divmod(m, 60)
    return f"{h:02d}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def build_transcript_text(segments: list[dict[str, Any]]) -> str:
    lines: list[str] = []
    for seg in segments:
        text = str(seg.get("text") or "").strip()
        if not text:
            continue
        ts = _format_ts(float(seg.get("start") or 0))
        speaker = str(seg.get("display_speaker") or seg.get("speaker") or "").strip()
        if speaker and speaker != "Unknown":
            lines.append(f"[{ts}] {speaker}: {text}")
        else:
            lines.append(f"[{ts}] {text}")
    return "\n".join(lines)


def _extract_json_object(raw: str) -> dict[str, Any] | None:
    text = raw.strip()
    # Strip markdown code fences if present
    fenced = re.search(r"```(?:json)?\s*(\{[\s\S]*\})\s*```", text, re.IGNORECASE)
    if fenced:
        text = fenced.group(1).strip()
    else:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            text = text[start : end + 1]
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else None
    except ValueError:
        return None


def _clean_str_list(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    out: list[str] = []
    for item in value:
        s = str(item or "").strip()
        if s:
            out.append(s)
    return out


def normalize_summary_payload(
    raw_obj: dict[str, Any] | None,
    fallback_text: str,
    template: str,
    model: str,
    provider: str,
    task_name: str,
    notes: str = "",
) -> dict[str, Any]:
    if raw_obj is None:
        overview = fallback_text.strip()
        data: dict[str, Any] = {
            "template": template,
            "provider": provider,
            "model": model,
            "generated_at": _now_iso(),
            "overview": overview,
            "key_points": [],
            "decisions": [],
            "action_items": [],
            "topics": [],
        }
        data["markdown"] = render_summary_markdown(data, task_name=task_name, notes=notes)
        return data

    action_items: list[dict[str, Any]] = []
    raw_actions = raw_obj.get("action_items")
    if isinstance(raw_actions, list):
        for idx, item in enumerate(raw_actions, start=1):
            if isinstance(item, str) and item.strip():
                action_items.append(
                    {"id": f"ai-{idx}", "task": item.strip(), "owner": "", "deadline": "", "done": False}
                )
            elif isinstance(item, dict):
                task = str(item.get("task") or item.get("title") or item.get("content") or "").strip()
                if not task:
                    continue
                action_items.append(
                    {
                        "id": str(item.get("id") or f"ai-{idx}"),
                        "task": task,
                        "owner": str(item.get("owner") or item.get("assignee") or "").strip(),
                        "deadline": str(item.get("deadline") or item.get("due") or "").strip(),
                        "done": bool(item.get("done", False)),
                    }
                )

    topics: list[dict[str, str]] = []
    raw_topics = raw_obj.get("topics")
    if isinstance(raw_topics, list):
        for item in raw_topics:
            if not isinstance(item, dict):
                continue
            t_title = str(item.get("title") or item.get("topic") or "").strip()
            t_summary = str(item.get("summary") or item.get("content") or "").strip()
            t_ts = str(item.get("timestamp") or item.get("time") or "").strip()
            if t_title or t_summary:
                topics.append({"title": t_title or "章节要点", "timestamp": t_ts, "summary": t_summary})

    data = {
        "template": template,
        "provider": provider,
        "model": model,
        "generated_at": _now_iso(),
        "overview": str(raw_obj.get("overview") or raw_obj.get("summary") or "").strip(),
        "key_points": _clean_str_list(raw_obj.get("key_points")),
        "decisions": _clean_str_list(raw_obj.get("decisions")),
        "action_items": action_items,
        "topics": topics,
    }
    data["markdown"] = render_summary_markdown(data, task_name=task_name, notes=notes)
    return data


def render_summary_markdown(summary: dict[str, Any], task_name: str = "", notes: str = "") -> str:
    lines: list[str] = []
    heading = task_name.strip() or "会议纪要"
    lines.append(f"# {heading} · AI 纪要")
    lines.append("")

    overview = str(summary.get("overview") or "").strip()
    if overview:
        lines.append("## 摘要概览")
        lines.append(overview)
        lines.append("")

    action_items = summary.get("action_items") or []
    if action_items:
        lines.append("## 待办事项（Action Items）")
        for item in action_items:
            mark = "x" if item.get("done") else " "
            parts = [str(item.get("task") or "").strip()]
            meta = []
            if item.get("owner"):
                meta.append(f"负责人：{item['owner']}")
            if item.get("deadline"):
                meta.append(f"截止：{item['deadline']}")
            suffix = f"（{' · '.join(meta)}）" if meta else ""
            lines.append(f"- [{mark}] {parts[0]}{suffix}")
        lines.append("")

    decisions = summary.get("decisions") or []
    if decisions:
        lines.append("## 关键决策与结论")
        for d in decisions:
            lines.append(f"- {d}")
        lines.append("")

    key_points = summary.get("key_points") or []
    if key_points:
        lines.append("## 核心要点")
        for kp in key_points:
            lines.append(f"- {kp}")
        lines.append("")

    topics = summary.get("topics") or []
    if topics:
        lines.append("## 议题脉络")
        for tp in topics:
            ts = f"`{tp['timestamp']}` " if tp.get("timestamp") else ""
            lines.append(f"### {ts}{tp.get('title', '')}")
            if tp.get("summary"):
                lines.append(tp["summary"])
            lines.append("")

    if notes.strip():
        lines.append("## 会前议程 / 随手笔记")
        lines.append(notes.strip())
        lines.append("")

    return "\n".join(lines).strip() + "\n"


def _template_instruction(template: str) -> str:
    if template == "interview":
        return (
            "这是一场访谈/1v1交流。请提炼交流背景（overview）、受访者的核心观点与洞察（key_points）、"
            "达成的共识或明确结论（decisions）、后续需要跟进的事项（action_items），并按问答主题梳理（topics）。"
        )
    if template == "lecture":
        return (
            "这是一段课程/演讲/播客内容。请提炼核心主题（overview）、关键知识点与金句（key_points）、"
            "最重要的方法论或结论（decisions）、建议读者去实践/复习的清单（action_items），并按章节脉络拆解（topics）。"
        )
    if template == "brief":
        return (
            "请做极简高密度提炼：overview 控制在 2-3 句话内；key_points 精选 3-5 条最关键信息；"
            "只保留真正明确的 decisions 和 action_items；topics 可留空数组或仅列 2-3 个主要节点。"
        )
    return (
        "这是一场工作会议。请提炼高密度的会议概览（overview）、核心讨论要点（key_points）、"
        "已拍板的关键决策（decisions）、可执行的具体待办事项与负责人/截止时间（action_items），"
        "并按时间顺序梳理讨论议题脉络（topics，附对应起止时间戳如 03:20）。"
    )


def generate_summary(
    segments: list[dict[str, Any]],
    task_name: str = "",
    notes: str = "",
    template: str = "meeting",
    emit=None, think: bool = False, reasoning_effort: str | None = None,
) -> dict[str, Any]:
    if template not in TEMPLATE_IDS:
        template = "meeting"
    transcript_text = build_transcript_text(segments)
    if not transcript_text.strip():
        raise ValueError("当前文稿内容为空，无法生成 AI 纪要。")

    cfg = get_public_config()
    provider = cfg["provider"]
    base_url = cfg["base_url"]
    model = cfg["model"]
    if not base_url or not model:
        raise ValueError("尚未配置 AI 纪要模型，请先前往「识别引擎」页设置。")
    api_key, _ = _resolve_api_key(provider)
    if cfg["providers"][provider]["requires_key"] and not api_key:
        raise ValueError("尚未填写 AI 纪要 API Key，请先前往「识别引擎」页配置。")

    usage = chatgpt_login.Usage()
    complete = _completion_for(cfg, usage, reasoning_effort)
    native = provider == "ollama" and ollama_local.local_url(base_url)
    if emit and native:
        from backend import ollama_stream
        complete = partial(ollama_stream.complete, think=think, emit=emit)
        base_url = native

    # Map-reduce condense if transcript exceeds ~30k chars
    source_material = transcript_text
    if len(transcript_text) > 30_000:
        chunk_size = 22_000
        chunks = [transcript_text[i : i + chunk_size] for i in range(0, len(transcript_text), chunk_size)]
        condensed_parts: list[str] = []
        for idx, chunk in enumerate(chunks, start=1):
            if emit:
                emit({"stage": f"提炼片段 {idx}/{len(chunks)}"})
            part = complete(
                base_url=base_url,
                model=model,
                api_key=api_key,
                messages=[
                    {
                        "role": "system",
                        "content": "你是专业会议记录整理助手。请保留所有重要观点、数字、人名、决策、待办和关键时间戳，用简洁中文分段提炼以下会议片段。",
                    },
                    {
                        "role": "user",
                        "content": f"第 {idx}/{len(chunks)} 段转写内容：\n\n{chunk}",
                    },
                ],
                temperature=0.15,
                timeout=600 if provider == "ollama" else 120,
            )
            condensed_parts.append(f"【片段 {idx}】\n{part}")
        source_material = "\n\n".join(condensed_parts)

    system_prompt = (
        "你是 EchoNote 的专业中文会议纪要与知识提炼专家。"
        "你必须严格基于提供的转写文稿和用户会前笔记进行忠实总结，严禁编造文稿中未出现的数据、人名或承诺。"
        "请只输出一个合法的 JSON 对象（不要输出额外寒暄或解释），字段结构严格如下：\n"
        "{\n"
        '  "overview": "2-4句高密度整体摘要",\n'
        '  "key_points": ["要点1", "要点2"],\n'
        '  "decisions": ["决策或明确结论1"],\n'
        '  "action_items": [{"task": "具体行动任务", "owner": "负责人（未明确则留空字符串）", "deadline": "截止时间（未明确则留空字符串）"}],\n'
        '  "topics": [{"title": "议题名", "timestamp": "02:15", "summary": "该段落核心内容"}]\n'
        "}\n"
        "如果某个列表项在文稿中不存在（例如没有明确决策或待办），请返回空数组 []。"
    )

    notes_block = (
        f"【用户会前议程 / 随手笔记】（请重点结合它来校准专有名词、人名和关注焦点）：\n{notes.strip()}\n\n"
        if notes.strip()
        else ""
    )
    user_prompt = (
        f"任务标题：{task_name.strip() or '未命名会议'}\n"
        f"输出要求：{_template_instruction(template)}\n\n"
        f"{notes_block}"
        f"【转写文稿】：\n{source_material}"
    )

    if emit:
        emit({"stage": "整理纪要"})
    raw_reply = complete(
        base_url=base_url,
        model=model,
        api_key=api_key,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        temperature=0.2,
        timeout=600 if provider == "ollama" else 150,
    )
    parsed = _extract_json_object(raw_reply)
    if emit and native and not parsed:
        raise ValueError("模型未返回完整的结构化纪要，请重试。")
    summary = normalize_summary_payload(
        raw_obj=parsed,
        fallback_text=raw_reply,
        template=template,
        model=model,
        provider=provider,
        task_name=task_name,
        notes=notes,
    )
    if provider == "chatgpt":
        summary["reasoning_effort"] = (cfg["providers"][provider].get("reasoning_effort", "")
                                       if reasoning_effort is None else reasoning_effort)
        summary["usage"] = usage.report()
    return summary
