import json
import tomllib
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1] / "src-tauri"


class RecorderCapabilitiesTests(unittest.TestCase):
    def test_prepare_recorder_is_granted_only_to_main_window(self):
        permissions = tomllib.loads((ROOT / "permissions/recorder.toml").read_text())
        prepare = next(item for item in permissions["permission"] if item["identifier"] == "allow-prepare-recorder")
        self.assertEqual(prepare["commands"]["allow"], ["prepare_recorder"])

        main = json.loads((ROOT / "capabilities/recorder-main.json").read_text())
        recorder = json.loads((ROOT / "capabilities/recorder-controls.json").read_text())
        self.assertEqual(main["windows"], ["main"])
        self.assertIn("allow-prepare-recorder", main["permissions"])
        self.assertNotIn("allow-prepare-recorder", recorder["permissions"])


if __name__ == "__main__":
    unittest.main()
