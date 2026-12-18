import io
import json
import unittest
from pathlib import Path
from unittest.mock import patch

from backend import ai_summary, codex_cache


class PreviewTests(unittest.TestCase):
    def setUp(self):
        self.client = "codex:" + "a" * 64
        self.cache = codex_cache.DisplayCache(Path("fixture"))
        self.data = {}
        self.revision = self.enterContext(patch.object(self.cache, "_revision", return_value=[1, 2, 3]))
        self.enterContext(patch.object(self.cache, "_load", side_effect=lambda: self.data))
        self.enterContext(patch.object(Path, "mkdir"))
        self.enterContext(patch.object(Path, "exists", return_value=True))
        self.enterContext(patch("builtins.open", side_effect=lambda *a, **kw: io.StringIO()))
        self.enterContext(patch.object(codex_cache.os, "replace"))

        def save(data, *args, **kwargs):
            self.data = data

        self.enterContext(patch.object(json, "dump", side_effect=save))
        self.record("status", {"active": self.client, "accounts": [{"label": "private"}]})
        self.record("models", [{"id": "model", "efforts": ["high"], "private": "private"}])
        self.record("read", {"windows": [{"minutes": 300, "remaining": 65, "reset": 60}],
                             "workspace": "private", "observed": 15})

    def record(self, action, reply):
        self.cache.record(self.cache.begin(), action, self.client, reply)

    def test_only_allowlisted_fields_and_local_login(self):
        preview = self.cache.preview()
        self.assertEqual(preview["quota"]["windows"][0]["remaining"], 65)
        self.assertEqual(preview["models"][0]["efforts"], ["high"])
        self.assertNotIn("private", json.dumps(self.data))
        self.revision.return_value = [1, 3, 4]
        self.assertIsNone(self.cache.preview())
        self.revision.return_value = None
        self.assertIsNone(self.cache.preview())

    def test_logout_and_late_read(self):
        previous = self.cache.begin()
        self.record("logout", {"active": ""})
        self.cache.record(previous, "read", self.client, {"observed": 20, "windows": []})
        self.assertIsNone(self.cache.preview())
        self.assertEqual(self.data, {"version": 1})

    def test_workspace_change_cannot_reuse_values(self):
        self.record("status", {"active": "codex:" + "b" * 64})
        self.assertNotIn("models", self.cache.preview())
        self.assertNotIn("quota", self.cache.preview())

    def test_cached_display_does_not_authorize_generation(self):
        cfg = {"provider": "chatgpt", "providers": {"chatgpt": {"client": self.client, "model": "model"}}}
        with patch.object(ai_summary, "_read_config", return_value=cfg), \
             patch.object(ai_summary, "_resolve_api_key", return_value=("", False)), \
             patch.object(ai_summary.chatgpt_login, "bound_client", return_value="") as verify:
            self.assertTrue(ai_summary.get_public_config(preview_client=self.client)["configured"])
            verify.assert_not_called()
            self.assertFalse(ai_summary.get_public_config()["configured"])
            verify.assert_called_once_with(self.client)
