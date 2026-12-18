import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from backend import model_manager as m


class CustomModelTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.original = dict(m.CATALOG)
        self.registry = patch.object(m, 'CUSTOM_CONFIG', self.root / 'custom.json')
        self.model_root = patch.object(m, 'MODEL_ROOT', self.root / 'models')
        self.config = patch.object(m, 'CONFIG', self.root / 'selected.json')
        self.registry.start(); self.model_root.start(); self.config.start()

    def tearDown(self):
        m.CATALOG.clear(); m.CATALOG.update(self.original)
        m._verified.clear()
        self.config.stop(); self.model_root.stop(); self.registry.stop(); self.temp.cleanup()

    def folder(self, kind='qwen3_asr'):
        path = self.root / 'weights'; path.mkdir(exist_ok=True)
        (path / 'config.json').write_text(json.dumps({'model_type': kind}))
        (path / 'model.safetensors').write_bytes(b'dummy')
        return path

    def test_register_local_and_require_real_verification(self):
        path = self.folder()
        model_id = m.add_model('我的模型', 'local', str(path))
        self.assertEqual(m.model_path(model_id), path.resolve())
        self.assertEqual(m.CATALOG[model_id]['source'], 'local')
        with self.assertRaisesRegex(ValueError, '先验证'):
            m.select_model(model_id)
        self.assertTrue(path.exists())
        del m.CATALOG[model_id]
        m._load_custom()
        self.assertEqual(m.model_path(model_id), path.resolve())

    def test_reject_incompatible_and_incomplete_models(self):
        path = self.folder('llama')
        with self.assertRaisesRegex(ValueError, 'Qwen3-ASR'):
            m.add_model('错误模型', 'local', str(path))
        self.folder('qwen3_asr')
        (path / 'model.safetensors').unlink()
        with self.assertRaisesRegex(ValueError, '权重'):
            m.add_model('未完成', 'local', str(path))

    def test_huggingface_id_is_validated_and_scoped(self):
        for value in ('https://evil.example/a', '../secret', 'org/../../file', '--help'):
            with self.assertRaises(ValueError): m.add_model('bad', 'huggingface', value)
        model_id = m.add_model('Qwen', 'huggingface', 'mlx-community/Qwen3-ASR-1.7B-bf16')
        self.assertEqual(m.model_path(model_id), self.root / 'models' / model_id)
        self.assertFalse(m.check_files(model_id)[0])

if __name__ == '__main__': unittest.main()
