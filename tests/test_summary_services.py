import io
import json
import time
import unittest
from contextlib import nullcontext
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen
from urllib.error import HTTPError

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from backend import chatgpt_login as auth, ollama_local, ai_summary


class LoginTests(unittest.TestCase):
    def setUp(self):
        self.db = {"host": "urn:uuid:test", "accounts": {}}
        self.enterContext(patch.object(auth, "_read", return_value=self.db))
        self.enterContext(patch.object(auth, "_save"))
        self.enterContext(patch.object(auth, "_locked", nullcontext))
        self.enterContext(patch.object(auth, "_pending", None))
        self.enterContext(patch.object(auth, "_message", ""))
        self.enterContext(patch.object(auth.sys, "platform", "darwin"))
        self.browser = self.enterContext(patch.object(auth, "_browser"))
        self.http = self.enterContext(patch.object(auth, "_json"))
        self.tokens = dict(access_token="test-access", refresh_token="test-refresh",
                           expires_in=3600, token_type="Bearer", scope=auth.DIRECT)

    def test_login_state_signature_refresh_and_revoke(self):
        auth.login()
        query = parse_qs(urlsplit(self.browser.call_args.args[0]).query)
        uri = query["redirect_uri"][0]
        self.assertEqual(query["client_id"], [auth.DYNAMIC])
        self.assertEqual(query["code_challenge_method"], ["S256"])
        with self.assertRaises(HTTPError):
            urlopen(uri + "?state=wrong&code=unauthorized", timeout=3)
        self.http.assert_not_called()
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
        claims = dict(iss=auth.ISSUER, aud="abc", sub="user", nonce=query["nonce"][0],
                      iat=int(time.time()), exp=int(time.time())+300)
        signed = jwt.encode(claims, key, algorithm="RS256", headers={"kid":"test"})
        self.http.return_value = {"keys":[{**jwk,"kid":"test"}]}
        with self.assertRaises(ValueError):
            auth._identity(signed, "abc", "wrong-nonce")
        with self.assertRaises(jwt.InvalidAudienceError):
            auth._identity(signed, "other", claims["nonce"])
        self.http.reset_mock()
        self.http.side_effect = [{**self.tokens, "id_token": signed}, {"keys":[{**jwk, "kid":"test"}]}]
        with urlopen(uri + "?code=example&client_id=abc&state=" + query["state"][0], timeout=4) as response:
            html = response.read().decode()
            self.assertEqual(response.headers.get_content_type(), "text/html")
            self.assertEqual(response.headers["Cache-Control"], "no-store")
            self.assertIn("default-src 'none'", response.headers["Content-Security-Policy"])
            self.assertIn("登录成功", html)
            self.assertIn('alt="EchoNote"', html)
            self.assertIn('rel="icon"', html)
            self.assertNotIn("test-access", html)
            self.assertNotIn(query["state"][0], html)
        self.assertEqual(auth.status()["active"], "abc")
        self.assertNotIn("test-access", json.dumps(auth.status()))
        self.assertEqual(self.http.call_args_list[0].args[1]["client_id"], "abc")
        self.db["accounts"]["abc"]["tokens"]["expires"] = 0
        self.http.side_effect = [{**self.tokens, "refresh_token": "rotated"}, {}]
        self.assertEqual(auth._access("abc")["Authorization"], "Bearer test-access")
        auth.account_action("logout","abc")
        self.assertEqual(self.http.call_args.args[1]["token"], "rotated")
        self.assertFalse(auth.status()["active"])
        self.assertNotIn("rotated", json.dumps(self.db))
        auth.login("abc")
        self.assertNotIn("agent_name_hint", self.browser.call_args.args[0])
        auth.account_action("cancel")

    def test_cancelled_callback_has_branded_error_and_no_parameters(self):
        auth.login()
        query = parse_qs(urlsplit(self.browser.call_args.args[0]).query)
        uri = query["redirect_uri"][0]
        with urlopen(uri + "?error=private-details&state=" + query["state"][0], timeout=4) as response:
            html = response.read().decode()
            self.assertIn("登录未完成", html)
            self.assertIn("data:image/svg+xml;base64,PHN2", html)
            self.assertNotIn("private-details", html)
            self.assertNotIn("登录成功", html)
            self.http.assert_not_called()

    def test_nonce_and_permissions(self):
        with self.assertRaises(ValueError):
            auth._tokens({**self.tokens, "scope": "openid"})
        with self.assertRaises(ValueError):
            auth._access("wrong")
        with self.assertRaises(ValueError):
            auth._exchange({"client":"abc"}, {"client_id":"wrong"})

    def test_responses_and_failure(self):
        data = b'data: {"type":"response.output_text.delta","delta":"hello"}\n\n'
        with self.assertRaises(ValueError):
            auth._stream(io.BytesIO(data))
        with self.assertRaises(ValueError):
            auth._stream(io.BytesIO(data+b'data: {"type":"response.failed"}\n'))
        stream = io.BytesIO(data+b'data: {"type":"response.completed"}\n')
        with patch.object(auth, "_access", return_value={}), patch.object(auth, "_open", return_value=stream) as op:
            result = auth.complete("abc", model="m", messages=[{"role":"system","content":"sum"},
                                   {"role":"user","content":"test"}], timeout=12)
            self.assertEqual(result, "hello")
            req = op.call_args.args[0]
            self.assertEqual(req.full_url, auth.RESOURCE+"/responses")
            body = json.loads(req.data)
            self.assertTrue(body["stream"])
            self.assertFalse(body["store"])
            self.assertNotIn("temperature",body)
            self.assertEqual(body["instructions"],"sum")

    def test_summary_uses_bound_client(self):
        cfg = {"provider":"chatgpt","model":"demo","chatgpt_client":"abc","configured":True,
               "providers":ai_summary.PROVIDER_PRESETS, "base_url":auth.RESOURCE}
        with patch.object(ai_summary,"get_public_config",return_value=cfg), \
             patch.object(auth,"complete",return_value='{"overview":"离线测试"}') as send:
            summary = ai_summary.generate_summary([{"text":"例会","start":0}])
            self.assertEqual(summary["overview"],"离线测试")
            self.assertEqual(send.call_args.args[0],"abc")

    def test_catalog_and_effort_config(self):
        self.http.return_value = {"models": [
            {"slug": "m", "visibility": "list", "context_window": 64000,
             "supported_reasoning_levels": [{"effort": "high"}, "low", "persistent"]},
            {"slug": "hidden", "visibility": "hide"},
        ]}
        with patch.object(auth, "_access", return_value={}), patch.object(auth, "_catalog", {}), \
             patch.object(auth, "subscription_status", return_value={"active": "abc"}), patch.object(auth, "bound_client", return_value="abc"), \
             patch.object(ai_summary, "_resolve_api_key", return_value=("", False)), \
             patch.object(ai_summary, "_read_config", return_value={}), patch.object(ai_summary, "_write_config"):
            items = auth.models("abc")
            self.assertEqual(len(items), 1)
            self.assertEqual(items[0]["efforts"], ["low", "high"])
            self.assertEqual(auth.model_info("abc", "m")["context_window"], 64000)
            self.assertEqual(self.http.call_count, 1)
            with self.assertRaises(ValueError):
                ai_summary.update_config("chatgpt", model="m", reasoning_effort="medium")
            cfg = ai_summary.update_config("chatgpt", model="m", reasoning_effort="high")
            self.assertEqual(cfg["providers"]["chatgpt"]["reasoning_effort"], "high")

    def test_effort_and_usage_for_every_chunk(self):
        cfg = {"provider":"chatgpt", "model":"demo", "chatgpt_client":"abc", "configured":True,
               "providers":{"chatgpt":{"requires_key":False, "reasoning_effort":"low"}}, "base_url":auth.RESOURCE}
        info = {"efforts":["low", "high"], "context_window":1000}
        def response(inp):
            data = {"usage":{"input_tokens":inp, "output_tokens":50,
                              "output_tokens_details":{"reasoning_tokens":30}}}
            event = {"type":"response.completed", "response":data}
            delta = {"type":"response.output_text.delta", "delta":'{"overview":"ok"}'}
            return io.BytesIO(("data: " + json.dumps(delta) + "\ndata: " + json.dumps(event) + "\n").encode())
        with patch.object(ai_summary,"get_public_config",return_value=cfg), \
             patch.object(auth,"model_info",return_value=info), patch.object(auth,"_access",return_value={}), \
             patch.object(auth,"_open",side_effect=[response(n) for n in (200,300,100,60,10)]) as op:
            segments = [dict(start=0, text="会" * 32000)]
            with self.assertRaises(ValueError):
                ai_summary.generate_summary(segments, reasoning_effort="xhigh")
            op.assert_not_called()
            summary = ai_summary.generate_summary(segments, reasoning_effort="high")
            self.assertEqual(op.call_count, 3)
            for call in op.call_args_list:
                self.assertEqual(json.loads(call.args[0].data)["reasoning"], {"effort":"high"})
            self.assertEqual(summary["usage"], dict(calls=3, reported_calls=3, input_tokens=600,
                output_tokens=150, reasoning_tokens=90, peak_tokens=350, context_window=1000, total_tokens=750))
            self.assertEqual(summary["reasoning_effort"], "high")
            test = ai_summary.test_connection()
            self.assertEqual(test["usage"]["total_tokens"], 110)
            self.assertEqual(json.loads(op.call_args.args[0].data)["reasoning"]["effort"], "low")
            ai_summary.generate_summary([dict(start=0, text="会")], reasoning_effort="")
            self.assertNotIn("reasoning", json.loads(op.call_args.args[0].data))

    def test_missing_usage_and_quota_errors(self):
        usage = auth.Usage()
        usage.record(None)
        usage.record({"input_tokens": -1, "output_tokens": 30})
        self.assertIsNone(usage.report())
        usage.record({"input_tokens": 11, "output_tokens": 5})
        self.assertEqual(usage.report()["reported_calls"], 1)
        self.assertIsNone(usage.report()["reasoning_tokens"])
        failed = {"type":"response.failed", "response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}
        with self.assertRaisesRegex(ValueError, "套餐额度"):
            auth._stream(io.BytesIO(("data: " + json.dumps(failed)).encode()), usage)
        self.assertEqual(usage.calls, 3)

    def test_account_labels(self):
        for key in ("first", "second"):
            self.db["accounts"][key] = dict(email="test@example.com", label="test@example.com · abc123")
        self.assertEqual([a["label"] for a in auth.status()["accounts"]],
                         ["test@example.com", "test@example.com · 连接 2"])

    def test_plan_quota_is_scoped(self):
        from backend.codex_quota import _read
        from types import SimpleNamespace
        limits = dict(primary=dict(usedPercent=44, windowDurationMins=300, resetsAt=123),
                      secondary=dict(usedPercent=100, windowDurationMins=10080))
        replies = [{"id": 1, "result": {}}, {"method": "notification"},
                   {"id": 3, "result": {"account": {"email": "test@example.com"}}},
                   {"id": 4, "result": {"rateLimits": limits}}]
        def process():
            return SimpleNamespace(stdin=io.StringIO(), stdout=map(json.dumps, replies))
        wrong = process()
        with self.assertRaises(ValueError):
            _read(wrong, "wrong")
        self.assertNotIn("rateLimits/read", wrong.stdin.getvalue())
        client = _read(process(), "", "status")["active"]
        result = _read(process(), client)
        self.assertEqual([r["remaining"] for r in result["windows"]], [56, 0])
        replies[1:2] = [{"id":2, "result":{"authUrl":"https://auth.openai.com/test","loginId":"a"}},
                        {"method":"account/login/completed", "params":{"loginId":"a","success":True}}]
        self.assertEqual(_read(process(), "", "login")["active"], client)
        self.browser.assert_called_once_with("https://auth.openai.com/test")

    def test_ollama_candidates(self):
        for bad in ("https://example.com:1234","http://127.0.0.1:8080/private", "http://user@localhost:80"):
            with self.assertRaises(ValueError):
                ollama_local.discover(bad)
        with patch.object(ollama_local,"_output",side_effect=["","n127.0.0.1:17322"]), \
             patch.object(ollama_local,"build_opener") as opener, patch.dict(ollama_local.os.environ,{"OLLAMA_HOST":""}):
            opener.return_value.open.side_effect = [io.BytesIO(b'{"version":"1.0"}'),
                io.BytesIO(b'{"models":[{"name":"qwen:7b"}]}'),OSError()]
            service = ollama_local.discover()["servers"][0]
            self.assertEqual(service["url"],"http://127.0.0.1:17322/v1")
            self.assertEqual(service["models"][0]["id"],"qwen:7b")

