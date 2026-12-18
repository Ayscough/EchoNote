"""Ollama NDJSON transport. Forward visible text only, never reasoning content."""
import json
import time
import urllib.error
import urllib.request

from backend.chatgpt_login import NoRedirect


def complete(*, base_url, model, messages, temperature, timeout, emit, think, **kwargs):
    root = base_url.rstrip("/").removesuffix("/v1")
    payload = {"model": model, "messages": messages, "think": think, "stream": True,
               "options": {"temperature": temperature}}
    request = urllib.request.Request(root + "/api/chat", json.dumps(payload).encode(),
                                     headers={"Content-Type": "application/json"})
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        with opener.open(request, timeout=timeout) as response:
            return consume(response, emit)
    except urllib.error.HTTPError as exc:
        raise ValueError(f"Ollama 请求失败（HTTP {exc.code}），请检查模型及思考模式支持。") from None
    except (OSError, json.JSONDecodeError):
        raise ValueError("Ollama 流中断，请检查本机服务。") from None


def consume(lines, emit):
    text, full = [], []
    first = last = 0
    pieces = 0
    pending = ""
    for line in lines:
        if not line.strip():
            continue
        item = json.loads(line)
        if item.get("error"):
            raise ValueError("Ollama 生成失败，请检查模型和思考设置。")
        msg = item.get("message", {})
        visible = pending + (msg.get("content") or "")
        pending = ""
        # Some models put private reasoning in the content channel.
        if "<think>" in visible or "</think>" in visible:
            raise ValueError("模型将思考过程混入正文，请关闭思考后重试。")
        # Tags can span multiple NDJSON events. Hold their possible prefix.
        suffix = visible[visible.rfind("<"):] if "<" in visible else ""
        if suffix and any(tag.startswith(suffix) for tag in ("<think>", "</think>")) and not item.get("done"):
            pending = suffix
            visible = visible[:-len(suffix)]
        if visible:
            text.append(visible)
            full.append(visible)
        now = time.monotonic()
        if visible or msg.get("thinking"):
            first = first or now
            pieces += 1
        done = item.get("done", False)
        if now - last >= .25 or done:
            last = now
            count = item.get("eval_count") if done else None
            duration = (item.get("eval_duration") or 0) / 1e9
            exact = bool(count and duration)
            rate = count / duration if exact else (pieces-1)/(now-first) if pieces > 1 and now-first >= 1 else 0
            emit({"phase": "正在思考" if msg.get("thinking") and not visible else "生成中",
                  "delta": "".join(text), "count": count or pieces, "exact": exact,
                  "speed": round(rate, 1), "duration": duration, "finished": done})
            text.clear()
        if done:
            if item.get("done_reason") == "length":
                raise ValueError("模型输出到达长度限制，已保留原纪要。")
            result = "".join(full).strip()
            if not result:
                raise ValueError("Ollama 未返回正文。")
            return result
    raise ValueError("Ollama 未返回结束标记，已保留原纪要。")

