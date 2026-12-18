import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from backend import ai_summary, ollama_stream, speaker_refine


class SpeakerTests(unittest.TestCase):
    def test_more_than_four_and_punctuation(self):
        tokens = "甲乙丙丁戊己庚辛"
        segment = dict(id="s", text="，".join(tokens) + "。", start=10, end=18)
        turns = [(10 + i, 11 + i, f"Speaker {i + 1}") for i in range(len(tokens))]
        items = [SimpleNamespace(text=t, start_time=i, end_time=i + .9) for i, t in enumerate(tokens)]
        parts = speaker_refine.refine(segment, items, turns)
        self.assertEqual("".join(p["text"] for p in parts), segment["text"])
        self.assertEqual([p["speaker"] for p in parts], [t[2] for t in turns])
        self.assertEqual(len({p["id"] for p in parts}), len(tokens))
        self.assertTrue(all(p["parent_id"] == "s" and p["start"] < p["end"] for p in parts))

    def test_uncertain_overlap_and_unaligned_text(self):
        self.assertEqual(speaker_refine.speaker_at(0, 1, [(0, 1, "A"), (0, 1, "B")]), "Unknown")
        seg = dict(id=0, text="保留原文", start=1, end=5)
        self.assertEqual(speaker_refine.refine(seg, [], []), [seg])

    def test_manual_parent_override_and_child_precedence(self):
        from backend.app import effective_speaker
        part = dict(id="a:word1", parent_id="a", speaker="Speaker 1")
        aliases = {"Speaker 28": "小林"}
        corrections = {"a": "Speaker 28"}
        self.assertEqual(effective_speaker(part, aliases, corrections), ("Speaker 28", "小林"))
        corrections[part["id"]] = "Unknown"
        self.assertEqual(effective_speaker(part, aliases, corrections), ("Unknown", "Unknown"))


class StreamingTests(unittest.TestCase):
    def test_reasoning_hidden_and_exact_rate(self):
        events = []
        result = ollama_stream.consume(map(json.dumps, [
            {"message": {"thinking": "private"}},
            {"message": {"content": "你"}},
            {"message": {"content": "好"}, "done": True, "eval_count": 16, "eval_duration": 2000000000}
        ]), events.append)
        self.assertEqual(result, "你好")
        self.assertEqual("".join(e["delta"] for e in events), result)
        self.assertNotIn("private", str(events))
        self.assertTrue(events[-1]["exact"])
        self.assertEqual(events[-1]["speed"], 8)

    def test_reject_partial_and_split_reasoning(self):
        events = []
        for lines in [
            [dict(message=dict(content="incomplete"))],
            [dict(message=dict(content="<thi")), dict(message=dict(content="nk>private"))],
            [dict(message=dict(content="cutoff"), done=True, done_reason="length")],
        ]:
            with self.assertRaises(ValueError):
                ollama_stream.consume(map(json.dumps, lines), events.append)
        self.assertNotIn("private", str(events))

    def test_thinking_and_progress_on_all_chunks(self):
        config = dict(provider="ollama", model="test", base_url="http://localhost:11434/v1",
                      providers={"ollama": {"requires_key": False}})
        events = []
        with patch.object(ai_summary, "get_public_config", return_value=config), \
             patch.object(ai_summary, "_resolve_api_key", return_value=("", False)), \
             patch.object(ollama_stream, "complete", return_value='{"overview":"完成"}') as complete:
            ai_summary.generate_summary([dict(start=0, text="文" * 32000)], emit=events.append, think=True)
        self.assertEqual(complete.call_count, 3)
        self.assertTrue(all(call.kwargs["think"] for call in complete.call_args_list))
        self.assertEqual([e["stage"] for e in events], ["提炼片段 1/2", "提炼片段 2/2", "整理纪要"])

