#!/usr/bin/env python3
"""Run a short audio clip through one local MLX ASR model."""
import argparse
import json
import time
from pathlib import Path

from mlx_audio.stt import load

ROOT = Path(__file__).resolve().parents[1]
MODELS = {
    "qwen-fp16": ROOT / "models/Qwen3-ASR-1.7B-bf16",
}

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("model", choices=MODELS)
parser.add_argument("audio", type=Path)
args = parser.parse_args()
audio = args.audio.expanduser().resolve(strict=True)
start = time.perf_counter()
model = load(str(MODELS[args.model]))
if args.model == "qwen-fp16":
    import mlx.core as mx
    model.set_dtype(mx.float16)
    mx.eval(model.parameters())
loaded = time.perf_counter()
result = model.generate(str(audio), max_tokens=2048)
end = time.perf_counter()
print(json.dumps({"model": args.model, "audio": str(audio), "text": result.text,
                  "load_seconds": round(loaded - start, 2),
                  "inference_seconds": round(end - loaded, 2)}, ensure_ascii=False, indent=2))
