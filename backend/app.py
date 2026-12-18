from __future__ import annotations

import copy
import hashlib
import queue
from collections import deque
import json
import mimetypes
import os
import re
import signal
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, quote, unquote, urlparse

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse, JSONResponse
from pydantic import BaseModel, Field
from backend.platform_support import DATA_ROOT, OUTPUT_ROOT as PLATFORM_OUTPUT_ROOT, INPUT_ROOT as PLATFORM_INPUT_ROOT, native_path, open_path
from backend import todos, model_manager, cloud_settings, cloud_asr, ai_summary, chatgpt_login, ollama_local


PROJECT_ROOT = Path(__file__).resolve().parents[1]
FROZEN = bool(getattr(sys, "frozen", False))
PIPELINE = PROJECT_ROOT / "transcribe_meeting.py"
MAC_PIPELINE = PROJECT_ROOT / "backend" / "macos_asr.py"
UPLOAD_ROOT = DATA_ROOT / "uploads"
OUTPUT_ROOT = DATA_ROOT / "outputs"
JOB_ROOT = DATA_ROOT / "jobs"
RECORDINGS_DIR = Path(
    os.environ.get("ECHONOTE_RECORDINGS_DIR") or str(Path(tempfile.gettempdir()) / "echonote-recordings")
).expanduser().resolve()
EXTERNAL_OUTPUT_ROOT = PLATFORM_OUTPUT_ROOT
EXTERNAL_INPUT_ROOT = PLATFORM_INPUT_ROOT
PROJECTS_PATH = DATA_ROOT / "projects.json"
PREFERENCES_PATH = DATA_ROOT / "ui-preferences.json"
GROUPED_OUTPUT_ROOT = EXTERNAL_OUTPUT_ROOT / "groups"
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"

ALLOWED_MEDIA_EXTENSIONS = {
    ".m4a", ".mp3", ".wav", ".flac", ".aac", ".ogg", ".opus", ".wma",
    ".aiff", ".aif", ".alac", ".amr", ".caf",
    ".mov", ".mp4", ".mkv", ".avi", ".webm", ".flv", ".m4v", ".wmv",
    ".mpeg", ".mpg", ".3gp", ".ts", ".mts", ".m2ts",
}
VIDEO_EXTENSIONS = {
    ".mov", ".mp4", ".mkv", ".avi", ".webm", ".flv", ".m4v", ".wmv",
    ".mpeg", ".mpg", ".3gp", ".ts", ".mts", ".m2ts",
}
STAGE_NAMES = ("preprocessing", "asr", "alignment", "diarization", "merge", "export")
STAGE_LABELS = {
    "preprocessing": "Preprocessing",
    "asr": "ASR",
    "alignment": "Alignment",
    "diarization": "Diarization",
    "merge": "Merge",
    "export": "Export",
}
ASR_LOG_RE = re.compile(r"ASR chunk\s+(\d+)/(\d+)")
ALIGNMENT_LOG_RE = re.compile(r"alignment chunk\s+(\d+)/(\d+)")
DOWNLOAD_PROGRESS_RE = re.compile(r"\[download\]\s+(\d+(?:\.\d+)?)%")
SPEAKER_RE = re.compile(r"^(?:Speaker \d+|Unknown)$")
BILIBILI_HOSTS = {
    "bilibili.com",
    "www.bilibili.com",
    "m.bilibili.com",
    "space.bilibili.com",
    "b23.tv",
    "www.b23.tv",
}
XHS_HOSTS = {
    "xiaohongshu.com",
    "www.xiaohongshu.com",
    "xhslink.com",
    "www.xhslink.com",
    "rednote.com",
    "www.rednote.com",
}
SHARE_URL_RE = re.compile(r"https?://[^\s<>\"'「」【】（）《》，。！？；：\u4e00-\u9fff]+")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def read_json(path: Path, default: Any = None) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(path)


def clean_filename(name: str, fallback: str = "meeting") -> str:
    base = Path(name or fallback).name
    base = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("._")
    return base or fallback


def clean_task_name(name: str | None, fallback: str = "meeting") -> str:
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", str(name or ""))
    value = re.sub(r"\s+", " ", value).strip(" .")
    return value[:80] or fallback


def initial_stages() -> dict[str, dict[str, Any]]:
    return {
        name: {"name": name, "label": STAGE_LABELS[name], "status": "pending", "progress": 0.0, "message": ""}
        for name in STAGE_NAMES
    }


class AliasPayload(BaseModel):
    aliases: dict[str, str] = Field(default_factory=dict)


class CorrectionPayload(BaseModel):
    aliases: dict[str, str] | None = None
    corrections: dict[str, str] = Field(default_factory=dict)


class BilibiliURLPayload(BaseModel):
    url: str
    task_name: str | None = None


class BilibiliCollectionPayload(BaseModel):
    url: str
    task_name: str | None = None


class ArchivePayload(BaseModel):
    name: str
    job_ids: list[str] = Field(default_factory=list)


class ProjectPayload(BaseModel):
    name: str


class ProjectAssignmentPayload(BaseModel):
    project_id: str | None = None


class BulkProjectAssignmentPayload(BaseModel):
    job_ids: list[str] = Field(default_factory=list)
    project_id: str | None = None


class TaskNamePayload(BaseModel):
    name: str


class LocalRecordingPayload(BaseModel):
    filename: str
    task_name: str | None = None
    notes: str | None = None
    capture_mode: str | None = None


class JobNotesPayload(BaseModel):
    notes: str = ""


class AISummaryConfigPayload(BaseModel):
    reasoning_effort: str | None = Field(None, max_length=16)
    provider: str
    base_url: str | None = None
    model: str | None = None
    api_key: str | None = None
    clear_api_key: bool = False
    default_template: str | None = None


class AISummaryGeneratePayload(BaseModel):
    reasoning_effort: str | None = Field(None, max_length=16)
    think: bool = False
    template: str | None = None
    notes: str | None = None


class AISummaryUpdatePayload(BaseModel):
    overview: str | None = None
    key_points: list[str] | None = None
    decisions: list[str] | None = None
    action_items: list[dict[str, Any]] | None = None
    topics: list[dict[str, str]] | None = None


class JobStore:
    def __init__(self) -> None:
        DATA_ROOT.mkdir(parents=True, exist_ok=True)
        UPLOAD_ROOT.mkdir(parents=True, exist_ok=True)
        OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
        JOB_ROOT.mkdir(parents=True, exist_ok=True)
        self.condition = threading.Condition(threading.RLock())
        self.jobs: dict[str, dict[str, Any]] = {}
        self._load()

    def _path(self, job_id: str) -> Path:
        return JOB_ROOT / f"{job_id}.json"

    def _load(self) -> None:
        for path in JOB_ROOT.glob("*.json"):
            data = read_json(path)
            if not isinstance(data, dict) or "id" not in data:
                continue
            if data.get("status") == "running":
                data["status"] = "interrupted"
                data["error"] = "后端重启时任务未完成，可使用 resume 重新启动。"
            data.setdefault("events", [])
            data.setdefault("logs", [])
            data.setdefault("stages", initial_stages())
            data.setdefault("media_kind", "audio")
            data.setdefault("job_type", "job")
            data.setdefault("collection_id", None)
            data.setdefault("project_id", None)
            data.setdefault("collection_index", None)
            data.setdefault("collection_total", None)
            data.setdefault("task_name_custom", False)
            data.setdefault("collection_folder_name", None)
            data.setdefault("source_url", None)
            data.setdefault("source_deleted", False)
            data.setdefault("cleanup_source", False)
            data.setdefault("notes", "")
            data.setdefault("capture_mode", "mic")
            default_name = clean_task_name(Path(str(data.get("audio_filename", "meeting"))).stem)
            data.setdefault("task_name", default_name)
            data.setdefault("export_stem", clean_task_name(str(data.get("task_name", default_name)), default_name))
            self.jobs[str(data["id"])] = data

    def _save_locked(self, job: dict[str, Any]) -> None:
        write_json(self._path(str(job["id"])), job)

    def exists(self, job_id: str) -> bool:
        with self.condition:
            return job_id in self.jobs

    def get(self, job_id: str) -> dict[str, Any]:
        with self.condition:
            job = self.jobs.get(job_id)
            if job is None:
                raise KeyError(job_id)
            return copy.deepcopy(job)

    def delete(self, job_id: str) -> dict[str, Any]:
        with self.condition:
            job = self.jobs.pop(job_id, None)
            if job is None:
                raise KeyError(job_id)
            self._path(job_id).unlink(missing_ok=True)
            self.condition.notify_all()
            return copy.deepcopy(job)

    def create(
        self,
        filename: str,
        audio_path: Path,
        output_dir: Path,
        media_kind: str,
        task_name: str | None = None,
        notes: str | None = None,
        capture_mode: str | None = None,
    ) -> dict[str, Any]:
        job_id = uuid.uuid4().hex[:12]
        default_name = clean_task_name(task_name, clean_task_name(Path(filename).stem))
        mode = capture_mode if capture_mode in {"mic", "system", "dual"} else "mic"
        job = {
            "id": job_id,
            "audio_filename": filename,
            "task_name": default_name,
            "export_stem": default_name,
            "media_kind": media_kind,
            "job_type": "job",
            "collection_id": None,
            "project_id": None,
            "collection_index": None,
            "collection_total": None,
            "task_name_custom": False,
            "collection_folder_name": None,
            "audio_path": str(audio_path),
            "output_dir": str(output_dir),
            "status": "uploaded",
            "error": None,
            "created_at": now_iso(),
            "started_at": None,
            "finished_at": None,
            "resume": True,
            "source_url": None,
            "source_deleted": False,
            "cleanup_source": False,
            "notes": (notes or "").strip()[:12000],
            "capture_mode": mode,
            "stages": initial_stages(),
            "logs": [],
            "events": [],
            "next_event": 1,
        }
        with self.condition:
            self.jobs[job_id] = job
            self._save_locked(job)
            self.condition.notify_all()
        return copy.deepcopy(job)

    def update(self, job_id: str, **fields: Any) -> dict[str, Any]:
        with self.condition:
            job = self.jobs[job_id]
            job.update(fields)
            self._save_locked(job)
            self.condition.notify_all()
            return copy.deepcopy(job)

    def emit(self, job_id: str, message: str, kind: str = "log", stage: str | None = None, progress: float | None = None) -> None:
        with self.condition:
            job = self.jobs[job_id]
            event = {
                "seq": int(job.get("next_event", 1)),
                "time": now_iso(),
                "kind": kind,
                "message": message,
            }
            if stage:
                event["stage"] = stage
            if progress is not None:
                event["progress"] = round(max(0.0, min(1.0, progress)), 4)
            job["next_event"] = event["seq"] + 1
            job.setdefault("events", []).append(event)
            job["events"] = job["events"][-500:]
            if kind == "log":
                job.setdefault("logs", []).append(message)
                job["logs"] = job["logs"][-500:]
            self._save_locked(job)
            self.condition.notify_all()

    def stage(self, job_id: str, name: str, status: str, progress: float | None = None, message: str = "") -> None:
        with self.condition:
            job = self.jobs[job_id]
            item = job.setdefault("stages", initial_stages()).setdefault(
                name, {"name": name, "label": STAGE_LABELS.get(name, name), "status": "pending", "progress": 0.0, "message": ""}
            )
            item["status"] = status
            if progress is not None:
                item["progress"] = round(max(0.0, min(1.0, progress)), 4)
            if message:
                item["message"] = message
            self._save_locked(job)
            self.condition.notify_all()
        self.emit(job_id, message or f"{STAGE_LABELS.get(name, name)}: {status}", kind="stage", stage=name, progress=progress)

    def events_after(self, job_id: str, cursor: int) -> tuple[list[dict[str, Any]], str]:
        with self.condition:
            job = self.jobs[job_id]
            events = [copy.deepcopy(event) for event in job.get("events", []) if int(event.get("seq", 0)) > cursor]
            status = str(job.get("status", "unknown"))
            return events, status


store = JobStore()


class ProjectStore:
    def __init__(self) -> None:
        self.condition = threading.Condition(threading.RLock())
        self.projects: dict[str, dict[str, Any]] = {}
        self._load()

    def _load(self) -> None:
        data = read_json(PROJECTS_PATH, [])
        if isinstance(data, dict):
            values = list(data.values())
        elif isinstance(data, list):
            values = data
        else:
            values = []
        for item in values:
            if not isinstance(item, dict) or not item.get("id") or not item.get("name"):
                continue
            self.projects[str(item["id"])] = {
                "id": str(item["id"]),
                "name": str(item["name"]),
                "created_at": str(item.get("created_at") or now_iso()),
                "updated_at": str(item.get("updated_at") or item.get("created_at") or now_iso()),
            }

    def _save_locked(self) -> None:
        write_json(PROJECTS_PATH, list(self.projects.values()))

    def list(self) -> list[dict[str, Any]]:
        with self.condition:
            return [copy.deepcopy(item) for item in self.projects.values()]

    def get(self, project_id: str) -> dict[str, Any]:
        with self.condition:
            project = self.projects.get(project_id)
            if project is None:
                raise KeyError(project_id)
            return copy.deepcopy(project)

    def create(self, name: str) -> dict[str, Any]:
        project_id = uuid.uuid4().hex[:12]
        timestamp = now_iso()
        project = {"id": project_id, "name": name, "created_at": timestamp, "updated_at": timestamp}
        with self.condition:
            self.projects[project_id] = project
            self._save_locked()
            self.condition.notify_all()
            return copy.deepcopy(project)

    def delete(self, project_id: str) -> dict[str, Any]:
        with self.condition:
            project = self.projects.pop(project_id, None)
            if project is None:
                raise KeyError(project_id)
            self._save_locked()
            self.condition.notify_all()
            return copy.deepcopy(project)


projects = ProjectStore()


def public_job(job: dict[str, Any]) -> dict[str, Any]:
    result = {key: value for key, value in job.items() if key not in {"audio_path", "output_dir", "events", "next_event", "previous_export_stem"}}
    result["logs"] = list(job.get("logs", []))[-200:]
    result["has_result"] = canonical_path(job).exists()
    return result


def canonical_path(job: dict[str, Any]) -> Path:
    output_dir = Path(str(job["output_dir"]))
    stem = Path(str(job["audio_filename"])).stem
    candidates = (
        output_dir / f"{stem}.json",
        output_dir / f"{output_dir.name}_{stem}.json",
    )
    for path in candidates:
        if path.is_file():
            return path
    return candidates[0]


def check_path(job: dict[str, Any]) -> Path:
    return Path(str(job["output_dir"])) / "FINAL_TRANSCRIPT_CHECK.json"


def layer_paths(job: dict[str, Any]) -> tuple[Path, Path]:
    output_dir = Path(str(job["output_dir"]))
    return output_dir / "speaker_aliases.json", output_dir / "segment_corrections.json"


def summary_paths(job: dict[str, Any]) -> tuple[Path, Path]:
    output_dir = Path(str(job["output_dir"]))
    return output_dir / "ai_summary.json", output_dir / "ai_summary.md"


def load_summary(job: dict[str, Any]) -> dict[str, Any] | None:
    json_path, _ = summary_paths(job)
    data = read_json(json_path, None)
    return data if isinstance(data, dict) else None


def save_summary(job: dict[str, Any], summary: dict[str, Any]) -> dict[str, Any]:
    json_path, md_path = summary_paths(job)
    write_json(json_path, summary)
    md_text = str(summary.get("markdown") or ai_summary.render_summary_markdown(summary, str(job.get("task_name") or ""), str(job.get("notes") or "")))
    md_path.parent.mkdir(parents=True, exist_ok=True)
    md_path.write_text(md_text, encoding="utf-8")
    # Also mirror summary markdown into materialized external output folder if it exists
    try:
        ext_dir = EXTERNAL_OUTPUT_ROOT / str(job["id"])
        if ext_dir.is_dir():
            stem = clean_task_name(str(job.get("export_stem") or job.get("task_name") or "meeting"))
            (ext_dir / f"{stem}_纪要.md").write_text(md_text, encoding="utf-8")
    except OSError:
        pass
    return summary


def load_layer(job: dict[str, Any]) -> tuple[dict[str, str], dict[str, str]]:
    aliases_path, corrections_path = layer_paths(job)
    aliases = read_json(aliases_path, {})
    corrections = read_json(corrections_path, {})
    return (
        aliases if isinstance(aliases, dict) else {},
        corrections if isinstance(corrections, dict) else {},
    )


def effective_speaker(segment: dict[str, Any], aliases: dict[str, str], corrections: dict[str, str]) -> tuple[str, str]:
    original = str(segment.get("speaker", "Unknown"))
    inherited = corrections.get(str(segment["parent_id"]), original) if "parent_id" in segment else original
    corrected = str(corrections.get(str(segment.get("id")), inherited))
    display = str(aliases.get(corrected, corrected))
    return corrected, display


def effective_segments(payload: dict[str, Any], aliases: dict[str, str], corrections: dict[str, str]) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for item in payload.get("segments", []):
        segment = copy.deepcopy(item)
        corrected, display = effective_speaker(segment, aliases, corrections)
        segment["original_speaker"] = segment.get("speaker", "Unknown")
        segment["effective_speaker"] = corrected
        segment["display_speaker"] = display
        result.append(segment)
    return result


def load_bundle(job: dict[str, Any]) -> dict[str, Any]:
    payload = transcript(job)
    if not isinstance(payload, dict):
        raise HTTPException(status_code=409, detail="canonical meeting.json 尚未生成。")
    check = read_json(check_path(job), {"segments": []})
    aliases, corrections = load_layer(job)
    alias_path, correction_path = layer_paths(job)
    display_payload = copy.deepcopy(payload)
    display_payload.setdefault("metadata", {})["task_name"] = job.get("task_name", "")
    return {
        "job": public_job(job),
        "meeting": display_payload,
        "segments": effective_segments(payload, aliases, corrections),
        "review": check if isinstance(check, dict) else {"segments": []},
        "aliases": aliases,
        "corrections": corrections,
        "notes": str(job.get("notes") or ""),
        "summary": load_summary(job),
        "layer_files": {
            "aliases": str(alias_path),
            "corrections": str(correction_path),
        },
    }


def parse_pipeline_line(job_id: str, line: str) -> None:
    text = line.strip()
    if not text:
        return
    match = ASR_LOG_RE.search(text)
    if match:
        current, total = int(match.group(1)), max(1, int(match.group(2)))
        store.stage(job_id, "preprocessing", "completed", 1.0, "音频已标准化")
        store.stage(job_id, "asr", "running", current / total, f"ASR chunk {current}/{total}")
    match = ALIGNMENT_LOG_RE.search(text)
    if match:
        current, total = int(match.group(1)), max(1, int(match.group(2)))
        store.stage(job_id, "asr", "completed", 1.0, "ASR 完成")
        store.stage(job_id, "alignment", "running", current / total, f"Alignment chunk {current}/{total}")
    store.emit(job_id, text)


def monitor_artifacts(job_id: str, output_dir: Path, stop: threading.Event) -> None:
    work = output_dir / "work"
    seen: set[str] = set()
    artifact_stages = (
        ("normalized.json", "preprocessing", "音频标准化完成"),
        ("asr.json", "asr", "ASR 完成"),
        ("alignment.json", "alignment", "Forced Alignment 完成"),
        ("diarization.json", "diarization", "Diarization 完成"),
    )
    while not stop.wait(0.8):
        for filename, stage_name, message in artifact_stages:
            marker = str(work / filename)
            if marker in seen or not (work / filename).exists():
                continue
            seen.add(marker)
            store.stage(job_id, stage_name, "completed", 1.0, message)
            next_index = STAGE_NAMES.index(stage_name) + 1
            if next_index < len(STAGE_NAMES):
                next_stage = STAGE_NAMES[next_index]
                current = store.get(job_id)["stages"].get(next_stage, {})
                if current.get("status") == "pending":
                    store.stage(job_id, next_stage, "running", 0.0, f"{STAGE_LABELS[next_stage]} 已开始")
        output = list(output_dir.glob("*.json"))
        if any(path.name not in {"FINAL_TRANSCRIPT_CHECK.json", "runtime_summary.json", "speaker_aliases.json", "segment_corrections.json"} for path in output):
            if "canonical" not in seen:
                seen.add("canonical")
                store.stage(job_id, "merge", "completed", 1.0, "canonical meeting.json 已生成")
                store.stage(job_id, "export", "running", 0.5, "正在生成派生导出文件")


def cleanup_source(job_id: str) -> None:
    job = store.get(job_id)
    source_path = Path(str(job.get("audio_path", ""))) if job.get("audio_path") else None
    candidates: list[Path] = []
    if source_path and source_path.parent == UPLOAD_ROOT:
        candidates.append(source_path)
    for path in UPLOAD_ROOT.glob(f"{job_id}_*"):
        if path.is_file() and path not in candidates:
            candidates.append(path)
    for path in candidates:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass
    normalized = Path(str(job["output_dir"])) / "work" / "normalized.wav"
    try:
        normalized.unlink(missing_ok=True)
    except OSError:
        pass
    store.update(job_id, audio_path="", source_deleted=True)
    store.emit(job_id, "临时下载文件和标准化音频已清理，文字结果已保留。", kind="cleanup")


def run_pipeline(job_id: str, resume: bool) -> None:
    job = store.get(job_id)
    if job.get("asr_provider") in cloud_settings.PROVIDERS:
        run_cloud_pipeline(job_id)
        return
    output_dir = Path(str(job["output_dir"]))
    output_dir.mkdir(parents=True, exist_ok=True)
    stop = threading.Event()
    monitor = threading.Thread(target=monitor_artifacts, args=(job_id, output_dir, stop), daemon=True)
    monitor.start()
    mac_pipeline = sys.platform == "darwin" and not os.getenv("MEETING_PIPELINE_PYTHON")
    pipeline = MAC_PIPELINE if mac_pipeline else PIPELINE
    python = str(PROJECT_ROOT / ".venv-asr" / "bin" / "python") if mac_pipeline else (os.getenv("MEETING_PIPELINE_PYTHON") or sys.executable)
    command = ([sys.executable, "asr"] if FROZEN and mac_pipeline else [python, str(pipeline)]) + [str(job["audio_path"]), "--output-dir", str(output_dir), "--keep-temp"]
    if mac_pipeline:
        command.append("--source-stem=" + Path(str(job["audio_filename"])).stem)
    if resume:
        command.append("--resume")
    asr_device = os.getenv("MEETING_ASR_DEVICE")
    diar_device = os.getenv("MEETING_DIARIZATION_DEVICE")
    if asr_device and not mac_pipeline:
        command.extend(["--device", asr_device])
    if diar_device and not mac_pipeline:
        command.extend(["--diarization-device", diar_device])
    store.emit(job_id, "启动： " + " ".join(command), kind="system")
    store.stage(job_id, "preprocessing", "running", 0.0, "正在标准化音频并准备缓存")
    try:
        pipeline_env = {**os.environ, "PATH": ("" if FROZEN else "/opt/homebrew/bin:/usr/local/bin:") + os.environ.get("PATH", ""), "PYTHONUNBUFFERED": "1"}
        if mac_pipeline and not os.getenv("MEETING_MLX_ASR_MODEL"):
            model_id = model_manager.selected()
            if FROZEN:
                ok, message = model_manager.check_files(model_id)
                if not ok:
                    raise RuntimeError(message)
            pipeline_env["MEETING_MLX_ASR_MODEL"] = str(model_manager.model_path(model_id))
        process = subprocess.Popen(
            command,
            cwd=str(PROJECT_ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=pipeline_env,
        )
        assert process.stdout is not None
        recent_output: deque[str] = deque(maxlen=20)
        for line in process.stdout:
            if line.strip():
                recent_output.append(line.strip())
            parse_pipeline_line(job_id, line)
        return_code = process.wait()
        if return_code != 0:
            if mac_pipeline and return_code == -5:
                raise RuntimeError("本地识别进程异常退出（SIGTRAP），请在模型管理中验证加载并检查 MLX / Metal 运行环境。")
            detail = recent_output[-1] if recent_output else f"{pipeline.name} exited with code {return_code}"
            raise RuntimeError(detail[:500])
        for stage_name in STAGE_NAMES:
            message = f"{STAGE_LABELS[stage_name]} 完成"
            if mac_pipeline and stage_name in {"alignment", "diarization"}:
                message = "可在文稿的发言人校对面板中运行"
            store.stage(job_id, stage_name, "completed", 1.0, message)
        store.update(job_id, status="completed", finished_at=now_iso(), error=None)
        if store.get(job_id).get("cleanup_source"):
            cleanup_source(job_id)
        try:
            materialize_job_exports(store.get(job_id))
        except Exception as exc:
            store.emit(job_id, f"本地结果镜像失败，网页导出仍可用：{exc}", kind="log")
        store.emit(job_id, "任务完成：Mac 版使用分段时间，未启用精细对齐和说话人区分" if mac_pipeline else "任务完成：canonical JSON、检查报告和派生导出已就绪", kind="complete")
    except Exception as exc:
        store.update(job_id, status="failed", finished_at=now_iso(), error=str(exc))
        store.emit(job_id, f"任务失败：{exc}", kind="error")
    finally:
        stop.set()
        monitor.join(timeout=2.0)
        current = store.get(job_id)
        if current.get("cleanup_source") and current.get("status") == "completed" and not current.get("source_deleted"):
            cleanup_source(job_id)


def run_cloud_pipeline(job_id: str) -> None:
    job = store.get(job_id)
    try:
        provider = str(job["asr_provider"])
        key = cloud_settings.get_key(provider, job.get("asr_key_id"))
        if not key:
            raise cloud_asr.CloudASRError("未找到对应的 API Key，请在模型管理中配置。")
        store.stage(job_id, "preprocessing", "completed", 1.0, "音频已准备")
        store.stage(job_id, "asr", "running", 0.0, f"正在上传音频并等待 {provider} 识别")
        if provider == "deepgram": payload = cloud_asr.deepgram_transcribe(Path(str(job["audio_path"])), key)
        elif provider == "qwen": payload = cloud_asr.qwen_transcribe(Path(str(job["audio_path"])), key, str(job.get("qwen_workspace", "")))
        else: payload = cloud_asr.multipart_transcribe(Path(str(job["audio_path"])), key, provider)
        payload["metadata"]["source_stem"] = Path(str(job["audio_filename"])).stem
        output = Path(str(job["output_dir"]))
        output.mkdir(parents=True, exist_ok=True)
        write_json(canonical_path(job), payload)
        write_json(check_path(job), {"segments": []})
        for stage in STAGE_NAMES:
            message = "当前服务未启用说话人区分" if stage == "diarization" else ("仅有整段音频起止，无逐句时间戳" if provider in {"openai", "qwen"} else "使用服务商返回的语句时间") if stage == "alignment" else "完成"
            store.stage(job_id, stage, "completed", 1.0, message)
        store.update(job_id, status="completed", finished_at=now_iso(), error=None)
        try:
            materialize_job_exports(store.get(job_id))
        except Exception:
            store.emit(job_id, "结果文件镜像失败，可在应用内导出。", kind="log")
        if store.get(job_id).get("cleanup_source"):
            cleanup_source(job_id)
        store.emit(job_id, f"{provider} 转写完成。", kind="complete")
    except Exception as exc:
        message = str(exc) if isinstance(exc, (cloud_asr.CloudASRError, ValueError)) else "云端转写失败，请检查网络或系统钥匙串。"
        store.update(job_id, status="failed", finished_at=now_iso(), error=message)
        store.emit(job_id, f"任务失败：{message}", kind="error")


def start_job(job_id: str, resume: bool) -> dict[str, Any]:
    job = store.get(job_id)
    if job.get("status") == "running":
        return job
    provider = cloud_settings.selection()
    if provider in cloud_settings.PROVIDERS and job.get("job_type") == "collection":
        raise HTTPException(status_code=400, detail="B站合集暂不支持云端转写，请选择本地模型。")
    key_id = cloud_settings.active_key_id(provider) if provider in cloud_settings.PROVIDERS else None
    if provider in cloud_settings.PROVIDERS and (not key_id or not cloud_settings.get_key(provider, key_id)):
        raise HTTPException(status_code=400, detail="请先配置对应服务商的 API Key。")
    workspace = str(cloud_settings.settings().get("qwen_workspace", "")) if provider == "qwen" else ""
    if provider == "qwen" and not workspace:
        raise HTTPException(status_code=400, detail="请先配置阿里云百炼工作空间 ID。")
    store.update(job_id, asr_provider=provider, asr_key_id=key_id, qwen_workspace=workspace)
    if job.get("job_type") == "collection":
        store.update(
            job_id,
            status="running",
            resume=resume,
            started_at=now_iso(),
            finished_at=None,
            error=None,
        )
        thread = threading.Thread(target=run_bilibili_collection_job, args=(job_id,), daemon=True)
        thread.start()
        return store.get(job_id)
    if job.get("source_url") and not job.get("source_deleted"):
        source_path = Path(str(job.get("audio_path", ""))) if job.get("audio_path") else None
        if not source_path or not source_path.is_file():
            store.update(
                job_id,
                status="running",
                resume=resume,
                started_at=now_iso(),
                finished_at=None,
                error=None,
                stages=initial_stages(),
                logs=[],
                events=[],
                next_event=1,
            )
            thread = threading.Thread(target=download_bilibili_job, args=(job_id,), daemon=True)
            thread.start()
            return store.get(job_id)
    store.update(
        job_id,
        status="running",
        resume=resume,
        started_at=now_iso(),
        finished_at=None,
        error=None,
        stages=initial_stages(),
        logs=[],
        events=[],
        next_event=1,
    )
    thread = threading.Thread(target=run_pipeline, args=(job_id, resume), daemon=True)
    thread.start()
    return store.get(job_id)


def is_bilibili_url(value: str) -> bool:
    parsed = urlparse(value.strip())
    return parsed.scheme in {"http", "https"} and (parsed.hostname or "").lower() in BILIBILI_HOSTS


def is_xhs_url(value: str) -> bool:
    parsed = urlparse(value.strip())
    hostname = (parsed.hostname or "").lower()
    return parsed.scheme in {"http", "https"} and (
        hostname in XHS_HOSTS
        or hostname.endswith(".xiaohongshu.com")
        or hostname.endswith(".xhslink.com")
    )


def _strip_trailing_url_punctuation(url: str) -> str:
    value = url.strip()
    while value:
        last = value[-1]
        if last in {".", ",", ";", "!", "?", '"', "'", "`"}:
            value = value[:-1]
        elif last == ")" and value.count(")") > value.count("("):
            value = value[:-1]
        elif last == "]" and value.count("]") > value.count("["):
            value = value[:-1]
        elif last == "}" and value.count("}") > value.count("{"):
            value = value[:-1]
        else:
            break
    return value


def _is_valid_media_url(value: str) -> bool:
    parsed = urlparse(value.strip())
    return (
        parsed.scheme in {"http", "https"}
        and bool(parsed.hostname)
        and not parsed.username
        and not parsed.password
    )


def extract_share_url_and_title(raw_text: str) -> tuple[str, str]:
    """Extract the clean HTTP(S) URL (preserving query tokens like xsec_token) and optional title from share text."""
    text = str(raw_text or "").strip()
    if not text:
        raise HTTPException(status_code=422, detail="请输入有效的 HTTP 或 HTTPS 视频/音频链接。")

    candidates: list[tuple[str, str]] = []
    for raw_match in SHARE_URL_RE.findall(text):
        cleaned = _strip_trailing_url_punctuation(raw_match)
        if _is_valid_media_url(cleaned):
            candidates.append((raw_match, cleaned))

    if not candidates:
        raise HTTPException(
            status_code=422,
            detail="未识别到有效的 HTTP/HTTPS 链接，请粘贴完整链接或包含链接的分享文案。",
        )

    chosen = candidates[0][1]
    for _, url in candidates:
        host = (urlparse(url).hostname or "").lower()
        if is_xhs_url(url) or is_bilibili_url(url) or "youtube.com" in host or host == "youtu.be":
            chosen = url
            break

    remainder = text
    for raw_match, _ in candidates:
        remainder = remainder.replace(raw_match, " ")

    # Strip Xiaohongshu / app share boilerplate to keep only real note title when present
    remainder = re.sub(r"^\d{1,3}\s+", "", remainder.strip())
    remainder = re.sub(
        r"复制本条信息[，,\s]*打开\s*【?\s*小红书\s*】?\s*(?:App|app)?\s*查看精彩内容[!！。]*",
        " ",
        remainder,
    )
    remainder = re.sub(
        r"复制(?:后)?打开\s*【?\s*小红书\s*】?\s*(?:App|app)?\s*查看[^\n！。]*[!！。]*",
        " ",
        remainder,
    )
    remainder = re.sub(r"[^\s，。,!！]*发布了一篇小红书笔记[，,\s]*快来看吧[!！。]*", " ", remainder)
    remainder = re.sub(r"😆\s*[A-Za-z0-9_-]{4,}\s*😆", " ", remainder)
    remainder = remainder.strip(" \t\r\n【】[]")
    suggested_title = clean_task_name(remainder, "")
    if len(suggested_title) < 2 or re.fullmatch(r"\d{1,3}", suggested_title):
        suggested_title = ""
    return chosen, suggested_title


def normalize_bilibili_collection_url(value: str) -> str:
    """Convert Bilibili's newer /lists?sid=... URL to yt-dlp's supported form."""
    parsed = urlparse(value.strip())
    hostname = (parsed.hostname or "").lower()
    if hostname != "space.bilibili.com":
        return value.strip()
    match = re.fullmatch(r"/(?P<mid>\d+)/lists/?", parsed.path or "")
    sid = parse_qs(parsed.query).get("sid", [""])[-1]
    if not match or not sid:
        return value.strip()
    list_type = parse_qs(parsed.query).get("type", [""])[-1].lower()
    detail_path = "seriesdetail" if list_type == "series" else "collectiondetail"
    return f"https://space.bilibili.com/{match.group('mid')}/channel/{detail_path}?sid={sid}"


def downloaded_source(job_id: str) -> Path | None:
    candidates = [
        path for path in UPLOAD_ROOT.glob(f"{job_id}_bilibili.*")
        if path.is_file() and path.suffix.lower() not in {".part", ".ytdl"}
    ]
    if not candidates:
        return None
    return max(candidates, key=lambda path: path.stat().st_mtime)


def download_bilibili_job(job_id: str) -> None:
    job = store.get(job_id)
    url = str(job.get("source_url", "")).strip()
    output_template = str(UPLOAD_ROOT / f"{job_id}_bilibili.%(ext)s")
    command = [
        sys.executable,
        *(["yt-dlp"] if FROZEN else ["-m", "yt_dlp"]),
        "--no-playlist",
        "--newline",
        "--socket-timeout",
        "20",
        "--retries",
        "3",
        "--fragment-retries",
        "3",
        "-f",
        "ba/b",
        "-o",
        output_template,
        url,
    ]
    store.stage(job_id, "preprocessing", "running", 0.0, "正在解析并下载链接媒体")
    store.emit(job_id, "启动媒体下载：" + url, kind="system")
    try:
        last_error = ""
        process = subprocess.Popen(
            command,
            cwd=str(PROJECT_ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env={**os.environ, "PYTHONUNBUFFERED": "1"},
        )
        assert process.stdout is not None
        for line in process.stdout:
            text = line.strip()
            if not text:
                continue
            if "ERROR:" in text:
                last_error = text.split("ERROR:", 1)[-1].strip()
            match = DOWNLOAD_PROGRESS_RE.search(text)
            if match:
                progress = float(match.group(1)) / 100.0
                store.stage(job_id, "preprocessing", "running", progress, f"媒体下载 {progress:.0%}")
            store.emit(job_id, text)
        return_code = process.wait()
        if return_code != 0:
            detail = last_error or f"下载程序退出，代码 {return_code}"
            lowered = detail.lower()
            xhs_link = is_xhs_url(url)
            if "unsupported url" in lowered:
                detail = (
                    "小红书该条内容暂无法通过链接直接提取（可能是图文笔记或链接格式不受支持）。若为视频，可在首页切换「系统声音」边播边录，或本地保存后拖入。"
                    if xhs_link
                    else "暂不支持此链接。请使用受支持的视频网站页面或公开音视频直链。"
                )
            elif xhs_link and any(
                term in lowered
                for term in (
                    "no video formats",
                    "unable to extract initial state",
                    "sign in",
                    "login",
                    "cookies",
                    "private",
                    "403",
                    "404",
                    "http error",
                    "300031",
                    "xsec_token",
                )
            ):
                detail = "小红书链接触发登录墙、风控拦截，或该条为纯图文（不读取浏览器 Cookie 以保护账号安全）。请切到首页「系统声音」→ 来源选定对应浏览器直接内录（互不串音），或保存视频后拖入。"
            elif any(term in lowered for term in ("sign in", "login", "cookies", "private video", "403")):
                detail = "此内容需要登录、授权或被网站限制访问。可切换首页「系统声音」内录，或下载文件后从本地导入。"
            elif "drm" in lowered:
                detail = "该内容受 DRM 保护，无法导入。"
            raise RuntimeError(detail)
        source = downloaded_source(job_id)
        if source is None:
            raise RuntimeError("yt-dlp 完成，但没有找到下载的音频文件。")
        store.update(job_id, audio_path=str(source), audio_filename=source.name, media_kind="video", status="running")
        store.stage(job_id, "preprocessing", "completed", 1.0, "媒体下载完成，开始提取音频并转写")
        run_pipeline(job_id, resume=False)
    except Exception as exc:
        for path in UPLOAD_ROOT.glob(f"{job_id}_bilibili.*"):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
        store.update(job_id, status="failed", finished_at=now_iso(), error=str(exc))
        store.emit(job_id, f"链接任务失败：{exc}", kind="error")


def enumerate_bilibili_entries(url: str) -> list[dict[str, str]]:
    """Resolve a Bilibili collection, series, or anthology into leaf videos."""
    url = normalize_bilibili_collection_url(url)
    command = [
        sys.executable,
        *(["yt-dlp"] if FROZEN else ["-m", "yt_dlp"]),
        "--dump-single-json",
        "--skip-download",
        "--quiet",
        "--no-warnings",
        "--socket-timeout",
        "20",
        "--retries",
        "3",
        url,
    ]
    result = subprocess.run(
        command,
        cwd=str(PROJECT_ROOT),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=180,
        env={**os.environ, "PYTHONUNBUFFERED": "1"},
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip().splitlines()
        raise RuntimeError("无法读取 B站合集：" + (detail[-1] if detail else f"yt-dlp exited with code {result.returncode}"))
    try:
        metadata = json.loads(result.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError("yt-dlp 返回的合集信息不是有效 JSON。") from exc
    def flatten_entries(value: Any) -> list[dict[str, Any]]:
        if not isinstance(value, dict):
            return []
        nested = value.get("entries")
        if isinstance(nested, list):
            result: list[dict[str, Any]] = []
            for item in nested:
                result.extend(flatten_entries(item))
            return result
        return [value]

    raw_entries = flatten_entries(metadata)
    entries: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    collection_title = clean_task_name(str(metadata.get("title") or ""), "") if isinstance(metadata, dict) else ""
    for position, raw in enumerate(raw_entries, 1):
        if not isinstance(raw, dict):
            continue
        title = clean_task_name(str(raw.get("title") or f"第 {position} 集"), f"第 {position} 集")
        candidate_url = raw.get("webpage_url") or raw.get("original_url") or raw.get("url")
        if not isinstance(candidate_url, str) or not is_bilibili_url(candidate_url):
            identifier = str(raw.get("id") or "").strip()
            if identifier.startswith(("BV", "av")):
                candidate_url = f"https://www.bilibili.com/video/{identifier}"
                if len(raw_entries) > 1:
                    candidate_url += f"?p={position}"
            else:
                candidate_url = url
                if len(raw_entries) > 1:
                    separator = "&" if "?" in candidate_url else "?"
                    candidate_url += f"{separator}p={position}"
        if candidate_url in seen_urls:
            continue
        seen_urls.add(candidate_url)
        entry = {"title": title, "url": candidate_url}
        if collection_title:
            entry["collection_title"] = collection_title
        entries.append(entry)
    if not entries:
        raise RuntimeError("这个链接没有解析出可转写的分集。")
    return entries


def run_bilibili_collection_job(parent_id: str) -> None:
    parent = store.get(parent_id)
    try:
        existing_ids = [str(item) for item in parent.get("collection_children", [])]
        children: list[dict[str, Any]] = []
        if existing_ids:
            for child_id in existing_ids:
                if store.exists(child_id):
                    children.append(store.get(child_id))
        if not children:
            url = str(parent.get("source_url", "")).strip()
            store.emit(parent_id, "正在读取 B站合集分集信息…", kind="system")
            entries = enumerate_bilibili_entries(url)
            total = len(entries)
            discovered_title = next((str(item.get("collection_title", "")).strip() for item in entries if item.get("collection_title")), "")
            parent_now = store.get(parent_id)
            folder_name = str(parent_now.get("collection_folder_name") or parent_now.get("task_name") or "B站合集")
            if discovered_title and not parent_now.get("task_name_custom"):
                folder_name = discovered_title
                store.update(parent_id, task_name=discovered_title, export_stem=discovered_title)
            store.update(parent_id, collection_title=discovered_title or folder_name, collection_folder_name=clean_task_name(folder_name, "B站合集"))
            for index, entry in enumerate(entries, 1):
                child = store.create(
                    f"collection_{parent_id}_{index:03d}.m4a",
                    UPLOAD_ROOT / f"{parent_id}_{index:03d}_pending.m4a",
                    OUTPUT_ROOT / uuid.uuid4().hex[:12],
                    "video",
                    task_name=entry["title"],
                )
                child_id = str(child["id"])
                store.update(
                    child_id,
                    source_url=entry["url"],
                    cleanup_source=True,
                    status="queued",
                    collection_id=parent_id,
                    collection_index=index,
                    collection_total=total,
                    collection_title=entry["title"],
                )
                children.append(store.get(child_id))
            store.update(
                parent_id,
                collection_children=[str(item["id"]) for item in children],
                collection_total=total,
                collection_completed=0,
                collection_failed=0,
            )
            store.emit(parent_id, f"已解析 {total} 个分集，开始逐集转写。", kind="system")
        else:
            children.sort(key=lambda item: int(item.get("collection_index") or 0))

        completed = 0
        failed = 0
        total = len(children)
        for index, child in enumerate(children, 1):
            child_id = str(child["id"])
            current = store.get(child_id)
            if current.get("status") == "completed" and canonical_path(current).is_file():
                completed += 1
                continue
            store.update(
                child_id,
                status="running",
                started_at=now_iso(),
                finished_at=None,
                error=None,
            )
            store.emit(parent_id, f"开始第 {index}/{total} 集：{current.get('task_name', '未命名')}", kind="system")
            download_bilibili_job(child_id)
            result = store.get(child_id)
            if result.get("status") == "completed":
                completed += 1
                store.emit(parent_id, f"第 {index}/{total} 集完成：{result.get('task_name', '')}", kind="log")
            else:
                failed += 1
                store.emit(parent_id, f"第 {index}/{total} 集失败：{result.get('error', '未知错误')}", kind="error")
            store.update(parent_id, collection_completed=completed, collection_failed=failed, collection_current=current.get("task_name", ""))

        if failed:
            message = f"合集处理完成，但有 {failed} 个分集失败；已完成 {completed}/{total} 个分集。"
            store.update(parent_id, status="failed", finished_at=now_iso(), error=message)
            store.emit(parent_id, message, kind="error")
        else:
            message = f"合集转写完成：{completed}/{total} 个分集，已分别保存到合集文件夹的 MD / JSON 目录。"
            store.update(parent_id, status="completed", finished_at=now_iso(), error=None)
            store.emit(parent_id, message, kind="complete")
    except Exception as exc:
        store.update(parent_id, status="failed", finished_at=now_iso(), error=str(exc))
        store.emit(parent_id, f"合集任务失败：{exc}", kind="error")


def timecode(seconds: float, comma: bool = False) -> str:
    millis = max(0, int(round(float(seconds) * 1000)))
    hours, remaining = divmod(millis, 3_600_000)
    minutes, remaining = divmod(remaining, 60_000)
    secs, milliseconds = divmod(remaining, 1000)
    separator = "," if comma else "."
    return f"{hours:02d}:{minutes:02d}:{secs:02d}{separator}{milliseconds:03d}"


def export_payload(payload: dict[str, Any], aliases: dict[str, str], corrections: dict[str, str]) -> dict[str, Any]:
    result = copy.deepcopy(payload)
    result["editor_layer"] = {
        "speaker_aliases": aliases,
        "segment_corrections": corrections,
        "note": "原始 speaker 保留在 segments[].speaker；effective_speaker/display_speaker 为导出视图。",
    }
    for segment in result.get("segments", []):
        corrected, display = effective_speaker(segment, aliases, corrections)
        segment["original_speaker"] = segment.get("speaker", "Unknown")
        segment["effective_speaker"] = corrected
        segment["display_speaker"] = display
    return result


def render_exports(
    payload: dict[str, Any],
    aliases: dict[str, str],
    corrections: dict[str, str],
    fmt: str,
    export_stem: str | None = None,
    task_name: str | None = None,
) -> tuple[str, str, str]:
    view = export_payload(payload, aliases, corrections)
    if task_name:
        view["task_name"] = task_name
        view.setdefault("metadata", {})["task_name"] = task_name
    stem = clean_task_name(export_stem or str(payload.get("metadata", {}).get("source_stem", "meeting")))
    segments = view.get("segments", [])
    if fmt == "json":
        return json.dumps(view, ensure_ascii=False, indent=2), "application/json; charset=utf-8", f"{stem}.json"
    if fmt == "md":
        metadata = payload.get("metadata", {})
        title = task_name or str(metadata.get("task_name") or "会议转写")
        lines = [
            f"# {title}",
            "",
            f"- 任务名称：{title}",
            f"- 音频：{metadata.get('source_file', '')}",
            f"- 时长：{timecode(float(metadata.get('duration_seconds', 0)))}",
            f"- 语言：{metadata.get('language', '')}",
            "",
            "## Transcript",
            "",
        ]
        for segment in segments:
            lines.extend(
                [
                    f"### [{timecode(segment['start'])} - {timecode(segment['end'])}] {segment['display_speaker']}",
                    "",
                    str(segment.get("text", "")),
                    "",
                ]
            )
        return "\n".join(lines), "text/markdown; charset=utf-8", f"{stem}.md"
    if fmt == "txt":
        lines: list[str] = []
        for segment in segments:
            lines.extend(
                [
                    f"[{timecode(segment['start'])} - {timecode(segment['end'])}] {segment['display_speaker']}",
                    str(segment.get("text", "")),
                    "",
                ]
            )
        return "\n".join(lines), "text/plain; charset=utf-8", f"{stem}.txt"
    if fmt == "srt":
        lines = []
        for index, segment in enumerate(segments, 1):
            lines.extend(
                [
                    str(index),
                    f"{timecode(segment['start'], True)} --> {timecode(segment['end'], True)}",
                    f"{segment['display_speaker']}: {segment.get('text', '')}",
                    "",
                ]
            )
        return "\n".join(lines), "application/x-subrip; charset=utf-8", f"{stem}.srt"
    raise HTTPException(status_code=404, detail="不支持的导出格式。")


def content_response(content: str, media_type: str, filename: str) -> Response:
    encoded = quote(filename, safe="")
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )


def collection_export_directory(job: dict[str, Any]) -> Path:
    parent_id = str(job.get("collection_id") or "")
    if job.get("job_type") == "collection":
        parent = job
    else:
        if not parent_id or not store.exists(parent_id):
            raise HTTPException(status_code=409, detail="合集父任务不存在，无法保存合集结果。")
        parent = store.get(parent_id)
    folder_name = clean_task_name(
        str(parent.get("collection_folder_name") or parent.get("task_name") or "B站合集"),
        "B站合集",
    )
    destination = (EXTERNAL_OUTPUT_ROOT / folder_name).resolve()
    if destination == EXTERNAL_OUTPUT_ROOT or EXTERNAL_OUTPUT_ROOT not in destination.parents:
        raise HTTPException(status_code=400, detail="非法合集结果路径。")
    return destination


def materialize_job_exports(job: dict[str, Any]) -> Path:
    """Persist editor exports; collection jobs use a title folder with md/json subfolders."""
    payload = transcript(job)
    if not isinstance(payload, dict):
        raise HTTPException(status_code=409, detail="canonical meeting JSON 尚未生成。")
    aliases, corrections = load_layer(job)
    is_collection_child = bool(job.get("collection_id"))
    destination = collection_export_directory(job) if is_collection_child else (EXTERNAL_OUTPUT_ROOT / str(job["id"])).resolve()
    if destination == EXTERNAL_OUTPUT_ROOT or EXTERNAL_OUTPUT_ROOT not in destination.parents:
        raise HTTPException(status_code=400, detail="非法本地结果路径。")
    destination.mkdir(parents=True, exist_ok=True)
    export_stem = clean_task_name(str(job.get("export_stem") or job.get("task_name") or "meeting"))
    old_stem = str(job.get("previous_export_stem") or "")
    formats = ("json", "md") if is_collection_child else ("json", "md", "txt", "srt")
    for fmt in formats:
        content, _, filename = render_exports(
            payload,
            aliases,
            corrections,
            fmt,
            export_stem=export_stem,
            task_name=str(job.get("task_name") or export_stem),
        )
        output_directory = destination / fmt if is_collection_child else destination
        output_directory.mkdir(parents=True, exist_ok=True)
        temporary = output_directory / f".{filename}.tmp"
        temporary.write_text(content, encoding="utf-8")
        temporary.replace(output_directory / filename)
    if old_stem and old_stem != export_stem:
        old_formats = formats if is_collection_child else ("json", "md", "txt", "srt")
        for suffix in old_formats:
            old_directory = destination / suffix if is_collection_child else destination
            (old_directory / f"{old_stem}.{suffix}").unlink(missing_ok=True)
    if is_collection_child:
        return destination
    for filename in ("FINAL_TRANSCRIPT_CHECK.json", "FINAL_TRANSCRIPT_CHECK.md", "runtime_summary.json"):
        source = Path(str(job["output_dir"])) / filename
        if source.is_file():
            shutil.copy2(source, destination / filename)
    write_json(destination / "speaker_aliases.json", aliases)
    write_json(destination / "segment_corrections.json", corrections)
    return destination


def materialize_external_exports(meeting_id: str) -> Path:
    directory, payload = external_payload(meeting_id)
    aliases = read_json(directory / "speaker_aliases.json", {})
    corrections = read_json(directory / "segment_corrections.json", {})
    aliases = aliases if isinstance(aliases, dict) else {}
    corrections = corrections if isinstance(corrections, dict) else {}
    for fmt in ("json", "md", "txt", "srt"):
        content, _, filename = render_exports(payload, aliases, corrections, fmt)
        temporary = directory / f".{filename}.tmp"
        temporary.write_text(content, encoding="utf-8")
        temporary.replace(directory / filename)
    return directory


def safe_archive_directory(name: str) -> Path:
    folder_name = clean_task_name(name, "归档")
    candidate = (GROUPED_OUTPUT_ROOT / folder_name).resolve()
    if candidate == GROUPED_OUTPUT_ROOT or GROUPED_OUTPUT_ROOT not in candidate.parents:
        raise HTTPException(status_code=400, detail="非法归档结果路径。")
    return candidate


def materialize_archive_exports(name: str, job_ids: list[str]) -> Path:
    """Store selected transcripts together while keeping one MD/JSON pair per task."""
    destination = safe_archive_directory(name)
    if destination.exists():
        raise HTTPException(status_code=409, detail="同名归档文件夹已存在，请换一个文件夹名称。")
    selected: list[dict[str, Any]] = []
    seen: set[str] = set()
    for job_id in job_ids:
        if job_id in seen:
            continue
        seen.add(job_id)
        try:
            job = store.get(job_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=f"任务不存在：{job_id}") from exc
        if job.get("job_type") == "collection":
            raise HTTPException(status_code=400, detail="请选择具体分集，不要选择合集父任务。")
        if job.get("status") != "completed" or not canonical_path(job).is_file():
            raise HTTPException(status_code=409, detail=f"任务尚未完成：{job.get('task_name') or job_id}")
        selected.append(job)
    if len(selected) < 2:
        raise HTTPException(status_code=400, detail="至少选择两个已完成的转写任务进行归档。")

    md_directory = destination / "md"
    json_directory = destination / "json"
    md_directory.mkdir(parents=True, exist_ok=True)
    json_directory.mkdir(parents=True, exist_ok=True)
    used_stems: set[str] = set()
    for job in selected:
        payload = transcript(job)
        if not isinstance(payload, dict):
            raise HTTPException(status_code=409, detail=f"无法读取任务结果：{job.get('task_name') or job['id']}")
        aliases, corrections = load_layer(job)
        task_name = str(job.get("task_name") or job.get("audio_filename") or job["id"])
        stem = clean_task_name(str(job.get("export_stem") or task_name), "meeting")
        original_stem = stem
        duplicate_index = 2
        while stem in used_stems:
            stem = f"{original_stem}-{duplicate_index}"
            duplicate_index += 1
        used_stems.add(stem)
        for fmt, output_directory in (("md", md_directory), ("json", json_directory)):
            content, _, filename = render_exports(
                payload,
                aliases,
                corrections,
                fmt,
                export_stem=stem,
                task_name=task_name,
            )
            temporary = output_directory / f".{filename}.tmp"
            temporary.write_text(content, encoding="utf-8")
            temporary.replace(output_directory / filename)
    return destination


def windows_path(path: Path) -> str:
    # Kept for compatibility with existing API clients; returns a native path per OS.
    return native_path(path)


def open_local_path(path: Path) -> str:
    if not path.exists():
        raise HTTPException(status_code=404, detail="本地结果文件不存在。")
    try:
        return open_path(path)
    except OSError as exc:
        raise HTTPException(status_code=503, detail=f"无法打开本地文件：{exc}") from exc


def _find_external_dir(meeting_id: str) -> Path | None:
    root = EXTERNAL_OUTPUT_ROOT.resolve()
    raw_names = [meeting_id]
    decoded = unquote(meeting_id)
    if decoded != meeting_id:
        raw_names.append(decoded)

    for name in raw_names:
        candidate = (root / name).resolve()
        if candidate == root or root not in candidate.parents:
            raise HTTPException(status_code=400, detail="非法 meeting 路径。")
        if candidate.is_dir():
            return candidate

    # macOS APFS/HFS+ NFC vs NFD Unicode filename normalization fallback
    if root.is_dir():
        targets = {unicodedata.normalize("NFC", name) for name in raw_names}
        for child in root.iterdir():
            if child.is_dir() and unicodedata.normalize("NFC", child.name) in targets:
                resolved = child.resolve()
                if resolved != root and root in resolved.parents:
                    return resolved
    return None


def safe_external_dir(meeting_id: str) -> Path:
    found = _find_external_dir(meeting_id)
    if found is None:
        raise HTTPException(status_code=404, detail="meeting 不存在。")
    return found


def safe_job_output_dir(job: dict[str, Any]) -> Path:
    candidate = Path(str(job.get("output_dir", ""))).resolve()
    if candidate == OUTPUT_ROOT or OUTPUT_ROOT not in candidate.parents:
        raise HTTPException(status_code=400, detail="非法任务结果路径。")
    return candidate


def remove_job_files(job: dict[str, Any]) -> None:
    """Remove only files owned by one task; never follow a user-provided broad path."""
    output_dir = safe_job_output_dir(job)
    audio_path = Path(str(job.get("audio_path", ""))).resolve()
    if audio_path != UPLOAD_ROOT and UPLOAD_ROOT in audio_path.parents:
        audio_path.unlink(missing_ok=True)
    if output_dir.exists():
        shutil.rmtree(output_dir)

    external_dir = (EXTERNAL_OUTPUT_ROOT / str(job.get("id", ""))).resolve()
    if external_dir != EXTERNAL_OUTPUT_ROOT and EXTERNAL_OUTPUT_ROOT in external_dir.parents and external_dir.exists():
        shutil.rmtree(external_dir)


def external_payload(meeting_id: str) -> tuple[Path, dict[str, Any]]:
    directory = safe_external_dir(meeting_id)
    candidates = [
        path
        for path in directory.glob("*.json")
        if path.name not in {"FINAL_TRANSCRIPT_CHECK.json", "runtime_summary.json"}
    ]
    for path in candidates:
        payload = read_json(path)
        if isinstance(payload, dict) and isinstance(payload.get("metadata"), dict) and isinstance(payload.get("segments"), list):
            return directory, payload
    raise HTTPException(status_code=404, detail="canonical meeting JSON 不存在。")


def external_audio(payload: dict[str, Any]) -> Path:
    source = Path(str(payload.get("metadata", {}).get("source_file", ""))).resolve()
    if source != EXTERNAL_INPUT_ROOT and EXTERNAL_INPUT_ROOT not in source.parents:
        raise HTTPException(status_code=403, detail="音频不在允许的会议输入目录。")
    if not source.is_file():
        raise HTTPException(status_code=404, detail="原始音频不存在。")
    return source


app = FastAPI(title="Local Meeting ASR", version="0.2.0-beta.1")

@app.middleware("http")
async def reject_cross_site_mutations(request: Request, call_next):
    host = request.headers.get("host", "")
    if urlparse(f"http://{host}").hostname not in {"127.0.0.1", "localhost"}:
        return JSONResponse({"detail": "仅允许本机访问"}, status_code=403)
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin")
        trusted = {f"http://{host}"}
        if not FROZEN:
            trusted.update({"http://localhost:5173", "http://127.0.0.1:5173"})
        if origin and origin not in trusted:
            return JSONResponse({"detail": "不允许跨来源操作"}, status_code=403)
    return await call_next(request)

class CloudKeyPayload(BaseModel):
    api_key: str

class NamedCloudKeyPayload(BaseModel):
    name: str
    api_key: str

class CloudKeyNamePayload(BaseModel):
    name: str

class CloudProviderPayload(BaseModel):
    provider: str

class QwenWorkspacePayload(BaseModel):
    workspace: str

@app.get("/api/cloud-asr")
def cloud_status():
    try:
        configured = bool(cloud_settings.get_key()) if sys.platform == "darwin" else False
    except (OSError, subprocess.SubprocessError, ValueError):
        configured = False
    providers = {}
    for provider in sorted(cloud_settings.PROVIDERS):
        try: providers[provider] = bool(cloud_settings.get_key(provider)) if sys.platform == "darwin" else False
        except (OSError, subprocess.SubprocessError, ValueError): providers[provider] = False
    return {"provider": cloud_settings.selection(), "configured": configured, "providers": providers, "supported": sys.platform == "darwin", "qwen_workspace": cloud_settings.settings().get("qwen_workspace", "")}

@app.get("/api/cloud-asr/providers/{provider}/keys")
def cloud_list_keys(provider: str):
    try: return {"keys": cloud_settings.list_keys(provider)}
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(status_code=400, detail="无法读取密钥列表。") from exc

@app.post("/api/cloud-asr/providers/{provider}/keys")
def cloud_add_key(provider: str, body: NamedCloudKeyPayload):
    try: return {"id": cloud_settings.add_key(provider, body.name, body.api_key)}
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(status_code=400, detail=str(exc) if isinstance(exc, ValueError) else "无法保存密钥。") from exc

@app.put("/api/cloud-asr/providers/{provider}/keys/{key_id}/select")
def cloud_choose_key(provider: str, key_id: str):
    try: cloud_settings.select_key(provider, key_id)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(status_code=400, detail=str(exc) if isinstance(exc, ValueError) else "无法选择密钥。") from exc
    return {"ok": True}

@app.put("/api/cloud-asr/providers/{provider}/keys/{key_id}/name")
def cloud_rename_key(provider: str, key_id: str, body: CloudKeyNamePayload):
    try: cloud_settings.rename_key(provider, key_id, body.name)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(status_code=400, detail=str(exc) if isinstance(exc, ValueError) else "无法重命名密钥。") from exc
    return {"ok": True}

@app.delete("/api/cloud-asr/providers/{provider}/keys/{key_id}")
def cloud_remove_named_key(provider: str, key_id: str):
    with store.condition:
        jobs = [copy.deepcopy(job) for job in store.jobs.values()]
    for job in jobs:
        if job.get("status") == "running" and job.get("asr_provider") == provider and (job.get("asr_key_id") or cloud_settings.active_key_id(provider)) == key_id:
            raise HTTPException(status_code=409, detail="该密钥正被运行中的任务使用，请等待任务完成。")
    try: cloud_settings.delete_named_key(provider, key_id)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(status_code=400, detail=str(exc) if isinstance(exc, ValueError) else "无法删除密钥。") from exc
    return {"ok": True}

@app.put("/api/cloud-asr/qwen-workspace")
def cloud_qwen_workspace(body: QwenWorkspacePayload):
    try: cloud_settings.set_qwen_workspace(body.workspace.strip())
    except (ValueError, OSError) as exc: raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True}

@app.put("/api/cloud-asr/providers/{provider}/key")
def cloud_save_provider_key(provider: str, body: CloudKeyPayload):
    try: cloud_settings.save_key(body.api_key, provider)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(status_code=400, detail="无法保存密钥，请检查格式及钥匙串权限。") from exc
    return {"ok": True}

@app.delete("/api/cloud-asr/providers/{provider}/key")
def cloud_delete_provider_key(provider: str):
    key_id = cloud_settings.active_key_id(provider)
    return cloud_remove_named_key(provider, key_id) if key_id else {"ok": True}

@app.put("/api/cloud-asr/key")
def cloud_save_key(body: CloudKeyPayload):
    try:
        cloud_settings.save_key(body.api_key)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(status_code=400, detail="无法保存密钥，请检查格式及钥匙串权限。") from exc
    return {"ok": True}

@app.delete("/api/cloud-asr/key")
def cloud_delete_key():
    return cloud_delete_provider_key("deepgram")

@app.put("/api/cloud-asr/provider")
def cloud_select(body: CloudProviderPayload):
    try:
        if body.provider in cloud_settings.PROVIDERS and not cloud_settings.get_key(body.provider):
            raise ValueError("请先保存对应服务商的 API Key。")
        if body.provider == "qwen" and not cloud_settings.settings().get("qwen_workspace"):
            raise ValueError("请先保存阿里云百炼工作空间 ID。")
        cloud_settings.select(body.provider)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        raise HTTPException(status_code=400, detail=str(exc) if isinstance(exc, ValueError) else "无法选择服务商") from exc
    return {"provider": body.provider}

class UIPreferences(BaseModel):
    recorder_width: int = Field(default=270, ge=250, le=360)


@app.get("/api/ui-preferences")
def get_ui_preferences() -> dict[str, int]:
    data = read_json(PREFERENCES_PATH, {})
    width = data.get("recorder_width", 270) if isinstance(data, dict) else 270
    return {"recorder_width": width if isinstance(width, int) and 250 <= width <= 360 else 270}


@app.put("/api/ui-preferences")
def set_ui_preferences(preferences: UIPreferences) -> dict[str, int]:
    data = {"recorder_width": preferences.recorder_width}
    write_json(PREFERENCES_PATH, data)
    return data

app.add_middleware(
    CORSMiddleware,
    allow_origins=[] if FROZEN else ["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "project_root": str(PROJECT_ROOT),
        "pipeline": str(PIPELINE),
        "external_output_root": str(EXTERNAL_OUTPUT_ROOT),
        "pipeline_available": PIPELINE.is_file(),
    }


@app.get("/api/models")
def list_models() -> dict[str, Any]:
    return model_manager.available_models()

class CustomModelPayload(BaseModel):
    name: str = Field(max_length=80)
    source: str
    location: str = Field(max_length=2048)

@app.post("/api/models/custom")
def add_custom_model(body: CustomModelPayload) -> dict[str, Any]:
    try:
        model_id = model_manager.add_model(body.name, body.source, body.location)
    except (ValueError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"id": model_id, "catalog": model_manager.available_models()}


@app.put("/api/models/{model_id}/select")
def select_model(model_id: str) -> dict[str, Any]:
    try:
        model_manager.select_model(model_id)
        cloud_settings.select("local")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return model_manager.available_models()


@app.post("/api/models/{model_id}/{action}")
def model_operation(model_id: str, action: str) -> dict[str, Any]:
    try:
        model_manager.start_operation(model_id, action)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return model_manager.available_models()


@app.post("/api/shutdown")
def shutdown() -> dict[str, Any]:
    def stop_process() -> None:
        time.sleep(0.25)
        os.kill(os.getpid(), signal.SIGINT)

    threading.Thread(target=stop_process, daemon=True).start()
    return {"ok": True, "message": "本地服务正在退出。"}


def public_project(project: dict[str, Any]) -> dict[str, Any]:
    result = copy.deepcopy(project)
    result["job_count"] = sum(1 for job in store.jobs.values() if job.get("project_id") == project["id"])
    return result


@app.get("/api/projects")
def list_projects() -> list[dict[str, Any]]:
    return sorted((public_project(project) for project in projects.list()), key=lambda item: item.get("updated_at", ""), reverse=True)


@app.post("/api/projects")
def create_project(body: ProjectPayload) -> dict[str, Any]:
    name = clean_task_name(body.name, "未命名项目")
    if not name:
        raise HTTPException(status_code=400, detail="项目名称不能为空。")
    if any(project.get("name") == name for project in projects.list()):
        raise HTTPException(status_code=409, detail="同名项目已存在，请换一个名称。")
    return public_project(projects.create(name))


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str) -> dict[str, Any]:
    try:
        project = projects.delete(project_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="项目不存在。") from exc
    for job_id, job in list(store.jobs.items()):
        if job.get("project_id") == project_id:
            store.update(job_id, project_id=None)
    return {"ok": True, "project": project}


_todo_lock = threading.RLock()
TODO_PATH = DATA_ROOT / "todos.json"


def _todo_data():
    if not TODO_PATH.exists():
        return {"manual": [], "reminders": False}
    data = read_json(TODO_PATH)
    if not isinstance(data, dict) or not isinstance(data.get("manual"), list):
        raise HTTPException(500, "待办数据读取失败，原文件已保留")
    return data


def _todo_rows(data):
    rows = todos.project(data["manual"])
    with store.condition:
        jobs = list(store.jobs.values())
    for job in jobs:
        if job.get("output_dir"):
            summary = load_summary(job)
            if summary:
                rows.extend(todos.project(summary.get("action_items") or [], job))
    return rows


@app.get("/api/todos")
def list_todos():
    with _todo_lock:
        data = _todo_data()
        rows = _todo_rows(data)
        return {
            "items": [row for row in rows if row["todo_state"] == "accepted"],
            "meeting_actions": [row for row in rows if row["todo_state"] != "accepted"],
            "reminders": data.get("reminders", False),
        }


def _todo_origin(request):
    if request.headers.get("x-echonote") != "todos":
        raise HTTPException(403, "请在 EchoNote 中操作")


@app.post("/api/todos")
def change_todo(request: Request, body: todos.Change):
    _todo_origin(request)
    with _todo_lock:
        job = None
        summary = None
        if body.job_id:
            try:
                job = store.get(body.job_id)
            except KeyError:
                raise HTTPException(404, "原文稿已删除") from None
            if body.job_id in _generating:
                raise HTTPException(409, "请等纪要生成完成后再编辑")
            summary = load_summary(job)
            if not summary:
                raise HTTPException(404, "未找到原纪要")
            items = summary["action_items"]
        else:
            data = _todo_data()
            items = data["manual"]
        try:
            todos.edit(items, body)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        if job:
            if not body.remove and all(field is None for field in
                                       (body.task, body.owner, body.deadline, body.done)):
                # Personal review and scheduling must not rewrite exported minutes.
                write_json(summary_paths(job)[0], summary)
            else:
                summary["markdown"] = ai_summary.render_summary_markdown(
                    summary, job.get("task_name", ""), job.get("notes", ""))
                save_summary(job, summary)
        else:
            write_json(TODO_PATH, data)
        return {"summary": summary}


@app.post("/api/todos/reminders")
def todo_reminders(request: Request, enabled: bool | None = None):
    _todo_origin(request)
    with _todo_lock:
        data = _todo_data()
        if enabled is not None:
            data["reminders"] = enabled
            write_json(TODO_PATH, data)
            return {"enabled": enabled}
        now = datetime.now()
        today = now.date().isoformat()
        if (sys.platform == "darwin" and data.get("reminders") and now.hour >= 9
                and data.get("last_reminder") != today):
            try:
                if todos.remind(_todo_rows(data), today):
                    data["last_reminder"] = today
                    write_json(TODO_PATH, data)
            except (OSError, subprocess.SubprocessError) as exc:
                raise HTTPException(503, "无法发送系统通知，请检查 macOS 通知设置") from exc
        return {"enabled": data.get("reminders", False)}


@app.get("/api/jobs")
def list_jobs() -> list[dict[str, Any]]:
    jobs = [public_job(store.get(job_id)) for job_id in list(store.jobs)]
    return sorted(jobs, key=lambda item: item.get("created_at", ""), reverse=True)


@app.post("/api/jobs")
async def create_job(
    file: UploadFile = File(...),
    task_name: str | None = Form(default=None),
    notes: str | None = Form(default=None),
    capture_mode: str | None = Form(default=None),
) -> dict[str, Any]:
    filename = clean_filename(file.filename or "meeting")
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_MEDIA_EXTENSIONS:
        raise HTTPException(
            status_code=415,
            detail="支持音频：m4a、mp3、wav、flac、aac、ogg、opus、wma、aiff、aif、alac、amr、caf；视频：mov、mp4、mkv、avi、webm、flv、m4v、wmv、mpeg、mpg、3gp、ts、mts、m2ts。",
        )
    job_id = uuid.uuid4().hex[:12]
    audio_path = UPLOAD_ROOT / f"{job_id}_{filename}"
    output_dir = OUTPUT_ROOT / job_id
    audio_path.parent.mkdir(parents=True, exist_ok=True)
    with audio_path.open("wb") as target:
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            target.write(chunk)
    media_kind = "video" if suffix in VIDEO_EXTENSIONS else "audio"
    job = store.create(
        filename,
        audio_path,
        output_dir,
        media_kind,
        task_name=task_name,
        notes=notes,
        capture_mode=capture_mode,
    )
    return public_job(job)


@app.post("/api/jobs/from-local-recording")
def create_job_from_local_recording(body: LocalRecordingPayload) -> dict[str, Any]:
    raw_name = str(body.filename or "").strip()
    if not raw_name or Path(raw_name).name != raw_name or Path(raw_name).suffix.lower() != ".wav":
        raise HTTPException(status_code=400, detail="无效的本地录音文件名。")
    source_path = (RECORDINGS_DIR / raw_name).resolve()
    try:
        source_path.relative_to(RECORDINGS_DIR)
    except ValueError as exc:
        raise HTTPException(status_code=403, detail="录音文件路径超出允许目录。") from exc
    if not source_path.is_file() or source_path.stat().st_size <= 44:
        raise HTTPException(status_code=404, detail="未找到有效的本地录音文件，可能未录制到声音。")

    filename = clean_filename(raw_name, "recording.wav")
    job_id = uuid.uuid4().hex[:12]
    audio_path = UPLOAD_ROOT / f"{job_id}_{filename}"
    output_dir = OUTPUT_ROOT / job_id
    audio_path.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(source_path), str(audio_path))
    job = store.create(
        filename,
        audio_path,
        output_dir,
        "audio",
        task_name=body.task_name,
        notes=body.notes,
        capture_mode=body.capture_mode or "dual",
    )
    return public_job(job)


@app.post("/api/jobs/from-url")
@app.post("/api/jobs/from-bilibili")
def create_bilibili_job(body: BilibiliURLPayload) -> dict[str, Any]:
    url, extracted_title = extract_share_url_and_title(body.url)
    token = uuid.uuid4().hex[:12]
    fallback_prefix = "小红书视频" if is_xhs_url(url) else "链接导入"
    chosen_name = clean_task_name(body.task_name, "") or extracted_title or f"{fallback_prefix} {token}"
    job = store.create(
        f"link_{token}.m4a",
        UPLOAD_ROOT / f"{token}_pending.m4a",
        OUTPUT_ROOT / token,
        "video",
        task_name=chosen_name,
    )
    job_id = str(job["id"])
    store.update(
        job_id,
        output_dir=str(OUTPUT_ROOT / job_id),
        source_url=url,
        cleanup_source=True,
        status="running",
        started_at=now_iso(),
    )
    thread = threading.Thread(target=download_bilibili_job, args=(job_id,), daemon=True)
    thread.start()
    return public_job(store.get(job_id))


@app.post("/api/collections/from-bilibili")
def create_bilibili_collection(body: BilibiliCollectionPayload) -> dict[str, Any]:
    extracted_url, extracted_title = extract_share_url_and_title(body.url)
    url = normalize_bilibili_collection_url(extracted_url)
    if not is_bilibili_url(url):
        raise HTTPException(status_code=422, detail="请输入 bilibili.com 或 b23.tv 的视频链接。")
    token = uuid.uuid4().hex[:12]
    custom_name = bool(body.task_name and body.task_name.strip())
    task_name = clean_task_name(body.task_name, "") or extracted_title or f"B站合集 {token}"
    job = store.create(
        f"collection_{token}.pending",
        UPLOAD_ROOT / f"{token}_collection.pending",
        OUTPUT_ROOT / token,
        "collection",
        task_name=task_name,
    )
    job_id = str(job["id"])
    store.update(
        job_id,
        job_type="collection",
        source_url=url,
        status="running",
        started_at=now_iso(),
        task_name_custom=custom_name,
        collection_folder_name=task_name,
        collection_children=[],
        collection_total=0,
        collection_completed=0,
        collection_failed=0,
    )
    thread = threading.Thread(target=run_bilibili_collection_job, args=(job_id,), daemon=True)
    thread.start()
    return public_job(store.get(job_id))


@app.post("/api/archives")
def create_archive(body: ArchivePayload) -> dict[str, Any]:
    folder_name = clean_task_name(body.name, "归档")
    destination = materialize_archive_exports(folder_name, body.job_ids)
    return {
        "id": folder_name,
        "name": folder_name,
        "path": str(destination),
        "windows_path": windows_path(destination),
        "job_ids": body.job_ids,
    }


@app.post("/api/archives/{archive_id}/open-local")
def open_archive_local(archive_id: str) -> dict[str, Any]:
    directory = safe_archive_directory(archive_id)
    if not directory.is_dir():
        raise HTTPException(status_code=404, detail="归档文件夹不存在。")
    native_path = open_local_path(directory)
    return {"ok": True, "path": str(directory), "windows_path": native_path}


@app.put("/api/jobs/{job_id}/name")
def update_job_name(job_id: str, body: TaskNamePayload) -> dict[str, Any]:
    try:
        job = store.get(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    fallback = clean_task_name(Path(str(job.get("audio_filename", "meeting"))).stem)
    name = clean_task_name(body.name, fallback)
    old_stem = clean_task_name(str(job.get("export_stem") or job.get("task_name") or fallback), fallback)
    updated = store.update(job_id, task_name=name, export_stem=name, previous_export_stem=old_stem if old_stem != name else "")
    if canonical_path(updated).is_file():
        materialize_job_exports(updated)
        store.update(job_id, previous_export_stem="")
    store.emit(job_id, f"任务名称已更新为：{name}", kind="editor")
    return public_job(store.get(job_id))


def normalize_project_id(project_id: str | None) -> str | None:
    normalized = str(project_id or "").strip() or None
    if normalized is not None:
        try:
            projects.get(normalized)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="自定义合集不存在。") from exc
    return normalized


def ensure_project_movable(job: dict[str, Any]) -> None:
    if job.get("job_type") == "collection" or job.get("collection_id"):
        raise HTTPException(status_code=400, detail="B站合集及其分集不能移动到自定义合集。")


@app.put("/api/jobs/project")
def assign_jobs_project(body: BulkProjectAssignmentPayload) -> dict[str, Any]:
    job_ids = list(dict.fromkeys(str(job_id).strip() for job_id in body.job_ids if str(job_id).strip()))
    if not job_ids:
        raise HTTPException(status_code=400, detail="请至少选择一个转写任务。")
    project_id = normalize_project_id(body.project_id)
    selected_jobs: list[dict[str, Any]] = []
    for job_id in job_ids:
        try:
            selected_job = store.get(job_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=f"任务不存在：{job_id}") from exc
        ensure_project_movable(selected_job)
        selected_jobs.append(selected_job)
    updated = [public_job(store.update(job["id"], project_id=project_id)) for job in selected_jobs]
    return {"jobs": updated}


@app.put("/api/jobs/{job_id}/project")
def assign_job_project(job_id: str, body: ProjectAssignmentPayload) -> dict[str, Any]:
    try:
        current_job = store.get(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    ensure_project_movable(current_job)
    project_id = normalize_project_id(body.project_id)
    return public_job(store.update(job_id, project_id=project_id))


@app.delete("/api/jobs/{job_id}")
def delete_job(job_id: str) -> dict[str, Any]:
    _check_speaker_idle(job_id)
    try:
        job = store.get(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    child_jobs: list[dict[str, Any]] = []
    if job.get("job_type") == "collection":
        for child_id in job.get("collection_children", []):
            if store.exists(str(child_id)):
                child_jobs.append(store.get(str(child_id)))
    if job.get("status") == "running" or any(child.get("status") == "running" for child in child_jobs):
        raise HTTPException(status_code=409, detail="任务正在运行，请等待结束后再删除。")
    try:
        for child in child_jobs:
            remove_job_files(child)
            store.delete(str(child["id"]))
        remove_job_files(job)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"清理任务文件失败：{exc}") from exc
    try:
        store.delete(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    return {"ok": True, "id": job_id}


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> dict[str, Any]:
    try:
        return public_job(store.get(job_id))
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc


@app.post("/api/jobs/{job_id}/start")
def start_job_endpoint(job_id: str, resume: bool = Query(True)) -> dict[str, Any]:
    _check_speaker_idle(job_id)
    _speaker_tasks.pop(job_id, None)
    try:
        return public_job(start_job(job_id, resume))
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc


@app.get("/api/jobs/{job_id}/events")
def job_events(job_id: str, after: int = Query(0, ge=0)) -> StreamingResponse:
    if not store.exists(job_id):
        raise HTTPException(status_code=404, detail="任务不存在。")

    def stream():
        cursor = after
        while True:
            with store.condition:
                events, status = store.events_after(job_id, cursor)
                if not events and status not in {"completed", "failed", "interrupted"}:
                    store.condition.wait(timeout=1.0)
                    events, status = store.events_after(job_id, cursor)
            for event in events:
                cursor = max(cursor, int(event.get("seq", cursor)))
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
            if status in {"completed", "failed", "interrupted"} and not events:
                break
            if status in {"completed", "failed", "interrupted"}:
                with store.condition:
                    remaining, _ = store.events_after(job_id, cursor)
                if not remaining:
                    break

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


@app.get("/api/jobs/{job_id}/data")
def get_job_data(job_id: str) -> dict[str, Any]:
    try:
        return load_bundle(store.get(job_id))
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc


@app.get("/api/jobs/{job_id}/audio")
def get_job_audio(job_id: str) -> FileResponse:
    try:
        job = store.get(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    path = Path(str(job["audio_path"]))
    if not path.is_file():
        raise HTTPException(status_code=404, detail="上传音频不存在。")
    return FileResponse(path, media_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream", filename=path.name)


_speaker_tasks: dict[str, dict] = {}
_speaker_lock = threading.Lock()


def _refined(job):
    return Path(job["output_dir"]) / "work" / "speaker-refined.json"


def transcript(job):
    path = canonical_path(job)
    refined = read_json(_refined(job))
    if isinstance(refined, dict) and path.is_file() and refined.get("source_digest") == hashlib.sha256(path.read_bytes()).hexdigest():
        return refined
    return read_json(path)


def _check_speaker_idle(job_id):
    if _speaker_tasks.get(job_id, {}).get("running"):
        raise HTTPException(409, "请等发言人分析完成。")


@app.get("/api/jobs/{job_id}/speakers")
def speaker_status(job_id: str):
    from backend.speaker_refine import ready
    return {"ready": ready(model_manager.MODEL_ROOT), **_speaker_tasks.get(job_id, {})}


def _analyze(job, count):
    job_id = job["id"]
    message = "分析未完成，请检查模型、音频和可用内存。"
    try:
        target = _refined(job)
        target.parent.mkdir(parents=True, exist_ok=True)
        command = ([sys.executable, "speakers"] if FROZEN else
                   [str(PROJECT_ROOT / ".venv-asr/bin/python"), "-m", "backend.speaker_refine"])
        command += [str(canonical_path(job)), str(job.get("audio_path") or ""), str(target),
                    str(model_manager.MODEL_ROOT), str(count)]
        with subprocess.Popen(command, cwd=PROJECT_ROOT, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, text=True, errors="replace",
                              env={**os.environ, "HF_HUB_DISABLE_TELEMETRY": "1"}) as process:
            for line in process.stdout:
                if line.startswith(("下载 ", "分析声纹", "对齐文字")):
                    _speaker_tasks[job_id] = {"running": True, "message": line.strip()}
                elif line.startswith("ValueError: "):
                    message = line[12:].strip()[:120]
            if process.wait():
                if _speaker_tasks[job_id]["message"].startswith("下载"):
                    message = "模型下载失败，请检查 GitHub 和 Hugging Face 连接后重试。"
                _speaker_tasks[job_id] = {"error": message}
                return
        result = {"done": True}
        try:
            materialize_job_exports(store.get(job_id))
        except Exception:
            result["error"] = "发言人已更新，本地导出失败。可从文稿重新导出。"
        _speaker_tasks[job_id] = result
    except Exception as exc:
        _speaker_tasks[job_id] = {"error": f"{message}（{type(exc).__name__}）"}


@app.post("/api/jobs/{job_id}/speakers")
def start_speakers(job_id: str, request: Request, count: int = Query(0, ge=0)):
    if request.headers.get("x-echonote") != "speakers":
        raise HTTPException(403, "请从文稿页启动。")
    try:
        job = store.get(job_id)
    except KeyError:
        raise HTTPException(404, "任务不存在。") from None
    raw = read_json(canonical_path(job), {})
    if (sys.platform != "darwin" or job.get("status") != "completed" or not raw.get("segments")
            or not all(s.get("timestamp_quality") == "chunk" for s in raw["segments"])):
        raise HTTPException(409, "仅支持已完成的 Mac 本地分段文稿。")
    if not (_refined(job).parent / "normalized.wav").is_file() and not Path(job.get("audio_path") or "").is_file():
        raise HTTPException(409, "找不到音频，请重新导入。")
    if count > max(1, raw["metadata"]["duration_seconds"] / .2):
        raise HTTPException(400, "录音太短，无法分出这么多发言人。")
    with _speaker_lock:
        if any(t.get("running") for t in _speaker_tasks.values()):
            raise HTTPException(409, "已有发言人分析任务，请稍后再试。")
        if any(":word" in k for k in load_layer(job)[1]):
            raise HTTPException(409, "已校对细分段落。请先恢复这些段落的自动归属，避免覆盖手动修改。")
        _speaker_tasks[job_id] = {"running": True, "message": "准备本地模型"}
        threading.Thread(target=_analyze, args=(job, count), daemon=True).start()
    return speaker_status(job_id)


@app.put("/api/jobs/{job_id}/aliases")
def update_aliases(job_id: str, body: AliasPayload) -> dict[str, Any]:
    _check_speaker_idle(job_id)
    try:
        job = store.get(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    aliases = {str(key): str(value).strip() for key, value in body.aliases.items() if str(value).strip()}
    path, _ = layer_paths(job)
    write_json(path, aliases)
    materialized = materialize_job_exports(store.get(job_id))
    store.emit(job_id, "已保存 speaker_aliases.json", kind="editor")
    return {"aliases": aliases, "local_output_dir": str(materialized)}


@app.put("/api/jobs/{job_id}/corrections")
def update_corrections(job_id: str, body: CorrectionPayload) -> dict[str, Any]:
    _check_speaker_idle(job_id)
    try:
        job = store.get(job_id)
        payload = transcript(job)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=409, detail="canonical JSON 尚未生成。")
    valid_ids = {str(item.get("id")) for item in payload.get("segments", [])}
    valid_ids.update(str(s["parent_id"]) for s in payload["segments"] if "parent_id" in s)
    corrections: dict[str, str] = {}
    for key, value in body.corrections.items():
        speaker = str(value).strip()
        if str(key) not in valid_ids:
            raise HTTPException(status_code=400, detail=f"segment {key} 不存在。")
        if not SPEAKER_RE.match(speaker):
            raise HTTPException(status_code=400, detail="修正 speaker 必须是 Speaker N 或 Unknown。")
        corrections[str(key)] = speaker
    alias_path, path = layer_paths(job)
    if body.aliases is not None:
        write_json(alias_path, {k: v.strip() for k, v in body.aliases.items() if v.strip()})
    write_json(path, corrections)
    materialized = materialize_job_exports(store.get(job_id))
    store.emit(job_id, "已保存 segment_corrections.json", kind="editor")
    return {"corrections": corrections, "local_output_dir": str(materialized)}


class SummaryServiceAction(BaseModel):
    action: str
    client: str = ""
    address: str = ""


@app.post("/api/ai-summary/service")
def summary_service(request: Request, body: SummaryServiceAction) -> dict[str, Any]:
    if request.headers.get("x-echonote") != "summary":
        raise HTTPException(status_code=403, detail="请在 EchoNote 中操作。")
    try:
        if body.action == "startup":
            from backend.codex_cache import display_cache
            preview = display_cache.preview()
            config = ai_summary.get_public_config(preview_client=preview["client"] if preview else "")
            return {"config": config, "preview": preview}
        if body.action in ("ollama", "start-ollama"):
            return ollama_local.discover(body.address, body.action == "start-ollama")
        if body.action in ("status", "login", "logout", "quota-read"):
            from backend.codex_quota import run
            return run("read" if body.action == "quota-read" else body.action, body.client)
        if body.action == "model-info":
            cfg = ai_summary.get_public_config()
            if cfg["provider"] != "chatgpt" or not cfg["configured"]:
                raise ValueError("请先登录 ChatGPT 并保存模型。")
            return {"model": chatgpt_login.model_info(cfg["chatgpt_client"], cfg["model"])}
        if body.action == "models":
            return {"models": chatgpt_login.models(body.client)}
        if body.action == "usage":
            chatgpt_login._browser("https://chatgpt.com/settings/usage")
            return {}
        raise ValueError("未知账号操作。")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (ImportError, OSError, KeyError):
        raise HTTPException(status_code=503, detail="登录组件不可用，请检查本地环境和存储权限。") from None


@app.get("/api/ai-summary/config")
def get_ai_summary_config() -> dict[str, Any]:
    return ai_summary.get_public_config()


@app.put("/api/ai-summary/config")
def put_ai_summary_config(body: AISummaryConfigPayload) -> dict[str, Any]:
    try:
        return ai_summary.update_config(
            provider=body.provider,
            base_url=body.base_url,
            model=body.model,
            api_key=body.api_key,
            clear_api_key=body.clear_api_key,
            default_template=body.default_template,
            reasoning_effort=body.reasoning_effort,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/ai-summary/test")
def test_ai_summary_connection() -> dict[str, Any]:
    try:
        return ai_summary.test_connection()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.put("/api/jobs/{job_id}/notes")
def update_job_notes(job_id: str, body: JobNotesPayload) -> dict[str, Any]:
    try:
        job = store.get(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    cleaned = body.notes.strip()[:12000]
    updated = store.update(job_id, notes=cleaned)
    return {"ok": True, "notes": updated.get("notes", "")}


@app.get("/api/jobs/{job_id}/summary")
def get_job_summary(job_id: str) -> dict[str, Any]:
    try:
        job = store.get(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    return {"summary": load_summary(job), "notes": str(job.get("notes") or "")}


_summary_lock = threading.Lock()
_generating: set[str] = set()


def _generate_once(job_id, body, emit=None):
    with _summary_lock:
        if job_id in _generating:
            raise HTTPException(409, "本篇纪要正在生成。")
        _generating.add(job_id)
    try:
        return _generate(job_id, body, emit)
    finally:
        with _summary_lock:
            _generating.discard(job_id)


@app.post("/api/jobs/{job_id}/summary/stream")
def stream_summary(job_id: str, body: AISummaryGeneratePayload):
    events = queue.Queue()
    start = time.monotonic()

    def generate():
        try:
            events.put({"result": _generate_once(job_id, body, events.put)})
        except HTTPException as exc:
            events.put({"error": exc.detail})
        except Exception:
            events.put({"error": "纪要生成失败，请检查模型连接。"})

    def lines():
        threading.Thread(target=generate, daemon=True).start()
        while True:
            try:
                event = events.get(timeout=1)
            except queue.Empty:
                event = {}
            event["elapsed"] = round(time.monotonic() - start, 1)
            yield json.dumps(event, ensure_ascii=False) + "\n"
            if "result" in event or "error" in event:
                break

    return StreamingResponse(lines(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})


@app.post("/api/jobs/{job_id}/summary/generate")
def generate_job_summary(job_id: str, body: AISummaryGeneratePayload) -> dict[str, Any]:
    return _generate_once(job_id, body)


def _generate(job_id, body, emit):
    try:
        job = store.get(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    payload = transcript(job)
    if not isinstance(payload, dict):
        raise HTTPException(status_code=409, detail="转写结果尚未完成，暂时无法生成 AI 纪要。")

    notes_text = body.notes.strip()[:12000] if body.notes is not None else str(job.get("notes") or "")
    if body.notes is not None and notes_text != str(job.get("notes") or ""):
        job = store.update(job_id, notes=notes_text)

    aliases, corrections = load_layer(job)
    segments = effective_segments(payload, aliases, corrections)
    template = body.template or ai_summary.get_public_config().get("default_template", "meeting")
    try:
        summary = ai_summary.generate_summary(
            emit=emit, think=body.think, reasoning_effort=body.reasoning_effort,
            segments=segments,
            task_name=str(job.get("task_name") or ""),
            notes=notes_text,
            template=template,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    with _todo_lock:
        previous = load_summary(job) or {}
        summary["action_items"] = todos.reconcile(
            previous.get("action_items") or [], summary.get("action_items") or [])
        summary["markdown"] = ai_summary.render_summary_markdown(
            summary, job.get("task_name", ""), notes_text)
        saved = save_summary(job, summary)
    store.emit(job_id, "已生成 AI 会议纪要", kind="editor")
    return {"summary": saved, "notes": notes_text}


@app.put("/api/jobs/{job_id}/summary")
def update_job_summary(job_id: str, body: AISummaryUpdatePayload) -> dict[str, Any]:
    with _todo_lock:
        return _update_job_summary(job_id, body)


def _update_job_summary(job_id: str, body: AISummaryUpdatePayload) -> dict[str, Any]:
    try:
        job = store.get(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    existing = load_summary(job)
    if existing is None:
        raise HTTPException(status_code=404, detail="尚未生成 AI 纪要。")

    if body.overview is not None:
        existing["overview"] = body.overview.strip()
    if body.key_points is not None:
        existing["key_points"] = [str(x).strip() for x in body.key_points if str(x).strip()]
    if body.decisions is not None:
        existing["decisions"] = [str(x).strip() for x in body.decisions if str(x).strip()]
    if body.action_items is not None:
        cleaned_items = []
        previous = {a["id"]: a for a in existing.get("action_items", []) if a.get("id")}
        for idx, item in enumerate(body.action_items, start=1):
            task = str(item.get("task") or "").strip()
            if not task:
                continue
            # Summary edits must not implicitly confirm a new action or reset a decision.
            old = previous.pop(str(item.get("id") or ""), {})
            cleaned_items.append(
                {
                    **{k: old[k] for k in ("todo_state", "planned_for", "original_action") if k in old},
                    "id": str(item.get("id") or f"ai-{idx}"),
                    "task": task,
                    "owner": str(item.get("owner") or "").strip(),
                    "deadline": str(item.get("deadline") or "").strip(),
                    "done": bool(item.get("done", False)),
                }
            )
        existing["action_items"] = cleaned_items
    if body.topics is not None:
        existing["topics"] = body.topics

    existing["markdown"] = ai_summary.render_summary_markdown(
        existing,
        task_name=str(job.get("task_name") or ""),
        notes=str(job.get("notes") or ""),
    )
    saved = save_summary(job, existing)
    return {"summary": saved}


@app.get("/api/jobs/{job_id}/download/{fmt}")
def download_job(job_id: str, fmt: str) -> Response:
    return content_response(*job_export(job_id, fmt))


def save_download(directory: Path, content: str, filename: str) -> Path:
    name = Path(filename)
    if name.name != filename or not name.suffix:
        raise ValueError("Invalid export filename")
    # Reserve a unique name even if two windows export at the same time.
    for index in range(10000):
        suffix = f" ({index})" if index else ""
        stem = name.stem.encode("utf-8")[:230].decode("utf-8", "ignore")
        target = directory / f"{stem}{suffix}{name.suffix}"
        try:
            with target.open("xb") as stream:
                stream.write(content.encode("utf-8"))
            return target
        except FileExistsError:
            continue
    raise HTTPException(409, "同名文件过多，请更改标题后重试。")


@app.post("/api/jobs/{job_id}/export/{fmt}")
def export_to_downloads(job_id: str, fmt: str, request: Request):
    if sys.platform != "darwin" or request.headers.get("x-echonote") != "export":
        raise HTTPException(403, "请在 Mac 桌面版中导出。")
    try:
        content, _, filename = job_export(job_id, fmt, mirror=False)
        target = save_download(Path.home() / "Downloads", content, filename)
    except OSError as exc:
        raise HTTPException(500, "导出失败，请检查下载文件夹权限和可用空间。") from exc
    return {"filename": target.name}


def job_export(job_id: str, fmt: str, mirror: bool = True) -> tuple[str, str, str]:
    try:
        job = store.get(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    if fmt.lower() == "summary":
        summary = load_summary(job)
        if not summary:
            raise HTTPException(status_code=404, detail="尚未生成 AI 纪要。")
        md_text = str(
            summary.get("markdown")
            or ai_summary.render_summary_markdown(
                summary,
                task_name=str(job.get("task_name") or ""),
                notes=str(job.get("notes") or ""),
            )
        )
        stem = clean_task_name(str(job.get("export_stem") or job.get("task_name") or "meeting"))
        return md_text, "text/markdown; charset=utf-8", f"{stem}_纪要.md"
    payload = transcript(job)
    if not isinstance(payload, dict):
        raise HTTPException(status_code=409, detail="canonical JSON 尚未生成。")
    if mirror:
        materialize_job_exports(job)
    aliases, corrections = load_layer(job)
    content, media_type, filename = render_exports(
        payload,
        aliases,
        corrections,
        fmt.lower(),
        export_stem=str(job.get("export_stem") or job.get("task_name") or "meeting"),
        task_name=str(job.get("task_name") or ""),
    )
    return content, media_type, filename


@app.post("/api/jobs/{job_id}/open-local")
def open_job_local(job_id: str, fmt: str = Query("folder")) -> dict[str, Any]:
    try:
        job = store.get(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="任务不存在。") from exc
    directory = materialize_job_exports(job)
    if fmt.lower() == "folder":
        target = directory
    else:
        allowed_formats = {"json", "md"} if job.get("collection_id") else {"json", "md", "txt", "srt"}
        if fmt.lower() not in allowed_formats:
            raise HTTPException(status_code=400, detail="不支持的本地结果格式。")
        payload = transcript(job)
        aliases, corrections = load_layer(job)
        _, _, filename = render_exports(
            payload,
            aliases,
            corrections,
            fmt.lower(),
            export_stem=str(job.get("export_stem") or job.get("task_name") or "meeting"),
            task_name=str(job.get("task_name") or ""),
        )
        target = directory / fmt.lower() / filename if job.get("collection_id") else directory / filename
    native_path = open_local_path(target)
    return {"ok": True, "path": str(target), "windows_path": native_path}


@app.get("/api/meetings")
def list_external_meetings() -> list[dict[str, Any]]:
    if not EXTERNAL_OUTPUT_ROOT.is_dir():
        return []
    meetings: list[dict[str, Any]] = []
    for directory in sorted((path for path in EXTERNAL_OUTPUT_ROOT.iterdir() if path.is_dir()), key=lambda item: item.name):
        try:
            _, payload = external_payload(directory.name)
        except HTTPException:
            continue
        meetings.append(
            {
                "id": directory.name,
                "name": payload.get("metadata", {}).get("source_file", directory.name),
                "duration_seconds": payload.get("metadata", {}).get("duration_seconds"),
                "segment_count": len(payload.get("segments", [])),
                "kind": "existing",
            }
        )
    return meetings


@app.delete("/api/meetings/{meeting_id:path}")
def delete_external_meeting(meeting_id: str) -> dict[str, Any]:
    directory = _find_external_dir(meeting_id)
    if directory is None:
        return {"ok": True, "id": meeting_id, "already_missing": True}
    try:
        shutil.rmtree(directory)
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"清理本地结果失败：{exc}") from exc
    return {"ok": True, "id": meeting_id}


@app.get("/api/meetings/{meeting_id:path}/data")
def get_external_data(meeting_id: str) -> dict[str, Any]:
    directory, payload = external_payload(meeting_id)
    check = read_json(directory / "FINAL_TRANSCRIPT_CHECK.json", {"segments": []})
    aliases = read_json(directory / "speaker_aliases.json", {})
    corrections = read_json(directory / "segment_corrections.json", {})
    return {
        "meeting": payload,
        "segments": effective_segments(payload, aliases if isinstance(aliases, dict) else {}, corrections if isinstance(corrections, dict) else {}),
        "review": check,
        "aliases": aliases if isinstance(aliases, dict) else {},
        "corrections": corrections if isinstance(corrections, dict) else {},
        "external_id": meeting_id,
    }


@app.get("/api/meetings/{meeting_id:path}/audio")
def get_external_audio(meeting_id: str) -> FileResponse:
    _, payload = external_payload(meeting_id)
    path = external_audio(payload)
    return FileResponse(path, media_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream", filename=path.name)


@app.get("/api/meetings/{meeting_id:path}/download/{fmt}")
def download_external(meeting_id: str, fmt: str) -> Response:
    directory, payload = external_payload(meeting_id)
    aliases = read_json(directory / "speaker_aliases.json", {})
    corrections = read_json(directory / "segment_corrections.json", {})
    content, media_type, filename = render_exports(
        payload,
        aliases if isinstance(aliases, dict) else {},
        corrections if isinstance(corrections, dict) else {},
        fmt.lower(),
    )
    return content_response(content, media_type, filename)


@app.post("/api/meetings/{meeting_id:path}/open-local")
def open_external_local(meeting_id: str, fmt: str = Query("folder")) -> dict[str, Any]:
    directory = materialize_external_exports(meeting_id)
    if fmt.lower() == "folder":
        target = directory
    else:
        if fmt.lower() not in {"json", "md", "txt", "srt"}:
            raise HTTPException(status_code=400, detail="不支持的本地结果格式。")
        _, payload = external_payload(meeting_id)
        aliases = read_json(directory / "speaker_aliases.json", {})
        corrections = read_json(directory / "segment_corrections.json", {})
        _, _, filename = render_exports(
            payload,
            aliases if isinstance(aliases, dict) else {},
            corrections if isinstance(corrections, dict) else {},
            fmt.lower(),
        )
        target = directory / filename
    native_path = open_local_path(target)
    return {"ok": True, "path": str(target), "windows_path": native_path}


if FRONTEND_DIST.is_dir():
    from fastapi.staticfiles import StaticFiles

    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")


@app.get("/{path:path}")
def frontend(path: str) -> Response:
    if not FRONTEND_DIST.is_dir():
        raise HTTPException(status_code=404, detail="前端尚未构建，请在 frontend 目录运行 npm run build。")
    requested = (FRONTEND_DIST / path).resolve()
    if requested != FRONTEND_DIST and FRONTEND_DIST not in requested.parents:
        raise HTTPException(status_code=404, detail="资源不存在。")
    if requested.is_file():
        return FileResponse(requested)
    return FileResponse(FRONTEND_DIST / "index.html")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("backend.app:app", host=os.getenv("HOST", "127.0.0.1"), port=int(os.getenv("PORT", "8000")), reload=False)
