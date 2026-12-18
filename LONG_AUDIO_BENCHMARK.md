# LONG_AUDIO_BENCHMARK

## 1. 当前硬件

- RTX 4080 Laptop GPU; 12 GB class VRAM (nvidia-smi: 12282 MiB total).
- WSL2 Ubuntu 24.04; CUDA available.
- Benchmark environment: Python 3.11.16, PyTorch 2.11.0+cu128, Transformers 5.17.0.

## 2. 模型

- Local `/mnt/e/models/Qwen3-ASR-1.7B-hf`
- BF16; native Transformers `AutoProcessor` + `AutoModelForMultimodalLM`; no vLLM and no ASR pipeline.

## 3. 官方长音频机制调查

- The official QwenLM wrapper (`qwen_asr/inference/utils.py`) defines `MAX_ASR_INPUT_SECONDS = 1200` (20 minutes) for ASR. Its `split_audio_into_chunks()` splits only when longer than that, searches ±5 seconds around the target for the lowest-energy 100 ms window, and preserves the waveform exactly with no overlap or gap.
- The official wrapper then runs Transformers inference on those chunks and merges them in order. It does not use Silero VAD or speaker diarization in this path.
- Native HF `apply_transcription_request()` is a request/formatting helper: it builds the chat template, optionally pre-fills `language <NAME><asr_text>`, and calls the processor. It does not perform long-file splitting or text merging.
- The HF feature extractor has a 30-second configuration default, but in the tested Transformers 5.17.0 implementation it accepts variable-length audio and emitted features for 60 s, 300 s, and 1200 s. This is an implementation capability, not a reason to feed an entire meeting as one request.
- Official documentation recommends the helper entry point and says to increase `max_new_tokens` for long audio; the official wrapper defaults to/uses a 1200 s ASR cap and 4096-token long-audio setting. Forced alignment has a separate 180 s/3-minute limit and was not used.
- Sources checked: [QwenLM/Qwen3-ASR](https://github.com/QwenLM/Qwen3-ASR), [official inference utils.py](https://github.com/QwenLM/Qwen3-ASR/blob/main/qwen_asr/inference/utils.py), [Qwen3-ASR HF model card](https://huggingface.co/Qwen/Qwen3-ASR-1.7B-hf), and [Transformers Qwen3 ASR docs](https://huggingface.co/docs/transformers/main/en/model_doc/qwen3_asr).

## 4. 实验方案

- Real file used: `test.m4a`, 3045.78 s (50.76 min). Original was not modified.
- Preprocessing: FFmpeg → mono, 16 kHz, signed PCM WAV at `/mnt/e/meeting-asr/benchmark/preprocessed/test.16k_mono.wav`.
- Fixed cuts: 30/60/120/300 s, no overlap.
- Official cut: official low-energy splitter with 1200 s maximum.
- Direct input: 300/600/1200 s only; no full 50-minute direct run because it exceeds the official 1200 s limit.
- Boundary sensitivity: additional full-file 60 s + 2 s overlap run with deterministic suffix/prefix merge.

## 5. Benchmark 表格

| 方法 | Chunk | RTF | 峰值显存 | 边界问题 | 稳定性 |
|---|---:|---:|---:|---|---|
| fixed_30s_ov0s | 102 (29.9/30.0s) | 0.0551 | 4.32 GB allocated; 4.19 GB reserved | repeat 0, loss suspicion 7 | OK |
| fixed_60s_ov0s | 51 (59.7/60.0s) | 0.0517 | 4.56 GB allocated; 4.19 GB reserved | repeat 0, loss suspicion 12 | OK |
| fixed_120s_ov0s | 26 (117.1/120.0s) | 0.0555 | 5.02 GB allocated; 4.19 GB reserved | repeat 0, loss suspicion 5 | OK |
| fixed_300s_ov0s | 11 (276.9/300.0s) | 0.0584 | 6.42 GB allocated; 4.19 GB reserved | repeat 0, loss suspicion 2 | OK |
| official_energy | 3 (1015.3/1203.9s) | 0.1139 | 13.44 GB allocated; 4.19 GB reserved | repeat 0, loss suspicion 1 | OK |
| direct_300s | 1 (300.0/300.0s) | 0.0576 | 6.42 GB allocated; 4.19 GB reserved | repeat 0, loss suspicion 0 | OK |
| direct_600s | 1 (600.0/600.0s) | 0.0613 | 8.75 GB allocated; 4.19 GB reserved | repeat 0, loss suspicion 0 | OK |
| direct_1200s | 1 (1200.0/1200.0s) | 0.1199 | 13.40 GB allocated; 4.19 GB reserved | repeat 0, loss suspicion 0 | OK |
| fixed_60s_ov2s | 53 (59.4/60.0s) | 0.0544 | 4.56 GB allocated; 4.28 GB reserved | repeat 8, loss suspicion 6 | OK |

Full machine-readable metrics: `results/benchmark_results.json`. Human table: `results/benchmark_results.md`. Verbatim boundary excerpts: `results/comparison.md`.

## 6. 识别质量比较

No formal WER/CER was calculated because there is no human reference transcript. The output length and boundary heuristics are screening signals only. Manual listening is required for accuracy claims. The 60 s + 2 s output is longer than 60 s no-overlap (16864 vs 16263 characters), but this alone does not prove higher accuracy; it also has 8 suspected repeats.

## 7. 边界问题比较

- Fixed 30/60/120/300 s cuts have no detected direct repeated suffix/prefix, but hard-boundary loss suspicion remains (7/12/5/2).
- The 2 s overlap run detected 8 repeated-boundary candidates and 6 loss candidates before/alongside merge heuristics. Overlap therefore adds work and can introduce repetition; it is not automatically better.
- The report deliberately labels loss as “疑似”: without a timestamped reference or human listening, it cannot distinguish a true lost word from a natural phrase ending.

## 8. 推荐的最终实现

**建议生产默认：官方 low-energy boundary splitter with a lower practical cap of 120 s, no overlap, one model process.**

The official 1200 s mechanism is supported and did not OOM, but it is too coarse for meeting transcription: its 3 chunks ran at RTF 0.1139, had the highest memory pressure, and produced fewer characters (15821) than 60/120 s fixed cuts. Fixed 30/60/120 s were faster and showed more manageable memory. A 120 s cap keeps chunks short enough for decoder context and uses the same official boundary-search idea, while avoiding unnecessary overlap duplication.

For highest-risk sections, retain the chunk offsets and allow manual replay of neighboring audio. Do not claim automatic loss detection as definitive.

## 9. 最终推荐参数

- `chunk_strategy`: official low-energy boundary search, target 120 s (the ±5 s search can make an individual chunk slightly longer; enforce a hard cap only if a strict limit is required).
- `search_expand_sec`: 5.0.
- `energy_window`: 100 ms.
- `overlap`: 0 s by default; do not use 2–3 s globally.
- `generation`: `do_sample=False`, `num_beams=1`, `max_new_tokens=4096`, language hint `Chinese` when known.
- Keep `max_inference_batch_size=1` for this single-stream 12 GB machine; the benchmark intentionally used sequential inference.
- If a later reference-based audit proves frequent boundary loss, test 1 s overlap only on flagged regions and merge using timestamp/audio alignment rather than blind text concatenation.

## 10. 后续生产方案

```text
m4a
  → ffmpeg: mono / 16 kHz / PCM WAV
  → official low-energy splitter (max 120 s, exact contiguous chunks)
  → load Qwen3-ASR-1.7B-hf BF16 once
  → sequential native Transformers apply_transcription_request + greedy generate
  → ordered merge (no overlap by default)
  → txt/md with chunk offsets and processing log
```

### Scope and limitations

- Only one real meeting audio was tested; no formal accuracy metric is possible without a reference.
- No Silero VAD was installed or needed: the official energy splitter satisfied the long-audio boundary requirement without a second neural model.
- Physical peak sampling was captured for the overlap run at 5486 MiB including the model. PyTorch allocator counters are retained exactly in JSON, but reserved values should not be interpreted as physical VRAM without `nvidia-smi`.
- The benchmark script is directly runnable from `./benchmark_long_audio.py`.
