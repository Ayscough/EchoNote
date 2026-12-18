import time
import torch
from transformers import AutoModelForMultimodalLM

MODEL_PATH = "/mnt/e/models/Qwen3-ASR-1.7B-hf"

def show_vram(title):
    free, total = torch.cuda.mem_get_info()
    print(f"\n=== {title} ===")
    print("GPU:", torch.cuda.get_device_name(0))
    print(f"总显存: {total / 1024**3:.2f} GB")
    print(f"空闲显存: {free / 1024**3:.2f} GB")
    print(f"PyTorch 已分配: {torch.cuda.memory_allocated() / 1024**3:.2f} GB")
    print(f"PyTorch 已保留: {torch.cuda.memory_reserved() / 1024**3:.2f} GB")

def main():
    print("Torch:", torch.__version__)
    print("CUDA:", torch.cuda.is_available())

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA 不可用")

    show_vram("加载前")

    print("\n开始加载 Qwen3-ASR-1.7B-hf...")
    start = time.time()

    model = AutoModelForMultimodalLM.from_pretrained(
        MODEL_PATH,
        torch_dtype=torch.bfloat16,
        device_map="cuda",
        local_files_only=True,
    )

    print(f"\n模型加载成功！耗时：{time.time() - start:.1f} 秒")
    show_vram("加载后")

    print("\n模型类型:", type(model).__name__)

    input("\n模型保持在显存中，按 Enter 退出...")

if __name__ == "__main__":
    main()
