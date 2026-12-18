#!/usr/bin/env python3
"""Production local meeting transcription pipeline.

The canonical artifact is <stem>.json. Markdown, TXT and SRT are derived from
that JSON and never used as an intermediate source.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import logging
import math
import os
try:
    import resource
except ImportError:  # Windows does not provide the resource module.
    resource = None
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
import torch
from transformers import AutoModelForMultimodalLM, AutoModelForTokenClassification, AutoProcessor

SAMPLE_RATE = 16000
PROJECT_ROOT = Path(__file__).resolve().parent
LEGACY_MODELS = Path("/mnt/e/models")
LEGACY_MEETING_ROOT = Path("/mnt/e/meeting-asr")


def configured_path(variable: str, local_default: Path, legacy_default: Path | None = None) -> Path:
    configured = os.getenv(variable)
    if configured:
        return Path(configured).expanduser()
    if sys.platform.startswith("linux") and legacy_default is not None and legacy_default.exists():
        return legacy_default
    return local_default


ASR_MODEL_DEFAULT = configured_path("MEETING_ASR_MODEL", PROJECT_ROOT / "models" / "Qwen3-ASR-1.7B-hf", LEGACY_MODELS / "Qwen3-ASR-1.7B-hf")
ALIGNER_MODEL_DEFAULT = configured_path("MEETING_ALIGNER_MODEL", PROJECT_ROOT / "models" / "Qwen3-ForcedAligner-0.6B-hf", LEGACY_MODELS / "Qwen3-ForcedAligner-0.6B-hf")
DIAR_SOURCE = configured_path("MEETING_DIARIZATION_SOURCE", PROJECT_ROOT / "vendor" / "3d-speaker-src", LEGACY_MEETING_ROOT / "benchmark" / "3d-speaker-src")
UNKNOWN_THRESHOLD = 0.50
TIE_MARGIN = 0.10


def peak_cpu_rss_mb() -> float:
    if resource is None:
        return 0.0
    value = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return value / (1024 * 1024 if sys.platform == "darwin" else 1024)


def official_energy_split(wav: np.ndarray, target_seconds: float, search_expand_seconds: float = 5.0):
    wav = np.asarray(wav, dtype=np.float32).reshape(-1)
    target = max(1, int(target_seconds * SAMPLE_RATE))
    if len(wav) / SAMPLE_RATE <= target_seconds:
        return [(wav, 0.0)]
    expand = int(search_expand_seconds * SAMPLE_RATE)
    window = int(0.1 * SAMPLE_RATE)
    pieces, start, offset = [], 0, 0.0
    while len(wav) - start > target:
        cut = start + target
        left, right = max(start, cut - expand), min(len(wav), cut + expand)
        window_sums = np.convolve(np.abs(wav[left:right]), np.ones(window, dtype=np.float32), mode="valid")
        pos = int(np.argmin(window_sums))
        boundary = left + pos + int(np.argmin(np.abs(wav[left + pos:left + pos + window])))
        boundary = max(start + 1, min(len(wav), boundary))
        pieces.append((wav[start:boundary], offset))
        offset += (boundary - start) / SAMPLE_RATE
        start = boundary
    pieces.append((wav[start:], offset))
    return pieces


def fingerprint(path: Path) -> dict[str, Any]:
    stat = path.stat()
    return {"path": str(path.resolve()), "size": stat.st_size, "mtime_ns": stat.st_mtime_ns}


def write_json(path: Path, value: Any):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def cache_ok(path: Path, fp: dict[str, Any], resume: bool) -> bool:
    if not resume or not path.exists():
        return False
    try:
        return read_json(path).get("_cache", {}).get("input") == fp
    except (OSError, json.JSONDecodeError):
        return False


def gpu_peak(reset: bool = False):
    if not torch.cuda.is_available():
        return {"allocated_bytes": None, "reserved_bytes": None, "max_allocated_bytes": None, "max_reserved_bytes": None}
    if reset:
        torch.cuda.reset_peak_memory_stats()
    return {
        "allocated_bytes": torch.cuda.memory_allocated(),
        "reserved_bytes": torch.cuda.memory_reserved(),
        "max_allocated_bytes": torch.cuda.max_memory_allocated(),
        "max_reserved_bytes": torch.cuda.max_memory_reserved(),
    }


def asr_decode(processor, output, input_len: int) -> str:
    ids = output.sequences if hasattr(output, "sequences") else output
    ids = ids[:, input_len:]
    try:
        return processor.decode(ids, return_format="transcription_only")[0].strip()
    except Exception:
        return processor.batch_decode(ids, skip_special_tokens=True, clean_up_tokenization_spaces=False)[0].strip()


def load_asr_model(model_path: str):
    """Load Qwen ASR without the large CUDA warm-up allocation.

    Transformers 5.17 can ask the CUDA allocator for one large temporary
    buffer while dispatching this model. On WSL2/WDDM that allocation can
    fail even when nvidia-smi reports enough aggregate free memory, and the
    failure can terminate the WSL service instead of returning a normal
    Python exception. Keep the ASR algorithm unchanged, but use conservative
    CPU/GPU dispatch by default for this environment.
    """
    safe_load = os.getenv("MEETING_ASR_SAFE_LOAD", "1").strip().lower() not in {"0", "false", "no", "off"}
    if not safe_load or not torch.cuda.is_available():
        return AutoModelForMultimodalLM.from_pretrained(
            model_path, dtype=torch.bfloat16, device_map="auto", local_files_only=True
        )

    gpu_memory = os.getenv("MEETING_ASR_GPU_MEMORY", "6GiB").strip() or "6GiB"
    cpu_memory = os.getenv("MEETING_ASR_CPU_MEMORY", "12GiB").strip() or "12GiB"
    offload_folder = Path(os.getenv("MEETING_ASR_OFFLOAD_DIR", "/tmp/meeting-asr-offload"))
    offload_folder.mkdir(parents=True, exist_ok=True)
    import transformers.modeling_utils as modeling_utils

    warmup = getattr(modeling_utils, "caching_allocator_warmup", None)
    if warmup is not None:
        modeling_utils.caching_allocator_warmup = lambda *args, **kwargs: None
    logging.info(
        "ASR safe load: GPU=%s CPU=%s offload=%s; CUDA allocator warm-up disabled",
        gpu_memory,
        cpu_memory,
        offload_folder,
    )
    try:
        return AutoModelForMultimodalLM.from_pretrained(
            model_path,
            dtype=torch.bfloat16,
            device_map="auto",
            max_memory={0: gpu_memory, "cpu": cpu_memory},
            offload_folder=str(offload_folder),
            offload_state_dict=True,
            local_files_only=True,
        )
    finally:
        if warmup is not None:
            modeling_utils.caching_allocator_warmup = warmup


def run_asr(wav, chunks, args, work: Path, fp):
    target = work / "asr.json"
    if cache_ok(target, fp, args.resume):
        logging.info("resume: using %s", target)
        return read_json(target)["chunks"], read_json(target)["metrics"]
    started = time.perf_counter()
    processor = AutoProcessor.from_pretrained(args.asr_model, local_files_only=True)
    model = load_asr_model(args.asr_model)
    model.eval()
    model_load = time.perf_counter() - started
    texts, chunk_records = [], []
    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()
    inference_start = time.perf_counter()
    for i, (audio, offset) in enumerate(chunks):
        inputs = processor.apply_transcription_request(audio=audio, language=args.language, sampling_rate=SAMPLE_RATE)
        inputs = inputs.to(model.device, model.dtype)
        with torch.inference_mode():
            output = model.generate(**inputs, do_sample=False, num_beams=1, max_new_tokens=4096)
        text = asr_decode(processor, output, inputs["input_ids"].shape[1])
        end = offset + len(audio) / SAMPLE_RATE
        texts.append(text)
        chunk_records.append({"chunk_id": i, "global_start": round(offset, 3), "global_end": round(end, 3), "text": text})
        logging.info("ASR chunk %d/%d %.3f-%.3f chars=%d", i + 1, len(chunks), offset, end, len(text))
        del inputs, output
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    inference = time.perf_counter() - inference_start
    metrics = {"model_load_seconds": round(model_load, 3), "inference_seconds": round(inference, 3), "rtf": round(inference / (len(wav) / SAMPLE_RATE), 5), "chunk_count": len(chunk_records), "peak_gpu": gpu_peak()}
    write_json(target, {"_cache": {"input": fp}, "chunks": chunk_records, "metrics": metrics})
    del model, processor
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    return chunk_records, metrics


def add_punctuation(transcript: str, units: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Attach transcript punctuation to the preceding aligned unit when safe."""
    if not units:
        return units
    result = [dict(x) for x in units]
    cursor = 0
    last_unit = -1
    punctuation = "。！？!?；;，,：:、"
    for char in transcript:
        if char.isspace():
            continue
        if char in punctuation:
            if last_unit >= 0:
                result[last_unit]["text"] += char
            continue
        found = -1
        for index in range(cursor, len(result)):
            if result[index]["text"] == char:
                found = index
                break
        if found < 0:
            continue
        last_unit = found
        cursor = found + 1
    return result


def globalize_alignment(local_units, global_start: float, global_end: float):
    result = []
    for unit in local_units:
        start = round(global_start + float(unit["start_time"]), 3)
        end = round(global_start + float(unit["end_time"]), 3)
        start = max(global_start, min(global_end, start))
        end = max(start, min(global_end, end))
        result.append({"text": unit["text"], "start": start, "end": end, "zero_duration": start == end})
    return result


def run_alignment(wav, asr_chunks, args, work: Path, fp):
    target = work / "alignment.json"
    if cache_ok(target, fp, args.resume):
        data = read_json(target)
        return data["units"], data["metrics"]
    started = time.perf_counter()
    processor = AutoProcessor.from_pretrained(args.aligner_model, local_files_only=True)
    model = AutoModelForTokenClassification.from_pretrained(args.aligner_model, dtype=torch.bfloat16, device_map="auto", local_files_only=True)
    model.eval()
    load_seconds = time.perf_counter() - started
    all_units, windows = [], []
    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()
    inference_start = time.perf_counter()
    for i, chunk in enumerate(asr_chunks):
        text = chunk["text"]
        if not text:
            windows.append({"chunk_id": i, "units": []})
            continue
        audio = wav[int(chunk["global_start"] * SAMPLE_RATE):int(chunk["global_end"] * SAMPLE_RATE)]
        align_inputs, word_lists = processor.prepare_forced_aligner_inputs(audio=audio, transcript=text, language=args.language)
        align_inputs = align_inputs.to(model.device, model.dtype)
        with torch.inference_mode():
            outputs = model(**align_inputs)
        local = processor.decode_forced_alignment(logits=outputs.logits, input_ids=align_inputs["input_ids"], word_lists=word_lists, timestamp_token_id=model.config.timestamp_token_id)[0]
        local = add_punctuation(text, local)
        units = globalize_alignment(local, chunk["global_start"], chunk["global_end"])
        all_units.extend(units)
        windows.append({"chunk_id": i, "global_start": chunk["global_start"], "global_end": chunk["global_end"], "units": units})
        logging.info("alignment chunk %d/%d units=%d", i + 1, len(asr_chunks), len(units))
        del align_inputs, outputs
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    inference = time.perf_counter() - inference_start
    metrics = {"model_load_seconds": round(load_seconds, 3), "inference_seconds": round(inference, 3), "unit_count": len(all_units), "zero_duration_unit_count": sum(x["zero_duration"] for x in all_units), "peak_gpu": gpu_peak()}
    write_json(target, {"_cache": {"input": fp}, "units": all_units, "windows": windows, "metrics": metrics})
    del model, processor
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    return all_units, metrics


def run_diarization(wav_path: Path, args, work: Path, fp):
    target = work / "diarization.json"
    if cache_ok(target, fp, args.resume):
        data = read_json(target)
        return data["segments"], data["metrics"]
    sys.path.insert(0, str(DIAR_SOURCE))
    from diarization_probe import extract_embeddings, load_components, make_subsegments, process_segments, vad_intervals
    started = time.perf_counter()
    audio, sr = sf.read(wav_path, dtype="float32", always_2d=True)
    if sr != SAMPLE_RATE:
        raise RuntimeError(f"normalized audio must be {SAMPLE_RATE} Hz")
    wav = torch.from_numpy(audio.mean(axis=1)).unsqueeze(0)
    device = torch.device(args.diarization_device)
    vad, extractor, embedder, _ = load_components(device, args.diarization_cache)
    intervals = vad_intervals(vad, wav)
    chunks = make_subsegments(intervals)
    embeddings = extract_embeddings(chunks, wav, extractor, embedder, device)
    from speakerlab.process.cluster import CommonClustering
    cluster = CommonClustering(cluster_type="spectral", mer_cos=0.8, min_num_spks=args.min_speakers, max_num_spks=args.max_speakers, min_cluster_size=4, oracle_num=None, pval=0.012)
    labels = cluster(embeddings)
    raw = [[s, e, int(label)] for (s, e), label in zip(chunks, labels)]
    segments = process_segments(raw)
    metrics = {"diarization_seconds": round(time.perf_counter() - started, 3), "speaker_count": len(set(int(x[2]) for x in raw)), "raw_segment_count": len(raw), "segment_count": len(segments), "device": str(device), "overlap_supported": False, "vad_interval_count": len(intervals), "peak_cpu_rss_mb": round(peak_cpu_rss_mb(), 1)}
    write_json(target, {"_cache": {"input": fp}, "segments": segments, "raw_segments": raw, "metrics": metrics})
    return segments, metrics


def overlap(a_start, a_end, b_start, b_end):
    return max(0.0, min(a_end, b_end) - max(a_start, b_start))


def assign_speaker(sentence: dict[str, Any], diarization: list[dict[str, Any]], threshold=UNKNOWN_THRESHOLD):
    duration = max(0.0, sentence["end"] - sentence["start"])
    totals: dict[str, float] = {}
    for item in diarization:
        amount = overlap(sentence["start"], sentence["end"], item["start"], item["end"])
        if amount:
            totals[item["speaker"]] = totals.get(item["speaker"], 0.0) + amount
    total = sum(totals.values())
    if not totals or total <= 0 or duration <= 0:
        return "Unknown", 0.0
    ordered = sorted(totals.items(), key=lambda x: x[1], reverse=True)
    confidence = ordered[0][1] / total
    if confidence < threshold or (len(ordered) > 1 and confidence - ordered[1][1] / total < TIE_MARGIN):
        return "Unknown", round(confidence, 3)
    return ordered[0][0], round(confidence, 3)


def unit_speaker(unit, diarization):
    return assign_speaker({"start": unit["start"], "end": max(unit["end"], unit["start"] + 0.001)}, diarization)[0]


def make_sentence(group, diarization, index):
    valid = [u for u in group if u["end"] > u["start"]]
    start = valid[0]["start"] if valid else group[0]["start"]
    end = valid[-1]["end"] if valid else group[-1]["end"]
    quality = "normal" if valid and group[0]["end"] > group[0]["start"] and group[-1]["end"] > group[-1]["start"] else ("partial" if valid else "low")
    result = {"id": index, "start": round(start, 3), "end": round(max(start, end), 3), "text": "".join(x["text"] for x in group), "timestamp_quality": quality, "alignment_units": group}
    speaker, confidence = assign_speaker(result, diarization)
    result["speaker"], result["speaker_confidence"] = speaker, confidence
    return result


def build_segments(units, diarization):
    if not units:
        return []
    groups, current = [], []
    previous_speaker = None
    terminal = "。！？!?；;"
    for unit in units:
        speaker = unit_speaker(unit, diarization)
        pause = bool(current and unit["start"] - current[-1]["end"] > 0.9)
        speaker_change = bool(current and speaker != "Unknown" and previous_speaker not in (None, "Unknown") and speaker != previous_speaker)
        punctuation = bool(current and current[-1]["text"] and current[-1]["text"][-1] in terminal)
        max_length = len(current) >= 80
        if current and (pause or speaker_change or punctuation or max_length):
            groups.append(current)
            current = []
        current.append(unit)
        if speaker != "Unknown":
            previous_speaker = speaker
    if current:
        groups.append(current)
    return [make_sentence(group, diarization, i) for i, group in enumerate(groups)]


def validate_canonical(payload):
    errors = []
    duration = payload.get("metadata", {}).get("duration_seconds", 0)
    previous = -math.inf
    for segment in payload.get("segments", []):
        start, end = segment.get("start"), segment.get("end")
        if not isinstance(start, (int, float)) or not isinstance(end, (int, float)) or not math.isfinite(start) or not math.isfinite(end):
            errors.append(f"segment {segment.get('id')} has non-finite timestamp")
            continue
        if start < 0 or end < start or end > duration + 0.01:
            errors.append(f"segment {segment.get('id')} outside duration")
        if start < previous:
            errors.append("segments are not ordered")
        previous = start
        if segment.get("speaker") != "Unknown" and not str(segment.get("speaker", "")).startswith("Speaker "):
            errors.append(f"invalid speaker in segment {segment.get('id')}")
        confidence = segment.get("speaker_confidence")
        if not isinstance(confidence, (int, float)) or not 0 <= confidence <= 1:
            errors.append(f"invalid confidence in segment {segment.get('id')}")
        last = -math.inf
        for unit in segment.get("alignment_units", []):
            if unit["start"] < last:
                errors.append(f"alignment units not ordered in segment {segment.get('id')}")
            last = unit["start"]
            if unit["end"] < unit["start"]:
                errors.append(f"invalid alignment unit in segment {segment.get('id')}")
            if unit["zero_duration"] != (unit["start"] == unit["end"]):
                errors.append(f"zero_duration mismatch in segment {segment.get('id')}")
    return errors


def timecode(seconds: float, comma=False):
    ms = max(0, int(round(seconds * 1000)))
    hours, rem = divmod(ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, millis = divmod(rem, 1000)
    sep = "," if comma else "."
    return f"{hours:02d}:{minutes:02d}:{secs:02d}{sep}{millis:03d}"


def derive_outputs(payload, out_dir: Path):
    stem = payload["metadata"]["source_stem"]
    segments = payload["segments"]
    write_json(out_dir / f"{stem}.json", payload)
    lines = ["# 会议转写", "", f"- 音频：{payload['metadata']['source_file']}", f"- 时长：{timecode(payload['metadata']['duration_seconds'])}", f"- 语言：{payload['metadata']['language']}", f"- 自动 Speaker 数：{payload['metadata']['diarization']['speaker_count']}", f"- Speaker 数人工确认：{'是' if payload['metadata']['diarization']['speaker_count_verified'] else '否'}", "- Overlap detection：不支持", "", "## Transcript", ""]
    txt, srt = [], []
    for n, segment in enumerate(segments, 1):
        label = segment["speaker"]
        lines += [f"### [{timecode(segment['start'])} - {timecode(segment['end'])}] {label}", "", segment["text"], ""]
        txt += [f"[{timecode(segment['start'])} - {timecode(segment['end'])}] {label}", segment["text"], ""]
        srt += [str(n), f"{timecode(segment['start'], True)} --> {timecode(segment['end'], True)}", f"{label}: {segment['text']}", ""]
    (out_dir / f"{stem}.md").write_text("\n".join(lines), encoding="utf-8")
    (out_dir / f"{stem}.txt").write_text("\n".join(txt), encoding="utf-8")
    (out_dir / f"{stem}.srt").write_text("\n".join(srt), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("audio", type=Path)
    parser.add_argument("--output-dir", type=Path, default=None)
    parser.add_argument("--language", default="Chinese")
    parser.add_argument("--chunk-seconds", type=float, default=120.0)
    parser.add_argument("--min-speakers", type=int, default=1)
    parser.add_argument("--max-speakers", type=int, default=8)
    parser.add_argument("--asr-model", type=Path, default=ASR_MODEL_DEFAULT)
    parser.add_argument("--aligner-model", type=Path, default=ALIGNER_MODEL_DEFAULT)
    parser.add_argument("--no-diarization", action="store_true")
    parser.add_argument("--no-align", action="store_true")
    parser.add_argument("--keep-temp", action="store_true")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--device", default=os.getenv("MEETING_ASR_DEVICE") or ("cuda" if torch.cuda.is_available() else "cpu"), choices=["cuda", "cpu"])
    parser.add_argument("--diarization-device", default="cpu", choices=["cpu", "cuda"])
    parser.add_argument("--diarization-cache", type=Path, default=configured_path("MEETING_DIARIZATION_CACHE", PROJECT_ROOT / "models" / "3d-speaker", LEGACY_MODELS / "3d-speaker"))
    args = parser.parse_args()
    if not args.audio.is_file():
        parser.error(f"audio not found: {args.audio}")
    if args.device == "cuda" and not torch.cuda.is_available():
        parser.error("CUDA is unavailable")
    default_output_root = configured_path("MEETING_OUTPUT_ROOT", PROJECT_ROOT / "storage" / "output", LEGACY_MEETING_ROOT / "output")
    out_dir = args.output_dir or default_output_root / args.audio.stem
    work = out_dir / "work"
    out_dir.mkdir(parents=True, exist_ok=True)
    work.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", handlers=[logging.StreamHandler(), logging.FileHandler(out_dir / f"{args.audio.stem}.log", encoding="utf-8")])
    started = time.perf_counter()
    fp = fingerprint(args.audio)
    normalized = work / "normalized.wav"
    if not cache_ok(work / "normalized.json", fp, args.resume):
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(args.audio), "-ac", "1", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le", str(normalized)], check=True)
        audio_fp = fingerprint(normalized)
        wav, sr = sf.read(normalized, dtype="float32", always_2d=False)
        if sr != SAMPLE_RATE or wav.ndim != 1:
            raise RuntimeError(f"normalization invariant failed: sr={sr}, shape={wav.shape}")
        write_json(work / "normalized.json", {"_cache": {"input": fp}, "audio_duration": len(wav) / SAMPLE_RATE, "fingerprint": audio_fp})
    wav, sr = sf.read(normalized, dtype="float32", always_2d=False)
    if sr != SAMPLE_RATE:
        raise RuntimeError(f"normalized WAV must be {SAMPLE_RATE} Hz")
    duration = len(wav) / SAMPLE_RATE
    chunks_path = work / "chunks.json"
    if cache_ok(chunks_path, fp, args.resume):
        chunk_meta = read_json(chunks_path)["chunks"]
    else:
        pieces = official_energy_split(wav, args.chunk_seconds)
        chunk_meta = [{"chunk_id": i, "global_start": round(offset, 3), "global_end": round(offset + len(audio) / SAMPLE_RATE, 3)} for i, (audio, offset) in enumerate(pieces)]
        write_json(chunks_path, {"_cache": {"input": fp}, "chunks": chunk_meta, "strategy": {"type": "official low-energy", "target_seconds": args.chunk_seconds, "search_expand_seconds": 5.0, "energy_window_seconds": 0.1, "overlap_seconds": 0.0}})
    pieces = [(wav[int(x["global_start"] * SAMPLE_RATE):int(x["global_end"] * SAMPLE_RATE)], x["global_start"]) for x in chunk_meta]
    asr_metrics = alignment_metrics = diar_metrics = {}
    asr_chunks, asr_metrics = run_asr(wav, pieces, args, work, fp)
    if args.no_align:
        units = []
    else:
        units, alignment_metrics = run_alignment(wav, asr_chunks, args, work, fp)
    if args.no_diarization:
        diarization = []
        diar_metrics = {"speaker_count": 0, "overlap_supported": False, "diarization_seconds": 0.0}
    else:
        diarization, diar_metrics = run_diarization(normalized, args, work, fp)
    segments = build_segments(units, diarization) if units else []
    merge_started = time.perf_counter()
    payload = {"metadata": {"source_file": str(args.audio), "source_stem": args.audio.stem, "duration_seconds": round(duration, 3), "language": args.language, "asr_model": str(args.asr_model), "aligner_model": str(args.aligner_model), "generation": {"do_sample": False, "num_beams": 1, "max_new_tokens": 4096}, "chunk_strategy": read_json(chunks_path)["strategy"], "diarization": {"vad": "iic/speech_fsmn_vad_zh-cn-16k-common-pytorch@v2.0.4", "embedding": "iic/speech_campplus_sv_zh_en_16k-common_advanced@v1.0.0", "clustering": "3D-Speaker spectral", "speaker_count": diar_metrics.get("speaker_count", 0), "speaker_count_method": "spectral_eigengap", "speaker_count_verified": False, "overlap_supported": False}, "timestamp_resolution_note": "Forced Aligner timestamp classes use approximately 80 ms resolution.", "speaker_assignment": {"confidence": "assigned overlap duration / total diarization overlap; Unknown if confidence < 0.50 or top-two margin < 0.10"}}, "segments": segments}
    errors = validate_canonical(payload)
    if errors:
        raise RuntimeError("canonical validation failed: " + "; ".join(errors[:10]))
    derive_outputs(payload, out_dir)
    merge_seconds = time.perf_counter() - merge_started
    unknown = sum(x["speaker"] == "Unknown" for x in segments)
    speaker_change_splits = sum(1 for left, right in zip(segments, segments[1:]) if left["speaker"] != "Unknown" and right["speaker"] != "Unknown" and left["speaker"] != right["speaker"])
    candidates = {}
    def add_candidate(segment, reason):
        candidates.setdefault(segment["id"], {"timestamp": [segment["start"], segment["end"]], "speaker": segment["speaker"], "confidence": segment["speaker_confidence"], "text": segment["text"], "reasons": []})["reasons"].append(reason)
    for segment in segments:
        if segment["speaker"] == "Unknown":
            add_candidate(segment, "Unknown speaker")
    for segment in sorted(segments, key=lambda x: x["speaker_confidence"])[:10]:
        add_candidate(segment, "lowest confidence")
    for left, right in zip(segments, segments[1:]):
        if left["speaker"] != right["speaker"]:
            add_candidate(left, "speaker change boundary")
            add_candidate(right, "speaker change boundary")
    for segment in segments:
        if segment["end"] - segment["start"] < 2.0:
            add_candidate(segment, "short segment")
        if sum(unit["zero_duration"] for unit in segment["alignment_units"]) >= 3:
            add_candidate(segment, "many zero-duration units")
    if segments:
        add_candidate(segments[0], "beginning")
        add_candidate(segments[-1], "ending")
    check = {"audio": str(args.audio), "duration_seconds": duration, "segments": list(candidates.values())}
    write_json(out_dir / "FINAL_TRANSCRIPT_CHECK.json", check)
    (out_dir / "FINAL_TRANSCRIPT_CHECK.md").write_text("# Final Transcript Check\n\n自动挑选的重点片段，需人工听音确认。\n\n" + "\n".join(f"- [{timecode(x['timestamp'][0])} - {timecode(x['timestamp'][1])}] {x['speaker']} confidence={x['confidence']}; {', '.join(x['reasons'])}: {x['text']}" for x in candidates.values()), encoding="utf-8")
    total = time.perf_counter() - started
    previous_stats = None
    previous_stats_path = out_dir / "runtime_summary.json"
    if args.resume and previous_stats_path.exists():
        try:
            previous_stats = read_json(previous_stats_path)
        except (OSError, json.JSONDecodeError):
            previous_stats = None
    recorded_total = previous_stats.get("total_runtime", total) if previous_stats and previous_stats.get("total_runtime", 0) > total else total
    stats = {"audio_duration": duration, "total_runtime": recorded_total, "resume_runtime": total if previous_stats else None, "overall_rtf": recorded_total / duration, "asr": asr_metrics, "alignment": alignment_metrics, "diarization": diar_metrics, "merge_seconds": merge_seconds, "segment_count": len(segments), "unknown_segment_count": unknown, "unknown_ratio": unknown / len(segments) if segments else 0, "speaker_change_split_count": speaker_change_splits, "zero_duration_unit_count": alignment_metrics.get("zero_duration_unit_count", 0), "peak_gpu": {"asr": asr_metrics.get("peak_gpu"), "alignment": alignment_metrics.get("peak_gpu")}, "peak_cpu_rss_mb": peak_cpu_rss_mb()}
    write_json(out_dir / "runtime_summary.json", stats)
    logging.info("complete total=%.3fs overall_rtf=%.5f segments=%d unknown=%d", total, total / duration, len(segments), unknown)
    if not args.keep_temp:
        logging.info("keeping structured work cache; normalized WAV retained for resume")


if __name__ == "__main__":
    main()
