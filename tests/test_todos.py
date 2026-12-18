from datetime import date
from unittest import TestCase
from unittest.mock import patch

from backend import app, todos


class TodoTests(TestCase):
    def setUp(self):
        self.job = {"id": "meeting1", "task_name": "2026-12-15 工作例会",
                    "created_at": "2026-12-20T10:00:00Z"}
        self.item = dict(id="ai-1", task="发版", owner="小李", deadline="明天", done=False)

    def test_anchor_not_generation_time(self):
        row = todos.project([self.item], self.job)[0]
        self.assertEqual(row["due"], "2026-12-16")
        self.assertEqual(row["deadline"], "明天")

    def test_dates(self):
        anchor = date(2026, 12, 31)
        for label, expected in [("2027年1月8日", "2027-01-08"), ("下周一", "2027-01-04"),
                                ("1月1日", "2027-01-01"), ("今天", "2026-12-31"),
                                ("明天", "2027-01-01"), ("周五", "2027-01-01"),
                                ("2026-02-29", ""), ("近期", ""), ("周三或周五", "")]:
            with self.subTest(label=label):
                self.assertEqual(todos.resolve(label, anchor), expected)
        self.assertEqual(todos.resolve("明天", None), "")

    def test_manual_edit_and_conflicts(self):
        items = []
        todos.edit(items, todos.Change(task=" 测试 "))
        self.assertEqual(items[0]["task"], "测试")
        args = dict(id=items[0]["id"], version=todos.project(items)[0]["version"])
        todos.edit(items, todos.Change(**args, done=True, deadline="2027-02-10"))
        self.assertTrue(items[0]["done"])
        with self.assertRaises(ValueError):
            todos.edit(items, todos.Change(**args, remove=True))
        args["version"] = todos.project(items)[0]["version"]
        todos.edit(items, todos.Change(**args, remove=True))
        self.assertFalse(items)

    def test_reordered_generation_keeps_edits(self):
        items = [dict(self.item)]
        todos.edit(items, todos.Change(job_id="meeting1", id="ai-1", task="新版发版",
                                      version=todos.project(items)[0]["version"], done=True))
        result = todos.reconcile(items, [dict(self.item, task="另一件事"), dict(self.item)])
        self.assertEqual(len(result), 2)
        self.assertEqual({x["task"]: x["done"] for x in result}, {"新版发版": True, "另一件事": False})
        self.assertEqual(len(todos.reconcile(items, [])), 1)
        self.assertEqual(len({x["id"] for x in result}), 2)

    def test_sync_to_markdown(self):
        summary = dict(action_items=[self.item])
        body = todos.Change(job_id=self.job["id"], id=self.item["id"], done=True,
                            version=todos.project([self.item])[0]["version"])
        with patch.object(app.store, "get", return_value=self.job), \
             patch.object(app, "load_summary", return_value=summary), \
             patch.object(app, "save_summary") as save:
            request = app.Request({"type": "http", "headers": [(b"x-echonote", b"todos")]})
            result = app.change_todo(request, body)
        self.assertIn("- [x] 发版", result["summary"]["markdown"])
        save.assert_called_once()

    def test_review_is_explicit_and_survives_regeneration(self):
        items = [dict(self.item)]
        def change(**patch):
            row = todos.project(items, self.job)[0]
            todos.edit(items, todos.Change(job_id=self.job["id"], id=row["id"],
                                           version=row["version"], **patch))
        change(done=True)
        self.assertEqual(todos.project(items, self.job)[0]["todo_state"], "pending")
        change(done=False, todo_state="accepted", planned_for="2026-12-15")
        items = todos.reconcile(items, [dict(self.item, task="新事项", todo_state="accepted"), self.item])
        chosen, new = todos.project(items, self.job)
        self.assertEqual((chosen["todo_state"], chosen["planned_for"], chosen["due"]),
                         ("accepted", "2026-12-15", "2026-12-16"))
        self.assertEqual(new["todo_state"], "pending")
        change(todo_state="dismissed")
        self.assertNotIn("planned_for", items[0])
        self.assertEqual(todos.reconcile(items, [self.item])[0]["todo_state"], "dismissed")
        change(todo_state="accepted")
        self.assertEqual(items[0]["deadline"], "明天")
        with self.assertRaises(ValueError):
            change(planned_for="2026-02-30")

    def test_list_separates_actions_and_manual_todos(self):
        rows = todos.project([self.item]) + todos.project([self.item], self.job)
        with patch.object(app, "_todo_data", return_value={}), patch.object(app, "_todo_rows", return_value=rows):
            result = app.list_todos()
        self.assertEqual(result["items"], rows[:1])
        self.assertEqual(result["meeting_actions"], rows[1:])
        with patch.object(todos.subprocess, "run") as run:
            self.assertFalse(todos.remind(rows[1:], "2026-12-16"))
            run.assert_not_called()

    def test_review_leaves_markdown_untouched(self):
        job = dict(self.job, output_dir="/test")
        summary = dict(action_items=[self.item], markdown="原始正文")
        body = todos.Change(job_id=job["id"], id=self.item["id"], todo_state="accepted",
                            version=todos.project([self.item])[0]["version"])
        with patch.object(app.store, "get", return_value=job), \
             patch.object(app, "load_summary", return_value=summary), \
             patch.object(app, "save_summary") as export, patch.object(app, "write_json") as save:
            request = app.Request({"type": "http", "headers": [(b"x-echonote", b"todos")]})
            result = app.change_todo(request, body)
        self.assertEqual(result["summary"]["markdown"], "原始正文")
        self.assertEqual(result["summary"]["action_items"][0]["todo_state"], "accepted")
        save.assert_called_once_with(app.summary_paths(job)[0], summary)
        export.assert_not_called()

    def test_summary_edits_preserve_review(self):
        summary = dict(action_items=[dict(self.item, todo_state="accepted", planned_for="2026-12-15")])
        with patch.object(app.store, "get", return_value=self.job), \
             patch.object(app, "load_summary", return_value=summary), patch.object(app, "save_summary"):
            app.update_job_summary(self.job["id"], app.AISummaryUpdatePayload(
                action_items=[self.item, dict(self.item, id="ai-2", todo_state="accepted")]))
        first, second = summary["action_items"]
        self.assertEqual(first["todo_state"], "accepted")
        self.assertEqual(first["planned_for"], "2026-12-15")
        self.assertNotIn("todo_state", second)

    def test_notification_counts_only(self):
        rows = todos.project([dict(self.item, todo_state="accepted")], self.job)
        with patch.object(todos.subprocess, "run") as run:
            self.assertFalse(todos.remind(rows, "2026-12-15"))
            self.assertTrue(todos.remind(rows, "2026-12-16"))
            run.assert_called_once()
            script = run.call_args.args[0][-1]
            self.assertIn("今日截止 1 项", script)
            self.assertNotIn("发版", script)


    def test_one_reminder_per_day_after_nine(self):
        from datetime import datetime
        request = app.Request({"type": "http", "headers": [(b"x-echonote", b"todos")]})
        data = {"manual": [], "reminders": True}
        with patch.object(app, "_todo_data", return_value=data), \
             patch.object(app, "_todo_rows", return_value=[]), \
             patch.object(app, "write_json"), patch.object(app.sys, "platform", "darwin"), \
             patch.object(app, "datetime") as clock, patch.object(todos, "remind", return_value=True) as send:
            clock.now.return_value = datetime(2026, 12, 16, 8, 59)
            app.todo_reminders(request)
            send.assert_not_called()
            clock.now.return_value = datetime(2026, 12, 16, 9)
            app.todo_reminders(request)
            app.todo_reminders(request)
            send.assert_called_once()
            app.todo_reminders(request, False)
            clock.now.return_value = datetime(2026, 12, 17, 10)
            app.todo_reminders(request)
            send.assert_called_once()
