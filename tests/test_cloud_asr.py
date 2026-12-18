import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from backend.cloud_asr import CloudASRError, deepgram_transcribe, multipart_transcribe, qwen_transcribe


class FakeResponse:
    status = 200
    def read(self, _limit):
        return json.dumps({"metadata": {"duration": 2}, "results": {"utterances": [{"start": .2, "end": 1.5, "transcript": "你好"}]}}).encode()


class FakeConnection:
    def __init__(self, *args, **kwargs): self.headers = {}
    def putrequest(self, *args): pass
    def putheader(self, key, value): self.headers[key] = value
    def endheaders(self): pass
    def send(self, data): pass
    def getresponse(self): return FakeResponse()
    def close(self): pass


class CloudAdapterTests(unittest.TestCase):
    def test_qwen_rejects_workspace_host_escape(self):
        with self.assertRaisesRegex(CloudASRError, "工作空间"):
            qwen_transcribe(Path("missing"), "example", "evil.example.com")

    def test_qwen_request_and_result(self):
        class QwenConnection(FakeConnection):
            def request(self, method, endpoint, body, headers):
                self.payload = json.loads(body)
                assert self.payload["model"] == "qwen-audio-3.1-asr-flash"
                assert self.payload["input"]["messages"][0]["content"][0]["input_audio"]["data"].startswith("data:audio/wav;base64,")
            def getresponse(self):
                class Response:
                    status = 200
                    def read(self, _limit): return '{"output":{"text":"会议测试"}}'.encode()
                return Response()
        def process(command, **kwargs):
            from types import SimpleNamespace
            if command[0] == "ffprobe": return SimpleNamespace(stdout="2.5\n")
            Path(command[-1]).write_bytes(b"wav")
            return SimpleNamespace(stdout="")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "audio.wav"
            path.write_bytes(b"audio")
            with patch("backend.cloud_asr.http.client.HTTPSConnection", QwenConnection), patch("subprocess.run", side_effect=process):
                result = qwen_transcribe(path, "example", "llm-test")
            self.assertEqual(result["segments"][0]["text"], "会议测试")
            self.assertEqual(result["segments"][0]["timestamp_quality"], "chunk")
    def test_openai_text_uses_audio_boundaries_not_fabricated_timestamps(self):
        class OpenAIConnection(FakeConnection):
            def getresponse(self):
                class Response:
                    status = 200
                    def read(self, _limit): return b'{"text":"test transcript"}'
                return Response()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "audio.wav"
            path.write_bytes(b"audio")
            with patch("backend.cloud_asr.http.client.HTTPSConnection", OpenAIConnection), patch("subprocess.run") as probe:
                probe.return_value.stdout = "2.5\n"
                result = multipart_transcribe(path, "example", "openai")
            self.assertEqual(result["segments"][0]["timestamp_quality"], "chunk")
            self.assertEqual(result["segments"][0]["end"], 2.5)
    def test_whisper_endpoint_result_and_timestamps(self):
        class WhisperConnection(FakeConnection):
            def getresponse(self):
                class Response:
                    status = 200
                    def read(self, _limit): return json.dumps({"duration": 2, "segments": [{"start": 0.3, "end": 1.4, "text": "测试"}]}).encode()
                return Response()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "audio.wav"
            path.write_bytes(b"audio")
            with patch("backend.cloud_asr.http.client.HTTPSConnection", WhisperConnection):
                for provider in ("openai", "groq"):
                    result = multipart_transcribe(path, "example", provider)
                    self.assertEqual(result["segments"][0]["start"], .3)
                    self.assertEqual(result["segments"][0]["text"], "测试")

    def test_reject_large_file_before_network_call(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "large.wav"
            with path.open("wb") as stream: stream.truncate(25_000_001)
            with patch("backend.cloud_asr.http.client.HTTPSConnection") as connection:
                with self.assertRaisesRegex(CloudASRError, "25 MB"):
                    multipart_transcribe(path, "example", "openai")
                connection.assert_not_called()
    def test_actual_utterance_timestamps(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "audio.wav"
            path.write_bytes(b"audio")
            with patch("backend.cloud_asr.http.client.HTTPSConnection", FakeConnection):
                result = deepgram_transcribe(path, "example")
            self.assertEqual(result["segments"][0]["start"], .2)
            self.assertEqual(result["segments"][0]["text"], "你好")
            self.assertEqual(result["metadata"]["diarization"]["status"], "not_available")

    def test_rejects_header_injection(self):
        with self.assertRaises(CloudASRError):
            deepgram_transcribe(Path("missing"), "secret\ninjected")

    def test_provider_errors_do_not_expose_response_or_key(self):
        class Unauthorized(FakeConnection):
            def getresponse(self):
                class Response:
                    status = 401
                    def read(self, _limit): return b"secret-key in server response"
                return Response()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "audio.wav"
            path.write_bytes(b"audio")
            with patch("backend.cloud_asr.http.client.HTTPSConnection", Unauthorized):
                with self.assertRaises(CloudASRError) as error:
                    deepgram_transcribe(path, "secret-key")
            self.assertIn("401", str(error.exception))
            self.assertNotIn("secret-key", str(error.exception))

    def test_missing_timestamps_does_not_fabricate_segments(self):
        class MissingUtterances(FakeConnection):
            def getresponse(self):
                class Response:
                    status = 200
                    def read(self, _limit): return b'{"results": {"utterances": []}}'
                return Response()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "audio.wav"
            path.write_bytes(b"audio")
            with patch("backend.cloud_asr.http.client.HTTPSConnection", MissingUtterances):
                with self.assertRaisesRegex(CloudASRError, "时间信息"):
                    deepgram_transcribe(path, "example")

if __name__ == "__main__": unittest.main()
