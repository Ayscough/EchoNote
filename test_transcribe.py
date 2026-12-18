import time
import torch
from transformers import AutoProcessor, AutoModelForMultimodalLM

MODEL_PATH = "/mnt/e/models/Qwen3-ASR-1.7B-hf"
AUDIO_PATH = "/mnt/e/meeting-asr/input/test.wav"

print("GPU:", torch.cuda.get_device_name(0))

print("\n加载 processor...")
processor = AutoProcessor.from_pretrained(
    MODEL_PATH,
    local_files_only=True,
)

print("加载模型...")
t0 = time.time()

model = AutoModelForMultimodalLM.from_pretrained(
    MODEL_PATH,
    dtype=torch.bfloat16,
    device_map="cuda",
    local_files_only=True,
)

print(f"模型加载完成：{time.time() - t0:.1f}s")

print("\n开始处理音频...")

inputs = processor.apply_transcription_request(
    audio=AUDIO_PATH,
)

inputs = inputs.to(model.device, model.dtype)

print("开始生成转写结果...")
t1 = time.time()

with torch.inference_mode():
    output_ids = model.generate(
        **inputs,
        max_new_tokens=512,
        num_beams=1,
        do_sample=False,
    )

generated_ids = output_ids[:, inputs["input_ids"].shape[1]:]

raw = processor.decode(
    generated_ids,
    skip_special_tokens=False,
)[0]

print(f"\n转写耗时：{time.time() - t1:.1f}s")

print("\n========== RAW RESULT ==========")
print(raw)
print("================================")
