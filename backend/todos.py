"""Local task projection. Meeting actions stay in their original summaries."""
from datetime import date, datetime, timedelta
import hashlib
import json
import re
import subprocess
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, Field

_DATE = r"(\d{4})[-年/.](\d{1,2})[-月/.](\d{1,2})日?"


def meeting_day(job):
    # Imported recordings may be older than the import date.
    for label in ("task_name", "audio_filename"):
        match = re.search(r"(?<!\d)" + _DATE + r"(?!\d)", job.get(label) or "")
        if match:
            try:
                return date(*map(int, match.groups()))
            except ValueError:
                pass
    try:
        return datetime.fromisoformat(job["created_at"]).astimezone().date()
    except (KeyError, TypeError, ValueError):
        return None


def resolve(deadline, anchor):
    """Only normalize an unambiguous single day. Keep original words for review."""
    text = re.sub(r"\s+", "", deadline or "")
    try:
        absolute = re.fullmatch(_DATE, text)
        if absolute:
            return date(*map(int, absolute.groups())).isoformat()
        if not anchor:
            return ""
        relative = {"今天": 0, "今日": 0, "明天": 1, "明日": 1, "后天": 2}
        if text in relative:
            return (anchor + timedelta(days=relative[text])).isoformat()
        weekday = re.fullmatch(r"(本|这|下|下下)?(?:周|星期|礼拜)([一二三四五六日天])", text)
        if weekday:
            week, day = weekday.groups()
            offset = "一二三四五六日".index(day.replace("天", "日")) - anchor.weekday()
            if not week and offset < 0:
                offset += 7
            return (anchor + timedelta(days=offset + 7 * (week or "").count("下"))).isoformat()
        md = re.fullmatch(r"(\d{1,2})月(\d{1,2})日?", text)
        if md:
            month, day = map(int, md.groups())
            return date(anchor.year + (anchor.month == 12 and month == 1), month, day).isoformat()
    except (ValueError, OverflowError):
        pass
    return ""


def project(items, job=None):
    anchor = meeting_day(job) if job else None
    rows = []
    for item in items:
        if not isinstance(item, dict) or not item.get("task") or not item.get("id"):
            continue
        version = hashlib.sha256(json.dumps(item, sort_keys=True).encode()).hexdigest()
        rows.append(dict(id=item["id"], task=item["task"], owner=item.get("owner", ""),
                         deadline=item.get("deadline", ""), done=bool(item.get("done")),
                         todo_state=item.get("todo_state", "pending") if job else "accepted",
                         planned_for=item.get("planned_for", ""),
                         due=resolve(item.get("deadline"), anchor),
                         job_id=job["id"] if job else "", source=(job.get("task_name") or job.get("audio_filename") or "未命名会议") if job else "",
                         anchor=anchor.isoformat() if anchor else "", version=version))
    return rows


class Change(BaseModel):
    job_id: str = ""
    id: str = ""
    version: str = ""
    task: str | None = Field(None, max_length=4000)
    owner: str | None = Field(None, max_length=1000)
    deadline: str | None = Field(None, max_length=500)
    done: bool | None = None
    todo_state: Literal["accepted", "dismissed", "pending"] | None = None
    planned_for: str | None = Field(None, max_length=10)
    remove: bool = False


def edit(items, change):
    if change.planned_for and resolve(change.planned_for, None) != change.planned_for:
        raise ValueError("计划日期无效")
    if change.todo_state and not change.job_id:
        raise ValueError("只有会议事项需要确认")
    if not change.id:
        if change.job_id or change.remove or not (change.task or "").strip():
            raise ValueError("请输入待办内容")
        item = dict(id=uuid4().hex, owner="", deadline="", done=False)
        items.append(item)
    else:
        matches = [i for i, item in enumerate(items) if isinstance(item, dict)
                   and item.get("id") == change.id and item.get("task")
                   and project([item])[0]["version"] == change.version]
        if len(matches) != 1:
            raise ValueError("待办已变更，请刷新后重试")
        item = items[matches[0]]
        if change.remove:
            items.pop(matches[0])
            return
        if change.job_id:
            item.setdefault("original_action", [item["task"], item.get("owner", "")])
    if change.todo_state:
        item["todo_state"] = change.todo_state
    if change.planned_for is not None:
        item["planned_for"] = change.planned_for
    if change.job_id and item.get("todo_state") != "accepted":
        item.pop("planned_for", None)
    for key in ("task", "owner", "deadline", "done"):
        value = getattr(change, key)
        if value is not None:
            item[key] = value.strip() if isinstance(value, str) else value
    if not item["task"]:
        raise ValueError("待办内容不能为空")


def reconcile(previous, incoming):
    """Generated ai-N IDs may move across runs. Match by task and owner instead."""
    # A generator cannot opt a task in, even if it echoes previous metadata.
    pending = [{k: v for k, v in action.items()
                if k not in ("todo_state", "planned_for", "original_action")}
               for action in incoming]
    result = []
    for old in previous:
        original = old.get("original_action", [old["task"], old.get("owner", "")])
        found = next((i for i, new in enumerate(pending)
                      if [new["task"], new.get("owner", "")] == original), None)
        if found is not None:
            new = pending.pop(found)
            new["done"] = old.get("done", False)
            result.append(dict(old) if "original_action" in old or "todo_state" in old else new)
        elif old.get("done") or "original_action" in old or old.get("todo_state") == "accepted":
            result.append(dict(old))
    result.extend(pending)
    for item in result:
        item["id"] = uuid4().hex
    return result


def remind(rows, today):
    due = [row["due"] for row in rows if row["todo_state"] == "accepted" and not row["done"] and row["due"]]
    late = sum(day < today for day in due)
    now = due.count(today)
    if not late and not now:
        return False
    # Only aggregate numbers enter the notification, never meeting content.
    script = f'display notification "今日截止 {now} 项，已逾期 {late} 项" with title "EchoNote · 待办"'
    subprocess.run(["/usr/bin/osascript", "-e", script], check=True, timeout=6, capture_output=True)
    return True
