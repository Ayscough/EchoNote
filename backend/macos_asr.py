#!/usr/bin/env python3
"""Local Qwen MLX transcription; segment times are audio chunk boundaries."""
import argparse
import json
import math
import os
import subprocess
import time
from pathlib import Path

import mlx.core as mx
import soundfile as sf
from mlx_audio.stt import load

ROOT = Path(__file__).resolve().parents[1]
p = argparse.ArgumentParser()
p.add_argument('audio', type=Path)
p.add_argument('--output-dir', type=Path, required=True)
p.add_argument('--keep-temp', action='store_true')
p.add_argument('--resume', action='store_true')
p.add_argument('--source-stem')
args = p.parse_args()
if args.resume:
    print('当前 Mac 转写从头重新运行，暂不支持分段缓存恢复。', flush=True)
model_path = Path(os.environ.get('MEETING_MLX_ASR_MODEL') or ROOT / 'models/Qwen3-ASR-1.7B-bf16').expanduser()
if not model_path.is_dir():
    raise SystemExit(f'Qwen MLX model not found: {model_path}')
args.output_dir.mkdir(parents=True, exist_ok=True)
work = args.output_dir / 'work'
work.mkdir(exist_ok=True)
wav_path = work / 'normalized.wav'
subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', str(args.audio), '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', str(wav_path)], check=True)
model = load(str(model_path))
model.set_dtype(mx.float16)
mx.eval(model.parameters())
segments = []
peak = 0.0
started = time.monotonic()
with sf.SoundFile(wav_path) as audio:
    duration = len(audio) / audio.samplerate
    total = math.ceil(duration / 30)
    for i in range(total):
        samples = audio.read(30 * audio.samplerate, dtype='float32')
        if samples.size:
            peak = max(peak, float(abs(samples).max()))
        result = model.generate(mx.array(samples), max_tokens=2048)
        text = result.text.strip()
        if text:
            segments.append({'id': f'seg_{i+1:05d}', 'start': i * 30, 'end': min((i+1)*30, duration), 'speaker': 'Unknown', 'speaker_confidence': 0.0, 'text': text, 'timestamp_quality': 'chunk', 'alignment_units': []})
        print(f'ASR chunk {i+1}/{total}', flush=True)
if not segments:
    detail = '未识别到语音文字。'
    if duration < 2:
        detail += f'录音只有 {duration:.1f} 秒，请录制更长的语音后重试。'
    if peak < 0.02:
        detail += '录音声音很小，请检查系统输入设备和麦克风音量。'
    raise SystemExit(detail)
stem = args.source_stem or args.audio.stem
metadata = {'source_file': str(args.audio), 'source_stem': stem, 'duration_seconds': duration, 'language': 'auto', 'asr_model': str(model_path), 'timestamp_resolution_note': '时间为30秒音频分段边界，未进行精细对齐。', 'diarization': {'speaker_count': 0, 'speaker_count_verified': False, 'overlap_supported': False, 'status': 'not_available'}}
payload = {'metadata': metadata, 'segments': segments}
(args.output_dir / f'{stem}.json').write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
(args.output_dir / 'FINAL_TRANSCRIPT_CHECK.json').write_text(json.dumps({'segments': []}, ensure_ascii=False), encoding='utf-8')
print(f'完成：{len(segments)} 段；时间为分段边界，可在文稿中区分发言人并对齐时间。耗时 {time.monotonic()-started:.1f} 秒', flush=True)
