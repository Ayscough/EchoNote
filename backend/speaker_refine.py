"""Optional local diarization and forced alignment of existing Mac transcripts."""
import hashlib
import json
import os
import subprocess
import sys
import uuid
from pathlib import Path

DIAR = "3d-speaker-onnx"
ALIGN = "Qwen3-ForcedAligner-0.6B-bf16"
REVISION = "53c8c0e46733eec430e4b53dd6471d0e5dee45f8"
FILES = ("config.json", "model.safetensors", "vocab.json", "merges.txt",
         "tokenizer_config.json", "preprocessor_config.json")
RELEASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/"


def ready(root):
    return all((root / ALIGN / f).is_file() for f in FILES) and all(
        (root / DIAR / f).is_file() for f in ("embedding.onnx", "segmentation.onnx"))


def ensure(root):
    if ready(root):
        return
    import tarfile
    import urllib.request
    from io import BytesIO
    from huggingface_hub import snapshot_download
    folder = root / DIAR
    folder.mkdir(exist_ok=True, parents=True)
    for name, url, sha in [
        ("embedding.onnx", "speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",
         "53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b"),
        ("segmentation.onnx", "speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2",
         "220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079"),
    ]:
        path = folder / name
        if path.is_file():
            continue
        print("下载 " + name, flush=True)
        with urllib.request.urlopen(RELEASE + url, timeout=90) as response:
            data = response.read()
        if url.endswith(".bz2"):
            with tarfile.open(fileobj=BytesIO(data), mode="r:bz2") as archive:
                data = archive.extractfile("sherpa-onnx-pyannote-segmentation-3-0/model.onnx").read()
        if hashlib.sha256(data).hexdigest() != sha:
            raise ValueError("模型校验失败")
        tmp = folder / (name + ".part")
        tmp.write_bytes(data)
        os.replace(tmp, path)
    if not ready(root):
        print("下载 " + ALIGN, flush=True)
        snapshot_download("mlx-community/" + ALIGN, revision=REVISION, local_dir=str(root / ALIGN),
                          allow_patterns=["*.json", "*.safetensors", "*.txt", "*.model"])


def speaker_at(start, end, turns):
    scores = {}
    for a, b, speaker in turns:
        overlap = max(0, min(end, b) - max(start, a))
        if overlap:
            scores[speaker] = scores.get(speaker, 0) + overlap
    if not scores:
        return "Unknown"
    best = max(scores, key=scores.get)
    return best if scores[best] > sum(scores.values()) * .55 else "Unknown"


def refine(segment, items, turns):
    """Slice exact source text at aligned word offsets, retaining punctuation."""
    text, start, end = segment["text"], segment["start"], segment["end"]
    turns = [t for t in turns if t[1] > start and t[0] < end]
    words = []
    pos = 0
    for item in items:
        idx = text.find(item.text, pos)
        if idx < 0 or not item.text:
            continue
        pos = idx + len(item.text)
        a = max(start, start + item.start_time, words[-1]["start"] if words else start)
        b = min(end, max(a + .01, start + item.end_time))
        if b <= a:
            continue
        words.append(dict(text=item.text, start=round(a, 3), end=round(b, 3), offset=idx,
                          speaker=speaker_at(a, b, turns)))
    if not words:
        return [segment]
    # Bridge short unvoiced gaps only when adjacent speakers agree.
    for i in range(1, len(words)-1):
        if words[i]["speaker"] == "Unknown" and words[i-1]["speaker"] == words[i+1]["speaker"]:
            words[i]["speaker"] = words[i-1]["speaker"]
    cuts = [0]
    for i, word in enumerate(words[1:], 1):
        prev = words[i-1]
        if word["start"] <= prev["start"]:
            continue
        if (word["speaker"] != prev["speaker"] or word["start"] - prev["end"] > 1.2
                or word["start"] - words[cuts[-1]]["start"] > 12
                or (word["start"] - words[cuts[-1]]["start"] > 3 and
                    any(c in text[prev["offset"]:word["offset"]] for c in "。？！!?"))):
            cuts.append(i)
    result = []
    for i, j in zip(cuts, cuts[1:] + [len(words)]):
        unit = words[i:j]
        a = unit[0]["start"]
        b = min(max(w["end"] for w in unit), words[j]["start"] if j < len(words) else end)
        if b <= a:
            return [segment]
        speaker = speaker_at(a, b, turns)
        part = text[words[i]["offset"] if i else 0:words[j]["offset"] if j < len(words) else None]
        result.append({**segment, "id": f'{segment["id"]}:word{i}', "parent_id": segment["id"],
                       "start": a, "end": b, "text": part, "speaker": speaker,
                       "speaker_confidence": round(min(1, sum(max(0, min(b, y)-max(a, x)) for x, y, s in turns
                                                               if s == speaker)/(b-a)), 3),
                       "timestamp_quality": "forced_alignment", "alignment_units": unit})
    return result


def run(source, audio, target, root, count=0):
    import soundfile as sf
    import mlx.core as mx
    import sherpa_onnx as so
    from mlx_audio.stt import load as load_stt
    raw = source.read_bytes()
    payload = json.loads(raw)
    ensure(root)
    work = target.parent
    work.mkdir(exist_ok=True, parents=True)
    wav = work / "normalized.wav"
    if not wav.exists():
        wav = work / ("speaker-" + uuid.uuid4().hex + ".wav")
        subprocess.run(["ffmpeg", "-v", "error", "-i", str(audio), "-ac", "1", "-ar", "16000", str(wav)], check=True)
    samples, rate = sf.read(str(wav), dtype="float32")
    if rate != 16000 or samples.ndim != 1:
        raise ValueError("需要 16 kHz 单声道音频")
    print("分析声纹与说话区间", flush=True)
    config = so.OfflineSpeakerDiarizationConfig(
        segmentation=so.OfflineSpeakerSegmentationModelConfig(
            pyannote=so.OfflineSpeakerSegmentationPyannoteModelConfig(
                model=str(root / DIAR / "segmentation.onnx")), num_threads=3),
        embedding=so.SpeakerEmbeddingExtractorConfig(model=str(root / DIAR / "embedding.onnx"), num_threads=3),
        clustering=so.FastClusteringConfig(num_clusters=count or -1, threshold=.8),
        min_duration_on=.2, min_duration_off=.35)
    diar = so.OfflineSpeakerDiarization(config)
    turns, ids = [], {}
    for seg in diar.process(samples).sort_by_start_time():
        label = ids.setdefault(seg.speaker, f"Speaker {len(ids)+1}")
        turns.append((seg.start, seg.end, label))
    if not turns:
        raise ValueError("没有识别出有效语音")
    if count and len(ids) != count:
        raise ValueError(f"仅找到 {len(ids)} 组声纹，请减少人数或留空自动估计。")
    del diar
    mx.clear_cache()
    align = load_stt(str(root / ALIGN))
    segments = []
    original = payload["segments"]
    for n, seg in enumerate(original, 1):
        print(f"对齐文字 · {n}/{len(original)}", flush=True)
        chunk = samples[round(seg["start"]*rate):round(seg["end"]*rate)]
        items = align.generate(audio=chunk, text=seg["text"], language="Chinese").items
        segments.extend(refine(seg, items, turns))
        if n % 10 == 0:
            mx.clear_cache()
    if not any("parent_id" in s for s in segments):
        raise ValueError("无法对齐语音与文稿")
    if "".join(s["text"] for s in original) != "".join(s["text"] for s in segments):
        raise ValueError("对齐结果未通过文字完整性检查。")
    payload["segments"] = segments
    meta = payload["metadata"]
    meta["diarization"] = dict(status="completed", model=DIAR, requested_count=count, speaker_count=len(ids),
                               speaker_count_verified=False, overlap_supported=False)
    meta["aligner_model"] = ALIGN
    meta["diarization"]["threshold"] = .8
    meta["timestamp_resolution_note"] = "按模型预测的词级时间和说话人变化切分，未对齐段保留原始时间。"
    payload["source_digest"] = hashlib.sha256(raw).hexdigest()
    temp = target.with_suffix(".tmp")
    temp.write_text(json.dumps(payload, ensure_ascii=False))
    os.replace(temp, target)


if __name__ == "__main__":
    run(*map(Path, sys.argv[1:5]), int(sys.argv[5]))

