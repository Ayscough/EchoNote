#!/usr/bin/env python3
"""Long-audio benchmark for Qwen3-ASR native Transformers inference.

The model is loaded exactly once. Audio is decoded by ffmpeg to mono 16 kHz
PCM WAV, then each requested strategy reuses the in-memory waveform.
"""
from __future__ import annotations

import argparse
import json
import logging
import math
import os
import re
import subprocess
import sys
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
import torch
from transformers import AutoModelForMultimodalLM, AutoProcessor

SAMPLE_RATE = 16_000
OFFICIAL_MAX_SECONDS = 1200.0
RESULTS_DIR = Path("/mnt/e/meeting-asr/benchmark/results")


def official_energy_split(wav: np.ndarray, max_chunk_sec: float, search_expand_sec: float = 5.0) -> list[tuple[np.ndarray, float]]:
    """Qwen3-ASR official low-energy splitter, copied from inference/utils.py.

    It preserves every sample exactly: no overlap and no gap. The official
    wrapper currently uses max_chunk_sec=1200 for ASR and a 100 ms window.
    """
    wav = np.asarray(wav, dtype=np.float32).reshape(-1)
    total = len(wav)
    max_len = max(1, int(max_chunk_sec * SAMPLE_RATE))
    if total / SAMPLE_RATE <= max_chunk_sec:
        return [(wav, 0.0)]
    expand = int(search_expand_sec * SAMPLE_RATE)
    win = max(4, int(0.1 * SAMPLE_RATE))
    out: list[tuple[np.ndarray, float]] = []
    start = 0
    offset = 0.0
    while total - start > max_len:
        cut = start + max_len
        left, right = max(start, cut - expand), min(total, cut + expand)
        if right - left <= win:
            boundary = cut
        else:
            segment = np.abs(wav[left:right])
            sums = np.convolve(segment, np.ones(win, dtype=np.float32), mode="valid")
            pos = int(np.argmin(sums))
            boundary = left + pos + int(np.argmin(segment[pos : pos + win]))
        boundary = max(start + 1, min(total, int(boundary)))
        out.append((wav[start:boundary], offset))
        offset += (boundary - start) / SAMPLE_RATE
        start = boundary
    out.append((wav[start:], offset))
    return out


def fixed_split(wav: np.ndarray, chunk_sec: float, overlap_sec: float) -> list[tuple[np.ndarray, float]]:
    step = max(0.1, chunk_sec - overlap_sec)
    out = []
    start = 0.0
    while start < len(wav) / SAMPLE_RATE:
        end = min(len(wav) / SAMPLE_RATE, start + chunk_sec)
        out.append((wav[int(start * SAMPLE_RATE) : int(end * SAMPLE_RATE)], start))
        if end >= len(wav) / SAMPLE_RATE:
            break
        start += step
    return out


def load_audio(input_path: Path, wav_path: Path) -> tuple[np.ndarray, float]:
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(input_path), "-ac", "1", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le", str(wav_path)]
    subprocess.run(cmd, check=True)
    wav, sr = sf.read(wav_path, dtype="float32", always_2d=False)
    if sr != SAMPLE_RATE or wav.ndim != 1:
        raise RuntimeError(f"preprocessed audio invariant failed: sr={sr}, shape={wav.shape}")
    return wav, len(wav) / SAMPLE_RATE


def normalize_text(s: str) -> str:
    return re.sub(r"\s+", "", s).strip()


def merge_overlap(texts: list[str]) -> tuple[str, int]:
    """Merge adjacent outputs using the longest suffix/prefix overlap."""
    if not texts:
        return "", 0
    merged = texts[0].strip()
    dedup_count = 0
    for nxt in texts[1:]:
        nxt = nxt.strip()
        a, b = normalize_text(merged), normalize_text(nxt)
        best = 0
        for n in range(min(len(a), len(b), 120), 4, -1):
            if a[-n:] == b[:n]:
                best = n
                break
        if best:
            # Find the corresponding character count conservatively in the raw string.
            remove = min(len(nxt), best)
            merged += nxt[remove:]
            dedup_count += 1
        else:
            merged += ("\n" if merged and nxt else "") + nxt
    return merged, dedup_count


def boundary_stats(texts: list[str]) -> dict[str, int]:
    repeats = 0
    suspected_loss = 0
    for left, right in zip(texts, texts[1:]):
        a, b = normalize_text(left), normalize_text(right)
        if not a or not b:
            continue
        if a[-12:] and (a[-12:] in b[:80] or b[:12] in a[-80:]):
            repeats += 1
        # A hard cut is only a suspicion; without a reference it cannot prove loss.
        if left and right and left[-1] not in "。！？；，,.!?;:" and right[0] not in "。！？；，,.!?;:":
            suspected_loss += 1
    return {"boundary_repetition_suspected": repeats, "boundary_loss_suspected": suspected_loss}


def decode_generated(processor: Any, output: Any, input_len: int) -> str:
    ids = output.sequences if hasattr(output, "sequences") else output
    ids = ids[:, input_len:]
    try:
        return processor.decode(ids, return_format="transcription_only")[0].strip()
    except Exception:
        return processor.batch_decode(ids, skip_special_tokens=True, clean_up_tokenization_spaces=False)[0].strip()


def gpu_metrics() -> dict[str, Any]:
    if not torch.cuda.is_available():
        return {"memory_allocated_bytes": None, "max_memory_allocated_bytes": None, "memory_reserved_bytes": None, "peak_vram_bytes": None}
    return {
        "memory_allocated_bytes": torch.cuda.memory_allocated(),
        "max_memory_allocated_bytes": torch.cuda.max_memory_allocated(),
        "memory_reserved_bytes": torch.cuda.memory_reserved(),
        "peak_vram_bytes": torch.cuda.max_memory_reserved(),
    }


@dataclass
class RunResult:
    method: str
    requested_chunk_seconds: float | None
    overlap_seconds: float
    audio_duration_seconds: float
    chunk_count: int
    average_chunk_seconds: float
    max_chunk_seconds: float
    model_load_seconds: float
    inference_seconds: float
    rtf: float
    output_characters: int
    boundary_repetition_suspected: int
    boundary_loss_suspected: int
    oom: bool
    exception: str | None
    gpu: dict[str, Any]
    transcript_path: str
    boundary_preview: list[dict[str, Any]]


def run_method(name: str, chunks: list[tuple[np.ndarray, float]], wav_duration: float, processor: Any, model: Any, args: argparse.Namespace, load_seconds: float) -> RunResult:
    texts: list[str] = []
    exc = None
    oom = False
    started = time.perf_counter()
    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()
    try:
        for i, (audio, offset) in enumerate(chunks):
            inputs = processor.apply_transcription_request(audio=audio, language=args.language, sampling_rate=SAMPLE_RATE)
            inputs = inputs.to(model.device, model.dtype)
            with torch.inference_mode():
                output = model.generate(**inputs, do_sample=False, num_beams=1, max_new_tokens=args.max_new_tokens)
            texts.append(decode_generated(processor, output, inputs["input_ids"].shape[1]))
            del inputs, output
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            logging.info("%s chunk %d/%d offset=%.1fs len=%.1fs", name, i + 1, len(chunks), offset, len(audio) / SAMPLE_RATE)
    except torch.cuda.OutOfMemoryError as e:
        oom, exc = True, repr(e)
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception as e:
        exc = repr(e)
    inference = time.perf_counter() - started
    merged, _ = merge_overlap(texts) if args.overlap_merge else ("\n".join(t for t in texts if t), 0)
    stats = boundary_stats(texts)
    preview = [{"chunk": i, "offset_seconds": off, "text": text} for i, ((_, off), text) in enumerate(zip(chunks, texts)) if i < args.boundary_preview_chunks or i >= max(0, len(chunks) - args.boundary_preview_chunks)]
    out_dir = RESULTS_DIR / "transcripts"
    out_dir.mkdir(parents=True, exist_ok=True)
    transcript_path = out_dir / f"{safe_name(name)}.txt"
    transcript_path.write_text(merged, encoding="utf-8")
    durations = [len(x) / SAMPLE_RATE for x, _ in chunks]
    return RunResult(name, (float(name.split("_")[1][:-1]) if name.startswith("fixed") else (args.official_max_seconds if name == "official_energy" else None)), args.overlap, wav_duration, len(chunks), sum(durations) / len(durations), max(durations), load_seconds, inference, inference / wav_duration, len(merged), stats["boundary_repetition_suspected"], stats["boundary_loss_suspected"], oom, exc, gpu_metrics(), str(transcript_path), preview)


def safe_name(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]+", "_", s)


def main() -> int:
    global RESULTS_DIR
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True, type=Path)
    ap.add_argument("--model", type=Path, default=Path("/mnt/e/models/Qwen3-ASR-1.7B-hf"))
    ap.add_argument("--language", default="Chinese")
    ap.add_argument("--output-dir", type=Path, default=RESULTS_DIR)
    ap.add_argument("--official-max-seconds", type=float, default=1200.0)
    ap.add_argument("--max-new-tokens", type=int, default=2048)
    ap.add_argument("--chunk-seconds", type=float, default=60.0)
    ap.add_argument("--overlap", type=float, default=0.0)
    ap.add_argument("--overlap-merge", action="store_true")
    ap.add_argument("--methods", nargs="+", default=["fixed", "official", "direct"] , choices=["fixed", "official", "direct"])
    ap.add_argument("--direct-seconds", nargs="+", type=float, default=[300, 600, 1200])
    ap.add_argument("--fixed-seconds", nargs="+", type=float, default=[30, 60, 120, 300])
    ap.add_argument("--boundary-preview-chunks", type=int, default=3)
    ap.add_argument("--skip-preprocess", action="store_true")
    args = ap.parse_args()
    RESULTS_DIR = args.output_dir
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    (RESULTS_DIR / "logs").mkdir(exist_ok=True)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", handlers=[logging.StreamHandler(), logging.FileHandler(RESULTS_DIR / "logs" / "benchmark.log", encoding="utf-8")])
    if not args.audio.exists():
        ap.error(f"audio not found: {args.audio}")
    wav_path = RESULTS_DIR.parent / "preprocessed" / (safe_name(args.audio.stem) + ".16k_mono.wav")
    if args.skip_preprocess:
        wav, sr = sf.read(wav_path, dtype="float32", always_2d=False)
        if sr != SAMPLE_RATE:
            ap.error(f"preprocessed WAV must be {SAMPLE_RATE} Hz, got {sr}")
        duration = len(wav) / SAMPLE_RATE
    else:
        wav, duration = load_audio(args.audio, wav_path)
    if duration > OFFICIAL_MAX_SECONDS:
        logging.info("audio %.1fs exceeds official wrapper limit %.1fs; direct full input is not run", duration, OFFICIAL_MAX_SECONDS)
    logging.info("loading processor/model once")
    load_start = time.perf_counter()
    processor = AutoProcessor.from_pretrained(args.model, local_files_only=True)
    model = AutoModelForMultimodalLM.from_pretrained(args.model, dtype=torch.bfloat16, device_map="auto", local_files_only=True)
    model.eval()
    load_seconds = time.perf_counter() - load_start
    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()
    results: list[dict[str, Any]] = []
    for method in args.methods:
        if method == "fixed":
            for sec in args.fixed_seconds:
                name = f"fixed_{int(sec)}s_ov{args.overlap:g}s"
                chunks = fixed_split(wav, sec, args.overlap)
                results.append(asdict(run_method(name, chunks, duration, processor, model, args, load_seconds)))
        elif method == "official":
            name = "official_energy"
            chunks = official_energy_split(wav, args.official_max_seconds)
            results.append(asdict(run_method(name, chunks, duration, processor, model, args, load_seconds)))
        elif method == "direct":
            for sec in args.direct_seconds:
                if sec > duration or sec > OFFICIAL_MAX_SECONDS:
                    continue
                name = f"direct_{int(sec)}s"
                chunks = [(wav[: int(sec * SAMPLE_RATE)], 0.0)]
                results.append(asdict(run_method(name, chunks, sec, processor, model, args, load_seconds)))
    payload = {"metadata": {"audio": str(args.audio), "preprocessed_wav": str(wav_path), "duration_seconds": duration, "model": str(args.model), "transformers": __import__("transformers").__version__, "torch": torch.__version__, "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu", "official_max_asr_seconds": OFFICIAL_MAX_SECONDS, "generation": {"do_sample": False, "num_beams": 1, "max_new_tokens": args.max_new_tokens}}, "runs": results}
    (RESULTS_DIR / "benchmark_results.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    logging.info("wrote %s (%d runs)", RESULTS_DIR / "benchmark_results.json", len(results))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
