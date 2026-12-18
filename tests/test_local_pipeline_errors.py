import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend import app as backend


class LocalPipelineErrorTests(unittest.TestCase):
    def test_reports_pipeline_diagnostic_instead_of_exit_code(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(backend, 'JOB_ROOT', root / 'jobs'):
                store = backend.JobStore()
                audio = root / 'recording.m4a'
                audio.write_bytes(b'audio')
                job = store.create('recording.m4a', audio, root / 'out', 'audio')
                class Process:
                    stdout = iter(['ASR chunk 1/1\n', '未识别到语音文字。录音声音很小。\n'])
                    def wait(self): return 1
                with patch.object(backend, 'store', store), patch.object(backend.subprocess, 'Popen', return_value=Process()):
                    backend.run_pipeline(job['id'], False)
                result = store.get(job['id'])
                self.assertEqual(result['status'], 'failed')
                self.assertEqual(result['error'], '未识别到语音文字。录音声音很小。')


if __name__ == '__main__': unittest.main()
