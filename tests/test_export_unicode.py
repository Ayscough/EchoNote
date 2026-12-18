import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import unquote

from backend import app


class ExportTest(unittest.TestCase):
    def test_summary_unicode_and_body(self):
        job = {"task_name": "测试 📝 100% #1"}
        with patch.object(app.store, "get", return_value=job), patch.object(
            app, "load_summary", return_value={"markdown": "# 纪要\n原文"}
        ):
            response = app.download_job("demo", "summary")
        header = response.headers["content-disposition"]
        self.assertTrue(header.isascii())
        self.assertEqual(unquote(header), "attachment; filename*=UTF-8''测试 📝 100% #1_纪要.md")
        self.assertEqual(response.body.decode(), "# 纪要\n原文")

    def test_header_controls(self):
        response = app.content_response("text", "text/plain", "x\r\ny.txt")
        self.assertIn("%0D%0A", response.headers["content-disposition"])

    def test_exclusive_download(self):
        from unittest.mock import mock_open
        stream = mock_open()
        with patch.object(Path, "open", side_effect=[FileExistsError(), stream()]) as op:
            target = app.save_download(Path("downloads"), "原文", "中文.md")
        self.assertEqual(target.name, "中文 (1).md")
        op.assert_called_with("xb")
        stream().write.assert_called_once_with("原文".encode())

    def test_reject_path(self):
        with self.assertRaises(ValueError):
            app.save_download(Path("downloads"), "x", "../x.md")

