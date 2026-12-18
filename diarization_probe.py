#!/usr/bin/env python3
"""Independent 3D-Speaker CAM++ diarization probe.

Pipeline: FSMN-VAD -> 1.5s/0.75s speaker windows -> CAM++ embeddings
-> 3D-Speaker spectral clustering.  It does not load or call ASR.
"""
from __future__ import annotations

import argparse
import json
import os
import resource
import sys
import time
import warnings
from pathlib import Path

import numpy as np
import soundfile as sf
import torch

SOURCE_ROOT = Path("/mnt/e/meeting-asr/benchmark/3d-speaker-src")
if str(SOURCE_ROOT) not in sys.path:
    sys.path.insert(0, str(SOURCE_ROOT))

from modelscope.pipelines import pipeline
from modelscope.utils.constant import Tasks
from modelscope.hub.snapshot_download import snapshot_download
from speakerlab.models.campplus.DTDNN import CAMPPlus
from speakerlab.process.cluster import CommonClustering
from speakerlab.process.processor import FBank
from speakerlab.utils.config import Config
from speakerlab.utils.builder import build

warnings.filterwarnings("ignore")

SAMPLE_RATE = 16000
VAD_MODEL = "iic/speech_fsmn_vad_zh-cn-16k-common-pytorch"
VAD_REVISION = "v2.0.4"
EMBED_MODEL = "iic/speech_campplus_sv_zh_en_16k-common_advanced"
EMBED_REVISION = "v1.0.0"
EMBED_CHECKPOINT = "campplus_cn_en_common.pt"


def get_device(value: str) -> torch.device:
    if value == "auto":
        return torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if value == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("--device cuda requested but CUDA is unavailable")
    return torch.device(value)


def load_components(device: torch.device, cache_dir: Path):
    vad_dir = Path(snapshot_download(VAD_MODEL, revision=VAD_REVISION, cache_dir=str(cache_dir)))
    embed_dir = Path(snapshot_download(EMBED_MODEL, revision=EMBED_REVISION, cache_dir=str(cache_dir)))

    vad = pipeline(
        task=Tasks.voice_activity_detection,
        model=str(vad_dir),
        device=f"cuda:{device.index or 0}" if device.type == "cuda" else "cpu",
        disable_pbar=True,
        disable_update=True,
    )
    config = Config({
        "embedding_model": {"obj": "speakerlab.models.campplus.DTDNN.CAMPPlus",
                             "args": {"feat_dim": 80, "embedding_size": 192}},
        "feature_extractor": {"obj": "speakerlab.process.processor.FBank",
                               "args": {"n_mels": 80, "sample_rate": 16000, "mean_nor": True}},
    })
    extractor = build("feature_extractor", config)
    embedder: CAMPPlus = build("embedding_model", config)
    state = torch.load(embed_dir / EMBED_CHECKPOINT, map_location="cpu", weights_only=False)
    embedder.load_state_dict(state)
    embedder.eval().to(device)
    cluster = CommonClustering(
        cluster_type="spectral", mer_cos=0.8, min_num_spks=1, max_num_spks=15,
        min_cluster_size=4, oracle_num=None, pval=0.012,
    )
    return vad, extractor, embedder, cluster


def vad_intervals(vad, wav: torch.Tensor) -> list[list[float]]:
    result = vad(wav[0])[0]
    return [[round(item[0] / 1000.0, 3), round(item[1] / 1000.0, 3)]
            for item in result["value"]]


def make_subsegments(intervals: list[list[float]], duration=1.5, step=0.75):
    chunks = []
    for start, end in intervals:
        cursor = start
        while cursor + duration < end + step:
            chunk_end = min(cursor + duration, end)
            if chunk_end > cursor:
                chunks.append([round(cursor, 3), round(chunk_end, 3)])
            cursor += step
    return chunks


def extract_embeddings(chunks, wav, extractor, embedder, device, batch_size=64):
    pieces = [wav[0, int(s * SAMPLE_RATE):int(e * SAMPLE_RATE)] for s, e in chunks]
    max_len = max(x.shape[0] for x in pieces)
    pieces = [torch.cat([x] * int(np.ceil(max_len / x.shape[0])))[:max_len] for x in pieces]
    stacked = torch.stack(pieces).unsqueeze(1)
    result = []
    with torch.inference_mode():
        for start in range(0, len(chunks), batch_size):
            batch = stacked[start:start + batch_size].to(device)
            features = torch.vmap(extractor)(batch)
            result.append(embedder(features).float().cpu())
    return torch.cat(result).numpy()


def process_segments(raw):
    compressed = []
    for start, end, label in sorted(raw, key=lambda x: x[0]):
        if not compressed:
            compressed.append([start, end, label])
        elif label == compressed[-1][2]:
            if start > compressed[-1][1]:
                compressed.append([start, end, label])
            else:
                compressed[-1][1] = max(compressed[-1][1], end)
        else:
            if start < compressed[-1][1]:
                midpoint = (compressed[-1][1] + start) / 2
                compressed[-1][1] = midpoint
                start = midpoint
            compressed.append([start, end, label])
    merged = [{"start": round(start, 3), "end": round(end, 3),
               "speaker_id": int(label)} for start, end, label in compressed]
    for i, item in enumerate(merged, 1):
        item["speaker"] = f"Speaker {item.pop('speaker_id') + 1}"
        item["id"] = i
    return merged


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("audio", type=Path)
    parser.add_argument("--output-dir", type=Path,
                        default=Path("/mnt/e/meeting-asr/benchmark/diarization_probe"))
    parser.add_argument("--device", choices=["auto", "cpu", "cuda"], default="auto")
    parser.add_argument("--cache-dir", type=Path, default=Path("/mnt/e/models/3d-speaker"))
    parser.add_argument("--min-speakers", type=int, default=1)
    parser.add_argument("--max-speakers", type=int, default=8)
    parser.add_argument("--oracle-speakers", type=int, default=None,
                        help="debug only; default is automatic spectral eigengap count")
    parser.add_argument("--cluster-pval", type=float, default=0.012)
    args = parser.parse_args()
    if not args.audio.is_file():
        parser.error(f"audio not found: {args.audio}")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    device = get_device(args.device)
    if args.min_speakers < 1 or args.max_speakers < args.min_speakers:
        parser.error("invalid speaker range")

    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()
    started = time.perf_counter()
    audio, sample_rate = sf.read(str(args.audio), dtype="float32", always_2d=True)
    if sample_rate != SAMPLE_RATE:
        raise RuntimeError(f"input WAV must be {SAMPLE_RATE} Hz, got {sample_rate}")
    wav = torch.from_numpy(audio.mean(axis=1)).unsqueeze(0)
    audio_duration = wav.shape[-1] / SAMPLE_RATE
    load_started = time.perf_counter()
    vad, extractor, embedder, cluster = load_components(device, args.cache_dir)
    load_seconds = time.perf_counter() - load_started

    vad_started = time.perf_counter()
    intervals = vad_intervals(vad, wav)
    chunks = make_subsegments(intervals)
    vad_seconds = time.perf_counter() - vad_started
    if not chunks:
        raise RuntimeError("VAD returned no speech segments")

    emb_started = time.perf_counter()
    embeddings = extract_embeddings(chunks, wav, extractor, embedder, device)
    embedding_seconds = time.perf_counter() - emb_started
    cluster = CommonClustering(
        cluster_type="spectral", mer_cos=0.8, min_num_spks=args.min_speakers,
        max_num_spks=args.max_speakers, min_cluster_size=4,
        oracle_num=args.oracle_speakers, pval=args.cluster_pval,
    )
    cluster_started = time.perf_counter()
    labels = cluster(embeddings, speaker_num=args.oracle_speakers)
    cluster_seconds = time.perf_counter() - cluster_started
    raw = [[s, e, int(label)] for (s, e), label in zip(chunks, labels)]
    processed = process_segments(raw)
    speaker_count = len({x[2] for x in raw})
    speaker_duration = {f"Speaker {i + 1}": 0.0 for i in range(speaker_count)}
    for s, e, label in raw:
        speaker_duration[f"Speaker {label + 1}"] += e - s
    short = {"lt_0_5": 0, "0_5_to_1": 0, "1_to_2": 0}
    for s, e, _ in raw:
        d = e - s
        if d < 0.5: short["lt_0_5"] += 1
        elif d < 1: short["0_5_to_1"] += 1
        elif d < 2: short["1_to_2"] += 1
    vad_short = {"lt_0_5": 0, "0_5_to_1": 0, "1_to_2": 0}
    for start, end in intervals:
        d = end - start
        if d < 0.5: vad_short["lt_0_5"] += 1
        elif d < 1: vad_short["0_5_to_1"] += 1
        elif d < 2: vad_short["1_to_2"] += 1
    switches = sum(a[2] != b[2] for a, b in zip(raw, raw[1:]))
    total_seconds = time.perf_counter() - started
    metrics = {
        "audio": str(args.audio), "audio_duration": round(audio_duration, 3),
        "device": str(device), "diarization_time": round(total_seconds, 3),
        "rtf": round(total_seconds / audio_duration, 5), "model_load_time": round(load_seconds, 3),
        "vad_time": round(vad_seconds, 3), "embedding_time": round(embedding_seconds, 3),
        "clustering_time": round(cluster_seconds, 3), "speaker_count": speaker_count,
        "segment_count": len(processed), "raw_segment_count": len(raw),
        "speaker_duration_per_speaker": {k: round(v, 3) for k, v in speaker_duration.items()},
        "short_segment_count": short, "speaker_switch_count": switches,
        "vad_interval_count": len(intervals), "vad_short_interval_count": vad_short,
        "peak_cpu_rss_mb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1),
        "overlap_supported": False, "oom": False, "errors": [],
        "vad_model": f"{VAD_MODEL}@{VAD_REVISION}",
        "embedding_model": f"{EMBED_MODEL}@{EMBED_REVISION}",
        "cluster": {"type": "3D-Speaker spectral", "pval": args.cluster_pval,
                    "min_speakers": args.min_speakers, "max_speakers": args.max_speakers,
                    "oracle_speakers": args.oracle_speakers},
        "subsegment": {"duration": 1.5, "step": 0.75},
    }
    if torch.cuda.is_available():
        metrics["peak_vram"] = {
            "max_memory_allocated_bytes": torch.cuda.max_memory_allocated(),
            "max_memory_reserved_bytes": torch.cuda.max_memory_reserved(),
            "max_memory_allocated_gb": round(torch.cuda.max_memory_allocated() / 2**30, 3),
            "max_memory_reserved_gb": round(torch.cuda.max_memory_reserved() / 2**30, 3),
        }
    else:
        metrics["peak_vram"] = None
    (args.output_dir / "diarization_raw.json").write_text(json.dumps({
        "audio_duration": audio_duration, "vad_intervals": intervals,
        "subsegments": raw, "note": "Raw CAM++ window labels; no merge or time smoothing."
    }, ensure_ascii=False, indent=2))
    (args.output_dir / "diarization_segments.json").write_text(json.dumps({
        "audio_duration": audio_duration, "segments": processed,
        "note": "Only adjacent same-speaker windows within 0.20s were merged."
    }, ensure_ascii=False, indent=2))
    (args.output_dir / "diarization_summary.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=2))
    print(json.dumps(metrics, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except torch.cuda.OutOfMemoryError as exc:
        print(json.dumps({"oom": True, "error": str(exc)}), file=sys.stderr)
        raise
