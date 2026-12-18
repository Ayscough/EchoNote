import torch
from transformers import AutoProcessor, AutoModelForMultimodalLM

model_id = "Qwen/Qwen3-ASR-1.7B-hf"

print("GPU:", torch.cuda.get_device_name(0))
print("开始加载 Qwen3-ASR-1.7B-hf...")

processor = AutoProcessor.from_pretrained(model_id)

model = AutoModelForMultimodalLM.from_pretrained(
    model_id,
    device_map="auto",
    torch_dtype=torch.bfloat16,
)

print("加载成功！")
print("Model device:", model.device)
print(
    "Allocated:",
    round(torch.cuda.memory_allocated() / 1024**3, 2),
    "GB",
)
print(
    "Reserved:",
    round(torch.cuda.memory_reserved() / 1024**3, 2),
    "GB",
)

