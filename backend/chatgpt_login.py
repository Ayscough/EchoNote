"""ChatGPT plan authorization. Credentials never cross the local UI boundary."""
import base64
import hashlib
import json
import os
import secrets
import subprocess
import sys
import threading
import time
import uuid
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from backend.platform_support import DATA_ROOT

ISSUER = "https://auth.openai.com"
RESOURCE = "https://api.openai.com/v1"
TOKEN = ISSUER + "/api/accounts/oauth/token"
DYNAMIC = "dynamic_agent_client"
DIRECT = "chatgpt.tokens.use.direct"
STORE = DATA_ROOT.parent / ".echonote-auth"
_mutex = threading.RLock()
_flow = threading.Lock()
_pending = None
_message = ""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


@contextmanager
def _locked():
    # One refresh at a time, including when two app instances share storage.
    import fcntl
    with _mutex:
        STORE.mkdir(mode=0o700, parents=True, exist_ok=True)
        with (STORE / "lock").open("a") as file:
            fcntl.flock(file, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(file, fcntl.LOCK_UN)


def _read():
    path = STORE / "sessions.json"
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {"accounts": {}, "host": "urn:uuid:" + str(uuid.uuid4())}


def _save(data):
    path = STORE / ("session-" + uuid.uuid4().hex + ".tmp")
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
        json.dump(data, f)
        f.flush()
        os.fsync(f.fileno())
    os.replace(path, STORE / "sessions.json")


def status():
    if sys.platform != "darwin":
        return {"accounts": [], "active": "", "pending": False, "message": "请使用 macOS 桌面版"}
    import jwt
    if not jwt.algorithms.has_crypto:
        raise ValueError("缺少身份验证组件，请更新应用。")
    with _locked():
        data = _read()
    accounts = []
    seen = {}
    for key, record in data["accounts"].items():
        label = record.get("email") or "ChatGPT"
        seen[label] = seen.get(label, 0) + 1
        if seen[label] > 1:
            label += f" · 连接 {seen[label]}"
        accounts.append({"id": key, "label": label, "online": bool(record.get("tokens"))})
    return {"accounts": accounts, "active": data.get("active", ""), "pending": _pending is not None,
            "message": _message, "welcome": bool(data.get("active") and not data.get("welcomed"))}


class AuthError(ValueError):
    def __init__(self, code, status):
        self.code = code
        self.status = status
        msg = {401: "登录已过期，请重新授权。", 403: "此账号或工作区未授权使用 ChatGPT 套餐。",
               429: "已达到 ChatGPT 用量限制，请管理用量或稍后重试。"}
        super().__init__(msg.get(status, f"OpenAI 请求失败（HTTP {status}），请检查授权或模型。"))


@contextmanager
def _open(request, timeout=20):
    try:
        with build_opener(NoRedirect).open(request, timeout=timeout) as response:
            yield response
    except HTTPError as e:
        code = ""
        try:
            err = json.loads(e.read(8192)).get("error")
            code = err if isinstance(err, str) else err.get("code")
        except (ValueError, AttributeError):
            pass
        raise AuthError(code, e.code) from None
    except (OSError, json.JSONDecodeError):
        raise ValueError("无法连接 OpenAI，请检查网络后重试。") from None


def _json(url, form=None, headers=None):
    body = urlencode(form).encode() if form else None
    with _open(Request(url, data=body, headers=headers or {})) as response:
        raw = response.read()
        return json.loads(raw) if raw else {}


def _identity(token, client, nonce):
    import jwt
    keys = _json(ISSUER + "/.well-known/jwks.json")["keys"]
    kid = jwt.get_unverified_header(token)["kid"]
    key = next(k for k in keys if k.get("kid") == kid and k["kty"] == "RSA" and k.get("use", "sig") == "sig")
    claims = jwt.decode(token, jwt.PyJWK.from_dict(key, algorithm="RS256").key,
                        algorithms=["RS256"], issuer=ISSUER, audience=client,
                        options={"require": ["exp", "iat", "sub", "nonce", "iss", "aud"]})
    if claims["nonce"] != nonce or claims.get("azp", client) != client or not claims["sub"]:
        raise ValueError("登录身份验证失败，请重试。")
    return claims


def _tokens(reply, prior=None):
    prior = prior or {}
    if DIRECT not in reply.get("scope", prior.get("scope", "")).split():
        raise ValueError("未授权使用 ChatGPT 套餐，请重新登录并允许使用套餐。")
    if (reply.get("token_type", "").lower() != "bearer" or not reply.get("access_token")
            or not reply.get("refresh_token") or not reply.get("expires_in")):
        raise ValueError("OpenAI 授权信息不完整。")
    return {**prior, **reply, "expires": time.time() + int(reply["expires_in"])}


def _exchange(flow, params):
    client = params.get("client_id", flow["client"])
    if not client or client == DYNAMIC or (flow["client"] and flow["client"] != client):
        raise ValueError("授权返回的客户端标识无效。")
    reply = _json(TOKEN, {"grant_type": "authorization_code", "code": params["code"],
                          "redirect_uri": flow["uri"], "client_id": client,
                          "resource": RESOURCE, "code_verifier": flow["verifier"]})
    claims = _identity(reply["id_token"], client, flow["nonce"])
    tokens = _tokens(reply)
    with _locked():
        data = _read()
        existing = data["accounts"].get(client)
        if existing and existing["sub"] != claims["sub"]:
            raise ValueError("登录账号与所选账号不一致。")
        label = claims.get("email") or "ChatGPT"
        data["accounts"][client] = {"sub": claims["sub"], "email": claims.get("email"), "label": label, "tokens": tokens}
        data["active"] = client
        _save(data)


def login_result_html(success: bool) -> bytes:
    """A self-contained result. Never interpolate account data or callback parameters."""
    root = Path(__file__).resolve().parents[1] / "frontend"
    for folder in ("dist", "public"):
        try:
            icon = (root / folder / "echonote-icon.svg").read_bytes()
            break
        except OSError:
            continue
    else:
        icon = b""
    src = "data:image/svg+xml;base64," + base64.b64encode(icon).decode("ascii")
    title = "登录成功" if success else "登录未完成"
    description = ("ChatGPT 已连接。返回 EchoNote 选择纪要模型，即可关闭此页面。"
                   if success else "未能完成 ChatGPT 授权。请返回 EchoNote 重新登录。")
    symbol = "M5 12l4 4L19 6" if success else "M7 7l10 10M7 17L17 7"
    return f"""<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>{title} · EchoNote</title>
<link rel="icon" type="image/svg+xml" href="{src}">
<style>
:root {{color-scheme:light dark;--canvas:#f8f8fa;--ink:#1b1b20;--muted:#626269;--good:#19835c;--fail:#bf3f35}}
@media(prefers-color-scheme:dark) {{
:root {{--canvas:#141416;--ink:#f4f4f6;--muted:#aeafb8;--good:#4ac890;--fail:#ff9087}}
}}
body {{margin:0;display:grid;place-items:center;min-height:100vh;background:var(--canvas);color:var(--ink);
 font:15px/1.65 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}}
main {{text-align:center;padding:32px 24px;max-width:23em}}
figure {{position:relative;margin:0 auto 14px;width:84px;height:84px}}
img {{display:block;width:100%;height:100%}}
svg {{position:absolute;bottom:0;right:-4px;width:20px;height:20px;border:4px solid var(--canvas);
 background:var(--{"good" if success else "fail"});padding:4px;border-radius:50%}}
strong {{font-size:17px;letter-spacing:-.04em}}
h1 {{margin:24px 0 8px;font-size:28px;font-weight:600;line-height:1.3}}
p {{margin:0;color:var(--muted);text-wrap:balance}}
@media(prefers-reduced-motion:no-preference) {{
main {{animation:arrive 220ms cubic-bezier(.23,1,.32,1) both}}
svg {{animation:arrive 200ms 120ms cubic-bezier(.23,1,.32,1) both}}
@keyframes arrive {{from {{opacity:0;transform:translateY(6px) scale(.97)}}}}
}}
</style></head><body>
<main><figure><img src="{src}" alt="EchoNote">
<svg viewBox="0 0 24 24" aria-hidden="true"><path d="{symbol}" stroke="white" stroke-width="2.6"
 stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg></figure>
<strong>EchoNote</strong><h1>{title}</h1><p>{description}</p></main></body></html>""".encode("utf-8")


class Callback(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def do_GET(self):
        global _pending, _message
        flow = self.server.flow
        query = urlsplit(self.path)
        params = {k: v[0] for k, v in parse_qs(query.query).items() if len(v) == 1}
        if (query.path != "/auth/callback" or self.headers.get("Host") != urlsplit(flow["uri"]).netloc
                or not secrets.compare_digest(params.get("state", "").encode(), flow["state"].encode())):
            self.send_error(400)
            return
        with _flow:
            if _pending is not flow or time.monotonic() > flow["end"]:
                self.send_error(410)
                return
            try:
                if "error" in params or not params.get("code"):
                    raise ValueError("登录未完成或已取消。")
                _exchange(flow, params)
                _message = ""
            except Exception as error:
                _message = (str(error) if type(error) in (ValueError, AuthError) and
                            str(error).startswith(("未授权", "OpenAI", "登录", "无法连接", "授权返回"))
                            else "授权校验失败，请返回 EchoNote 重试。")
            _pending = None
            success = not _message
        body = login_result_html(success)
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; "
                         "img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)


def _listen(server):
    global _pending, _message
    with server:
        server.timeout = 0.4
        while _pending is server.flow and time.monotonic() < server.flow["end"]:
            server.handle_request()
    with _flow:
        if _pending is server.flow:
            _pending = None
            _message = "登录已超时，请重试。"


def _browser(url):
    if sys.platform != "darwin" or subprocess.run(
            ["/usr/bin/open", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
        raise ValueError("请在 Mac 上设置默认浏览器后重试。")


def login(client=""):
    global _pending, _message
    import jwt
    if not jwt.algorithms.has_crypto:
        raise ValueError("缺少身份验证组件，请更新应用。")
    with _flow, _locked():
        if _pending:
            raise ValueError("请先完成或取消当前登录。")
        data = _read()
        if client and client not in data["accounts"]:
            raise ValueError("账号不存在。")
        _save(data)
        server = ThreadingHTTPServer(("127.0.0.1", 0), Callback)
        verifier = secrets.token_urlsafe(48)
        flow = {"state": secrets.token_urlsafe(32), "nonce": secrets.token_urlsafe(32),
                "client": client, "verifier": verifier, "end": time.monotonic() + 300,
                "uri": f"http://127.0.0.1:{server.server_port}/auth/callback"}
        query = {"client_id": client or DYNAMIC, "ext_agent_host_id": data["host"],
                 "response_type": "code", "redirect_uri": flow["uri"], "resource": RESOURCE,
                 "scope": "openid profile email offline_access resource.invoke " + DIRECT,
                 "nonce": flow["nonce"], "state": flow["state"], "code_challenge_method": "S256",
                 "code_challenge": base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")}
        if not client:
            query["agent_name_hint"] = "EchoNote"
        elif data["accounts"][client].get("email"):
            query["login_hint"] = data["accounts"][client]["email"]
        server.flow = _pending = flow
        _message = ""
        threading.Thread(target=_listen, args=(server,), daemon=True).start()
        try:
            _browser(ISSUER + "/api/accounts/authorize?" + urlencode(query))
        except Exception:
            _pending = None
            raise


def account_action(action, client=""):
    global _pending, _message
    if action == "login":
        login(client)
    elif action == "usage":
        _browser("https://chatgpt.com/settings/usage")
    else:
        with _flow, _locked():
            data = _read()
            _message = ""
            if action == "cancel":
                _pending = None
            elif action == "welcome":
                data["welcomed"] = True
            elif action == "logout" and client and data.get("active") == client and not _pending:
                tokens = data["accounts"][client].pop("tokens", {})
                data["active"] = ""
                for attempt in range(2):
                    try:
                        _json(ISSUER + "/api/accounts/oauth/revoke", {"token": tokens["refresh_token"],
                              "token_type_hint": "refresh_token", "client_id": client})
                        break
                    except ValueError:
                        if attempt:
                            _message = "已在本机退出，远端撤销未确认，请在 ChatGPT 设置中断开连接。"
                        else:
                            time.sleep(0.5)
            else:
                raise ValueError("操作不可用，请刷新后重试。")
            _save(data)
    return status()


def _access(client):
    with _locked():
        data = _read()
        if not client or client != data.get("active"):
            raise ValueError("ChatGPT 账号已变更，请重新选择模型并保存。")
        record = data["accounts"][client]
        tokens = record["tokens"]
        if time.time() + 90 >= tokens["expires"]:
            try:
                reply = _json(TOKEN, {"grant_type": "refresh_token", "client_id": client,
                                      "resource": RESOURCE, "refresh_token": tokens["refresh_token"]})
                tokens = record["tokens"] = _tokens(reply, tokens)
            except AuthError as e:
                if e.code not in {"invalid_grant", "invalid_refresh_token", "token_expired",
                                  "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"}:
                    raise
                record.pop("tokens", None)
                data["active"] = ""
                _save(data)
                raise ValueError("ChatGPT 登录已过期，请重新登录。") from None
            _save(data)
        return {"Authorization": "Bearer " + tokens["access_token"]}


# Only expose single-request Responses API efforts, not agent orchestration modes.
EFFORTS = ("none", "minimal", "low", "medium", "high", "xhigh", "max")
_catalog = {}


def subscription_status():
    from backend.codex_quota import run
    return run("status")


def bound_client(bound):
    if not bound:
        return ""
    try:
        session = subscription_status()
        if bound.startswith("codex:") or not session["active"]:
            return session["active"] if bound == session["active"] else ""
        # Only migrate the old OAuth model selection for the same signed-in email.
        with _locked():
            data = _read()
        previous = data["accounts"].get(bound, {})
        if data.get("active") == bound and previous.get("email") == session["accounts"][0]["label"]:
            return session["active"]
    except (OSError, ValueError):
        pass
    return ""


def models(client):
    if client.startswith("codex:"):
        from backend.codex_quota import run
        entries = run("models", client)
        with _mutex:
            _catalog[client] = (time.monotonic(), entries)
        return entries
    result = _json(RESOURCE + "/models", headers=_access(client))
    entries = []
    for m in result.get("models", []):
        if m.get("visibility") != "list" or not m.get("slug"):
            continue
        levels = m.get("supported_reasoning_levels") or []
        supported = [v.get("effort") if isinstance(v, dict) else v for v in levels]
        window = m.get("context_window")
        entries.append({
            "id": m["slug"], "name": m.get("display_name") or m["slug"],
            "efforts": [v for v in EFFORTS if v in supported],
            "context_window": window if type(window) is int and window > 0 else None,
        })
    with _mutex:
        _catalog[client] = (time.monotonic(), entries)
    return entries


def model_info(client, model):
    with _mutex:
        stamp, entries = _catalog.get(client, (0, None))
    if entries is None or time.monotonic() - stamp >= 300:
        entries = models(client)
    return next((m for m in entries if m["id"] == model), None)


def validate_effort(info, effort):
    if effort and (not info or effort not in info.get("efforts", [])):
        raise ValueError("当前模型不支持此思考强度，请刷新模型或选择「自动」。")


class Usage:
    """One operation, including all condensation calls for long transcripts."""
    def __init__(self):
        self.calls = 0
        self.samples = []
        self.window = None

    def record(self, raw):
        self.calls += 1
        if not isinstance(raw, dict):
            return
        inp, out = raw.get("input_tokens"), raw.get("output_tokens")
        if not all(type(n) is int and n >= 0 for n in (inp, out)):
            return
        details = raw.get("output_tokens_details")
        reasoning = details.get("reasoning_tokens") if isinstance(details, dict) else None
        if type(reasoning) is not int or not 0 <= reasoning <= out:
            reasoning = None
        self.samples.append((inp, out, reasoning))

    def report(self):
        if not self.samples:
            return None
        inp, out, reasoning = zip(*self.samples)
        return {
            "calls": self.calls, "reported_calls": len(self.samples),
            "input_tokens": sum(inp), "output_tokens": sum(out),
            "total_tokens": sum(inp) + sum(out),
            "reasoning_tokens": sum(reasoning) if None not in reasoning else None,
            "peak_tokens": max(i + o for i, o, _ in self.samples),
            "context_window": self.window,
        }


def _stream(response, usage=None):
    parts = []
    for line in response:
        if not line.startswith(b"data:"):
            continue
        raw = line[5:].strip()
        if raw == b"[DONE]":
            break
        event = json.loads(raw)
        kind = event.get("type")
        if kind == "response.output_text.delta":
            parts.append(event["delta"])
        elif kind == "response.completed":
            output = event.get("response", {}).get("output", [])
            text = "".join(c["text"] for item in output if item.get("type") == "message"
                           for c in item.get("content", []) if c.get("type") == "output_text")
            text = (text or "".join(parts)).strip()
            if text:
                if usage is not None:
                    usage.record(event.get("response", {}).get("usage"))
                return text
            break
        elif kind in ("error", "response.failed", "response.incomplete"):
            error = (event.get("response") or {}).get("error") or event.get("error") or event
            if isinstance(error, dict) and error.get("code") in {
                "subscription_sharing_usage_limit_exceeded", "subscription_sharing_usage_unavailable"
            }:
                raise ValueError("ChatGPT 套餐额度不可用，请查看套餐用量。原有纪要已保留。")
            break
    raise ValueError("ChatGPT 未完成响应，原有纪要已保留。")


def complete(client, *, model, messages, timeout, effort="", usage=None, **unused):
    if client.startswith("codex:"):
        from backend.codex_quota import run
        return run("complete", client, timeout=timeout, model=model, messages=messages,
                   effort=effort, usage=usage)
    payload = {"model": model, "store": False, "stream": True,
               "instructions": "\n".join(m["content"] for m in messages if m["role"] == "system"),
               "input": [m for m in messages if m["role"] == "user"]}
    if effort:
        if effort not in EFFORTS:
            raise ValueError("无效的思考强度。")
        payload["reasoning"] = {"effort": effort}
    request = Request(RESOURCE + "/responses", data=json.dumps(payload).encode(),
                      headers={**_access(client), "Content-Type": "application/json", "Accept": "text/event-stream"})
    with _open(request, timeout) as response:
        return _stream(response, usage)
