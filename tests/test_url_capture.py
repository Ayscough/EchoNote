import atexit
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

_temp = tempfile.TemporaryDirectory()
atexit.register(_temp.cleanup)
os.environ.setdefault("MEETING_WEB_DATA_DIR", str(Path(_temp.name) / "data"))
os.environ.setdefault("MEETING_OUTPUT_ROOT", str(Path(_temp.name) / "exports"))
os.environ.setdefault("MEETING_INPUT_ROOT", str(Path(_temp.name) / "inputs"))

from backend import app as backend


class ShareTextExtractionTests(unittest.TestCase):
    def test_extracts_xhs_shortlink_and_strips_boilerplate(self):
        raw = (
            "57 小明发布了一篇小红书笔记，快来看吧！ 😆 9aBcDeFg12 😆 "
            "http://xhslink.com/a/FooBarBaz 复制本条信息，打开【小红书】App查看精彩内容！"
        )
        url, title = backend.extract_share_url_and_title(raw)
        self.assertEqual(url, "http://xhslink.com/a/FooBarBaz")
        self.assertEqual(title, "")

    def test_preserves_xsec_token_and_extracts_real_title(self):
        raw = (
            "78 今天教你一个高效工作流 😆 9aBcDeFg12 😆 "
            "https://www.xiaohongshu.com/discovery/item/66a1b2c3?xsec_token=AB123-xyz_=&xsec_source=app_share "
            "复制本条信息，打开【小红书】App查看精彩内容！"
        )
        url, title = backend.extract_share_url_and_title(raw)
        self.assertEqual(
            url,
            "https://www.xiaohongshu.com/discovery/item/66a1b2c3?xsec_token=AB123-xyz_=&xsec_source=app_share",
        )
        self.assertEqual(title, "今天教你一个高效工作流")

    def test_preserves_trailing_equals_in_xsec_token_and_strips_wrapper_parens(self):
        raw = "(https://www.xiaohongshu.com/explore/66a1b2c3?xsec_token=ABcDeF123=)"
        url, title = backend.extract_share_url_and_title(raw)
        self.assertEqual(url, "https://www.xiaohongshu.com/explore/66a1b2c3?xsec_token=ABcDeF123=")
        self.assertEqual(title, "")

    def test_extracts_bilibili_share_text_title(self):
        raw = "【Mac效率技巧】https://b23.tv/abc1234"
        url, title = backend.extract_share_url_and_title(raw)
        self.assertEqual(url, "https://b23.tv/abc1234")
        self.assertEqual(title, "Mac效率技巧")

    def test_rejects_missing_or_credentialed_urls(self):
        with self.assertRaises(HTTPException) as ctx1:
            backend.extract_share_url_and_title("这里没有任何链接")
        self.assertEqual(ctx1.exception.status_code, 422)

        with self.assertRaises(HTTPException) as ctx2:
            backend.extract_share_url_and_title("https://user:secret@example.com/video.mp4")
        self.assertEqual(ctx2.exception.status_code, 422)


class ShareURLJobTests(unittest.TestCase):
    def test_create_url_job_accepts_xhs_share_text_and_respects_custom_name(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(backend, "JOB_ROOT", root / "jobs"), \
                 patch.object(backend, "UPLOAD_ROOT", root / "uploads"), \
                 patch.object(backend, "OUTPUT_ROOT", root / "outputs"):
                store = backend.JobStore()
                with patch.object(backend, "store", store), patch.object(backend.threading, "Thread") as thread_cls:
                    payload = backend.BilibiliURLPayload(
                        url="78 访谈剪辑方法 😆 ab12CD34 😆 http://xhslink.com/a/Demo123 复制本条信息，打开【小红书】App查看精彩内容！"
                    )
                    created = backend.create_bilibili_job(payload)
                    self.assertEqual(created["source_url"], "http://xhslink.com/a/Demo123")
                    self.assertEqual(created["task_name"], "访谈剪辑方法")
                    thread_cls.return_value.start.assert_called_once()

                    custom = backend.create_bilibili_job(
                        backend.BilibiliURLPayload(
                            url="https://www.xiaohongshu.com/explore/123?xsec_token=xyz=",
                            task_name="自定义名称",
                        )
                    )
                    self.assertEqual(custom["task_name"], "自定义名称")

    def test_xhs_403_error_guides_to_native_system_capture(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(backend, "JOB_ROOT", root / "jobs"), \
                 patch.object(backend, "UPLOAD_ROOT", root / "uploads"), \
                 patch.object(backend, "OUTPUT_ROOT", root / "outputs"):
                store = backend.JobStore()
                job = store.create("link.m4a", root / "pending.m4a", root / "out", "video", task_name="小红书测试")
                store.update(job["id"], source_url="http://xhslink.com/a/Demo123")

                class FakeProc:
                    stdout = iter(["ERROR: [XiaoHongShu] Demo123: HTTP Error 403: Forbidden\n"])
                    def wait(self):
                        return 1

                with patch.object(backend, "store", store), patch.object(backend.subprocess, "Popen", return_value=FakeProc()):
                    backend.download_bilibili_job(job["id"])

                updated = store.get(job["id"])
                self.assertEqual(updated["status"], "failed")
                self.assertIn("系统声音", updated["error"])
                self.assertIn("Cookie", updated["error"])


if __name__ == "__main__":
    unittest.main()
