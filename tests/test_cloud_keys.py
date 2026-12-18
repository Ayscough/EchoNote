import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from backend import cloud_settings as c


class KeyManagementTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.config = patch.object(c, "CONFIG", Path(self.temp.name) / "settings.json")
        self.platform = patch.object(c.sys, "platform", "darwin")
        self.config.start(); self.platform.start()
        self.keys = {("deepgram", "legacy"): "existing-secret"}
        self.read = patch.object(c, "_read_key", side_effect=lambda provider, key_id: self.keys.get((provider, key_id), ""))
        self.store = patch.object(c, "_store_key", side_effect=lambda provider, key_id, key: self.keys.__setitem__((provider, key_id), key))
        self.delete = patch.object(c, "_delete_keychain", side_effect=lambda provider, key_id: self.keys.pop((provider, key_id), None))
        self.read.start(); self.store.start(); self.delete.start()

    def tearDown(self):
        self.delete.stop(); self.store.stop(); self.read.stop(); self.platform.stop(); self.config.stop(); self.temp.cleanup()

    def test_legacy_is_preserved_when_adding_and_switching(self):
        c.select("deepgram")
        key_id = c.add_key("deepgram", "团队", "team-secret")
        self.assertEqual(c.active_key_id("deepgram"), "legacy")
        c.select_key("deepgram", key_id)
        self.assertEqual(c.get_key("deepgram"), "team-secret")
        self.assertEqual(c.get_key("deepgram", "legacy"), "existing-secret")
        self.assertNotIn("team-secret", c.CONFIG.read_text())
        c.rename_key("deepgram", key_id, "工作")
        self.assertEqual(c.list_keys("deepgram")[1]["name"], "工作")
        c.delete_named_key("deepgram", key_id)
        self.assertEqual(c.selection(), "deepgram")
        self.assertEqual(c.active_key_id("deepgram"), "legacy")

    def test_keys_separated_by_provider_and_duplicates_rejected(self):
        first = c.add_key("openai", "个人", "secret-a")
        c.add_key("groq", "个人", "secret-b")
        self.assertEqual(c.get_key("openai", first), "secret-a")
        with self.assertRaisesRegex(ValueError, "同名"):
            c.add_key("openai", "个人", "other")
        c.select("openai")
        c.delete_named_key("openai", first)
        self.assertEqual(c.selection(), "local")
        self.assertEqual(c.get_key("groq"), "secret-b")

if __name__ == "__main__": unittest.main()
