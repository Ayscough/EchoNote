"""Cloud transcription adapters. This module does not persist or select credentials."""
from __future__ import annotations

import http.client
import json
import mimetypes
from pathlib import Path
from typing import Any


class CloudASRError(RuntimeError):
    """An error safe to surface without including a provider credential."""


def deepgram_transcribe(path: Path, api_key: str, *, timeout: int = 600) -> dict[str, Any]:
    """Upload a recording to Deepgram and normalize its actual utterance timestamps."""
    if not api_key or "\n" in api_key or "\r" in api_key:
        raise CloudASRError("Deepgram API 密钥无效")
    if not path.is_file() or path.stat().st_size == 0:
        raise CloudASRError("音频文件不存在或为空")
    content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    connection = http.client.HTTPSConnection("api.deepgram.com", timeout=timeout)
    try:
        connection.putrequest("POST", "/v1/listen?model=nova-3&language=multi&smart_format=true&utterances=true")
        connection.putheader("Authorization", "Token " + api_key)
        connection.putheader("Content-Type", content_type)
        connection.putheader("Content-Length", str(path.stat().st_size))
        connection.endheaders()
        with path.open("rb") as source:
            while chunk := source.read(1024 * 1024):
                connection.send(chunk)
        response = connection.getresponse()
        body = response.read(64 * 1024 * 1024 + 1)
        if response.status < 200 or response.status >= 300:
            raise CloudASRError(f"Deepgram 请求失败（HTTP {response.status}），请检查密钥、配额和服务状态")
        if len(body) > 64 * 1024 * 1024:
            raise CloudASRError("Deepgram 返回的数据过大")
        try:
            result = json.loads(body)
            utterances = result["results"].get("utterances", [])
            segments = []
            for utterance in utterances:
                text = str(utterance.get("transcript", "")).strip()
                if text:
                    segments.append({"id": f"seg_{len(segments)+1:05d}", "start": float(utterance["start"]), "end": float(utterance["end"]), "speaker": "Unknown", "speaker_confidence": 0.0, "text": text, "timestamp_quality": "utterance", "alignment_units": []})
            if not segments:
                raise CloudASRError("未收到带时间信息的转写结果")
            return {"metadata": {"source_file": str(path), "source_stem": path.stem, "duration_seconds": float(result.get("metadata", {}).get("duration", segments[-1]["end"])), "language": "auto", "asr_model": "Deepgram Nova-3", "timestamp_resolution_note": "时间由 Deepgram 返回，按语句分段。", "diarization": {"speaker_count": 0, "speaker_count_verified": False, "overlap_supported": False, "status": "not_available"}}, "segments": segments}
        except (KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
            raise CloudASRError("Deepgram 返回了无法解析的转写结果") from exc
    except (OSError, http.client.HTTPException) as exc:
        raise CloudASRError("无法连接 Deepgram，请检查网络后重试") from exc
    finally:
        connection.close()


MULTIPART_PROVIDERS = {
    "openai": ("api.openai.com", "/v1/audio/transcriptions", "gpt-transcribe", "OpenAI GPT-Transcribe"),
    "groq": ("api.groq.com", "/openai/v1/audio/transcriptions", "whisper-large-v3-turbo", "Groq Whisper Large V3 Turbo"),
}


def multipart_transcribe(path: Path, api_key: str, provider: str, *, timeout: int = 600) -> dict[str, Any]:
    """Transcribe a <=25 MB file with a provider's documented Whisper endpoint."""
    import secrets
    if provider not in MULTIPART_PROVIDERS:
        raise CloudASRError("未知语音服务商")
    if not api_key or "\n" in api_key or "\r" in api_key:
        raise CloudASRError("API 密钥无效")
    if not path.is_file() or not path.stat().st_size:
        raise CloudASRError("音频文件不存在或为空")
    if path.stat().st_size > 25_000_000:
        raise CloudASRError("音频超过 25 MB；当前服务暂不支持自动分段，请压缩文件或使用本地模型。")
    if path.suffix.lower() not in {".flac", ".mp3", ".mp4", ".mpeg", ".mpga", ".m4a", ".ogg", ".wav", ".webm"}:
        raise CloudASRError("该服务暂不支持此文件格式，请转换为 MP3、M4A 或 WAV。")
    host, endpoint, model, label = MULTIPART_PROVIDERS[provider]
    boundary = "meetingasr" + secrets.token_hex(16)
    def field(name: str, value: str) -> bytes:
        return f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
    prefix = (field("model", model) + field("response_format", "json" if provider == "openai" else "verbose_json") +
              f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio{path.suffix.lower()}"\r\nContent-Type: {mimetypes.guess_type(path.name)[0] or "application/octet-stream"}\r\n\r\n'.encode())
    suffix = f'\r\n--{boundary}--\r\n'.encode()
    connection = http.client.HTTPSConnection(host, timeout=timeout)
    try:
        connection.putrequest("POST", endpoint)
        connection.putheader("Authorization", "Bearer " + api_key)
        connection.putheader("Content-Type", "multipart/form-data; boundary=" + boundary)
        connection.putheader("Content-Length", str(len(prefix) + path.stat().st_size + len(suffix)))
        connection.endheaders()
        connection.send(prefix)
        with path.open("rb") as source:
            while chunk := source.read(1024 * 1024): connection.send(chunk)
        connection.send(suffix)
        response = connection.getresponse()
        body = response.read(16 * 1024 * 1024 + 1)
        if response.status < 200 or response.status >= 300:
            raise CloudASRError(f"{label} 请求失败（HTTP {response.status}），请检查密钥、额度和音频格式。")
        if len(body) > 16 * 1024 * 1024: raise CloudASRError("云端返回的数据过大")
        try:
            data = json.loads(body)
            segments = []
            if provider == "openai" and str(data.get("text", "")).strip():
                import subprocess
                try:
                    probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(path)], capture_output=True, text=True, timeout=30, check=True)
                    duration = float(probe.stdout.strip())
                    if not 0 < duration < 864000: raise ValueError("invalid duration")
                except (OSError, subprocess.SubprocessError, ValueError) as exc:
                    raise CloudASRError("无法读取音频时长，无法为完整转写设置边界。") from exc
                segments.append({"id": "seg_00001", "start": 0.0, "end": duration, "speaker": "Unknown", "speaker_confidence": 0.0, "text": str(data["text"]).strip(), "timestamp_quality": "chunk", "alignment_units": []})
            for item in data.get("segments", []):
                text = str(item.get("text", "")).strip()
                if text:
                    segments.append({"id": f"seg_{len(segments)+1:05d}", "start": float(item["start"]), "end": float(item["end"]), "speaker": "Unknown", "speaker_confidence": 0.0, "text": text, "timestamp_quality": "utterance", "alignment_units": []})
            if not segments: raise CloudASRError("云端未返回带时间信息的转写结果。")
            return {"metadata": {"source_file": str(path), "source_stem": path.stem, "duration_seconds": float(data.get("duration") or segments[-1]["end"]), "language": data.get("language") or "auto", "asr_model": label, "timestamp_resolution_note": "仅提供整段音频起止，非逐句时间戳。" if provider == "openai" else "时间由服务商返回，按语句分段。", "diarization": {"speaker_count": 0, "speaker_count_verified": False, "overlap_supported": False, "status": "not_available"}}, "segments": segments}
        except (KeyError, TypeError, ValueError) as exc:
            raise CloudASRError("云端返回了无法解析的转写结果") from exc
    except (OSError, http.client.HTTPException) as exc:
        raise CloudASRError(f"无法连接 {label}，请检查网络后重试") from exc
    finally:
        connection.close()


def qwen_transcribe(path: Path, api_key: str, workspace: str, *, timeout: int = 600) -> dict[str, Any]:
    """Qwen short-file API; audio is normalized locally and has a 5-minute limit."""
    import base64
    import re
    import subprocess
    import tempfile
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,61}[a-z0-9]", workspace):
        raise CloudASRError("请先配置有效的阿里云百炼工作空间 ID")
    if not api_key or "\n" in api_key or "\r" in api_key:
        raise CloudASRError("阿里云 API Key 无效")
    if not path.is_file() or path.stat().st_size == 0:
        raise CloudASRError("音频文件不存在或为空")
    try:
        probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(path)], capture_output=True, text=True, check=True, timeout=30)
        duration = float(probe.stdout.strip())
        if not 0 < duration <= 300: raise CloudASRError("千问当前仅支持 5 分钟以内的音频；长录音请使用本地模型或 Deepgram。")
        with tempfile.TemporaryDirectory(prefix="meeting-asr-qwen-") as directory:
            wav = Path(directory) / "audio.wav"
            subprocess.run(["ffmpeg", "-nostdin", "-y", "-v", "error", "-i", str(path), "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(wav)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=120)
            encoded = base64.b64encode(wav.read_bytes()).decode("ascii")
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        raise CloudASRError("无法读取或转换音频，请检查文件与 ffmpeg。") from exc
    body = json.dumps({"model": "qwen-audio-3.1-asr-flash", "input": {"messages": [{"role": "user", "content": [{"type": "input_audio", "input_audio": {"data": "data:audio/wav;base64," + encoded}}]}]}, "parameters": {"format": "wav", "sample_rate": "16000"}}).encode()
    connection = http.client.HTTPSConnection(f"{workspace}.cn-beijing.maas.aliyuncs.com", timeout=timeout)
    try:
        connection.request("POST", "/api/v1/services/aigc/multimodal-generation/generation", body=body, headers={"Authorization": "Bearer " + api_key, "Content-Type": "application/json", "X-DashScope-SSE": "disable"})
        response = connection.getresponse()
        raw = response.read(4 * 1024 * 1024 + 1)
        if not 200 <= response.status < 300: raise CloudASRError(f"阿里云请求失败（HTTP {response.status}），请检查密钥、工作空间和额度。")
        if len(raw) > 4 * 1024 * 1024: raise CloudASRError("阿里云返回的数据过大")
        try:
            result = json.loads(raw)
            text = str(result["output"]["text"]).strip()
            if not text: raise CloudASRError("千问没有返回识别文字。")
        except (ValueError, KeyError, TypeError) as exc:
            raise CloudASRError("无法解析千问返回的转写结果") from exc
        return {"metadata": {"source_file": str(path), "source_stem": path.stem, "duration_seconds": duration, "language": "auto", "asr_model": "Qwen-Audio-3.1-ASR-Flash", "timestamp_resolution_note": "仅提供整段音频起止，非逐句时间戳。", "diarization": {"speaker_count": 0, "speaker_count_verified": False, "overlap_supported": False, "status": "not_available"}}, "segments": [{"id": "seg_00001", "start": 0.0, "end": duration, "speaker": "Unknown", "speaker_confidence": 0.0, "text": text, "timestamp_quality": "chunk", "alignment_units": []}]}
    except (OSError, http.client.HTTPException) as exc:
        raise CloudASRError("无法连接阿里云百炼，请检查网络。") from exc
    finally:
        connection.close()
