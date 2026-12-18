import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from starlette.requests import Request
from starlette.responses import Response

_temp = tempfile.TemporaryDirectory()
os.environ["MEETING_WEB_DATA_DIR"] = str(Path(_temp.name) / "data")
os.environ["MEETING_OUTPUT_ROOT"] = str(Path(_temp.name) / "exports")
os.environ["MEETING_INPUT_ROOT"] = str(Path(_temp.name) / "inputs")
from backend import app as backend
backend.DATA_ROOT = Path(_temp.name) / "data"
backend.JOB_ROOT = backend.DATA_ROOT / "jobs"
backend.UPLOAD_ROOT = backend.DATA_ROOT / "uploads"
backend.OUTPUT_ROOT = backend.DATA_ROOT / "outputs"
backend.EXTERNAL_OUTPUT_ROOT = (Path(_temp.name) / "exports").resolve()
backend.store = backend.JobStore()


class CloudWorkflowTests(unittest.TestCase):
    def test_cloud_result_is_available_to_existing_pipeline(self):
        audio = Path(_temp.name) / "sample.wav"
        audio.write_bytes(b"test")
        output = Path(_temp.name) / "task-output"
        job = backend.store.create("sample.wav", audio, output, "audio")
        backend.store.update(job["id"], asr_provider="deepgram", status="running")
        result = {"metadata": {"source_file": str(audio), "source_stem": "sample", "duration_seconds": 1, "language": "auto", "asr_model": "Deepgram Nova-3", "diarization": {"status": "not_available"}}, "segments": [{"id": "seg_00001", "start": 0, "end": 1, "speaker": "Unknown", "speaker_confidence": 0, "text": "测试", "timestamp_quality": "utterance", "alignment_units": []}]}
        with patch.object(backend.cloud_settings, "get_key", return_value="test-key"), patch.object(backend.cloud_asr, "deepgram_transcribe", return_value=result):
            backend.run_pipeline(job["id"], False)
        updated = backend.store.get(job["id"])
        self.assertEqual(updated["status"], "completed")
        self.assertEqual(backend.read_json(backend.canonical_path(updated))["segments"][0]["text"], "测试")
        self.assertTrue(backend.check_path(updated).exists())
        self.assertNotIn("test-key", str(updated))
        backend.materialize_job_exports(updated)
        self.assertTrue(any((backend.EXTERNAL_OUTPUT_ROOT / job["id"]).glob("*.md")), str(updated.get("logs")))


class OriginTests(unittest.IsolatedAsyncioTestCase):
    async def test_cross_origin_mutation_is_rejected(self):
        scope = {"type": "http", "method": "POST", "path": "/api/jobs/123/start", "headers": [(b"host", b"127.0.0.1:8000"), (b"origin", b"https://untrusted.example")]}
        async def next_handler(_request):
            return Response(status_code=204)
        response = await backend.reject_cross_site_mutations(Request(scope), next_handler)
        self.assertEqual(response.status_code, 403)

    async def test_untrusted_host_is_rejected(self):
        scope = {"type": "http", "method": "GET", "path": "/api/cloud-asr", "headers": [(b"host", b"untrusted.example:8000")]}
        async def next_handler(_request):
            return Response(status_code=204)
        response = await backend.reject_cross_site_mutations(Request(scope), next_handler)
        self.assertEqual(response.status_code, 403)

    def test_failed_provider_does_not_mark_job_completed(self):
        audio = Path(_temp.name) / "failed.wav"
        audio.write_bytes(b"test")
        job = backend.store.create("failed.wav", audio, Path(_temp.name) / "failure", "audio")
        backend.store.update(job["id"], asr_provider="deepgram", status="running")
        with patch.object(backend.cloud_settings, "get_key", return_value="test-key"), patch.object(backend.cloud_asr, "deepgram_transcribe", side_effect=backend.cloud_asr.CloudASRError("连接失败")):
            backend.run_pipeline(job["id"], False)
        updated = backend.store.get(job["id"])
        self.assertEqual(updated["status"], "failed")
        self.assertIn("连接失败", updated["error"])
        self.assertNotIn("test-key", str(updated))

if __name__ == "__main__": unittest.main()
