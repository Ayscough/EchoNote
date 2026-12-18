import json
import os
import tempfile
import tomllib
import unittest
from pathlib import Path
from unittest import mock

from backend import ai_summary


class AISummaryTests(unittest.TestCase):
    def test_build_transcript_text_formats_speakers_and_timestamps(self):
        segments = [
            {"id": 1, "start": 5.2, "end": 12.0, "display_speaker": "林序", "text": "先看内录进度"},
            {"id": 2, "start": 65.0, "end": 72.0, "speaker": "Unknown", "text": "下周发版"},
        ]
        rendered = ai_summary.build_transcript_text(segments)
        self.assertIn("[00:05] 林序: 先看内录进度", rendered)
        self.assertIn("[01:05] 下周发版", rendered)

    def test_extract_and_normalize_fenced_json_and_render_markdown(self):
        raw = """```json
        {
          "overview": "本次会议确认了系统内录与 AI 纪要方案。",
          "key_points": ["免 BlackHole 原生双轨", "支持本地 Ollama"],
          "decisions": ["本周内完成 Release DMG 打包"],
          "action_items": [
            {"task": "测试腾讯会议双轨录音", "owner": "林序", "deadline": "周五"}
          ],
          "topics": [
            {"title": "音频采集架构", "timestamp": "01:20", "summary": "采用 Core Audio Process Tap"}
          ]
        }
        ```"""
        parsed = ai_summary._extract_json_object(raw)
        self.assertIsNotNone(parsed)
        norm = ai_summary.normalize_summary_payload(
            raw_obj=parsed,
            fallback_text=raw,
            template="meeting",
            model="deepseek-chat",
            provider="deepseek",
            task_name="架构评审",
            notes="确认发版范围",
        )
        self.assertEqual(len(norm["action_items"]), 1)
        self.assertEqual(norm["action_items"][0]["id"], "ai-1")
        self.assertFalse(norm["action_items"][0]["done"])
        self.assertIn("# 架构评审 · AI 纪要", norm["markdown"])
        self.assertIn("- [ ] 测试腾讯会议双轨录音（负责人：林序 · 截止：周五）", norm["markdown"])
        self.assertIn("确认发版范围", norm["markdown"])

    def test_fallback_plain_text_never_crashes(self):
        norm = ai_summary.normalize_summary_payload(
            raw_obj=None,
            fallback_text="这是一段普通文本总结。",
            template="brief",
            model="qwen2.5:7b",
            provider="ollama",
            task_name="速记",
        )
        self.assertEqual(norm["overview"], "这是一段普通文本总结。")
        self.assertIn("这是一段普通文本总结。", norm["markdown"])

    def test_ollama_config_and_generate_includes_pre_meeting_notes(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg_path = Path(tmp) / "ai-summary-settings.json"
            with mock.patch.object(ai_summary, "CONFIG_PATH", cfg_path), \
                 mock.patch.object(ai_summary, "_read_dedicated_key", return_value=""), \
                 mock.patch.object(ai_summary.cloud_settings, "get_key", return_value=""):
                cfg = ai_summary.update_config(
                    provider="ollama",
                    base_url="http://127.0.0.1:11434/v1",
                    model="qwen2.5:7b",
                    default_template="meeting",
                )
                self.assertTrue(cfg["configured"])
                self.assertEqual(cfg["provider"], "ollama")

                captured_messages = []

                def fake_chat(**kwargs):
                    captured_messages.extend(kwargs["messages"])
                    return json.dumps(
                        {
                            "overview": "完成同步",
                            "key_points": ["要点一"],
                            "decisions": [],
                            "action_items": [{"task": "跟进打包", "owner": "周明", "deadline": ""}],
                            "topics": [],
                        },
                        ensure_ascii=False,
                    )

                with mock.patch.object(ai_summary, "_chat_completion", side_effect=fake_chat):
                    summary = ai_summary.generate_summary(
                        segments=[{"id": 1, "start": 0, "end": 10, "display_speaker": "周明", "text": "我来跟进打包"}],
                        task_name="发版同步",
                        notes="重点关注 Apple Silicon DMG",
                        template="meeting",
                    )
                self.assertEqual(summary["overview"], "完成同步")
                self.assertEqual(summary["action_items"][0]["owner"], "周明")
                self.assertIn("重点关注 Apple Silicon DMG", captured_messages[-1]["content"])

    def test_native_audio_capability_permissions_main_only(self):
        root = Path(__file__).resolve().parents[1] / "src-tauri"
        main_cap = json.loads((root / "capabilities/recorder-main.json").read_text(encoding="utf-8"))
        rec_cap = json.loads((root / "capabilities/recorder-controls.json").read_text(encoding="utf-8"))
        self.assertIn("allow-native-audio-recorder", main_cap["permissions"])
        self.assertNotIn("allow-native-audio-recorder", rec_cap["permissions"])
        perms = tomllib.loads((root / "permissions/recorder.toml").read_text(encoding="utf-8"))
        native_perm = next(p for p in perms["permission"] if p["identifier"] == "allow-native-audio-recorder")
        self.assertIn("native_list_audio_apps", native_perm["commands"]["allow"])
        self.assertIn("native_recorder_start", native_perm["commands"]["allow"])
        plist = (root / "Info.plist").read_text(encoding="utf-8")
        self.assertIn("NSAudioCaptureUsageDescription", plist)


if __name__ == "__main__":
    unittest.main()
