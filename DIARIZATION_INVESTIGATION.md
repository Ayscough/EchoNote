# DIARIZATION_INVESTIGATION

## 1. 结论

真实 3045.781 秒会议音频已完成独立 diarization。最终采用 3D-Speaker 官方推理结构：

`FSMN-VAD → 1.5s/0.75s 全局 subsegment → CAM++ embedding → spectral clustering → official compressed segment`

自动聚类得到 5 个 speaker。GPU 运行 24.045 秒，RTF 0.00789；CPU 运行 30.818 秒，RTF 0.01012。两者均无 OOM。

## 2. 组件职责

- FSMN-VAD：`iic/speech_fsmn_vad_zh-cn-16k-common-pytorch@v2.0.4`，负责 speech/non-speech 时间区间。
- CAM++：`iic/speech_campplus_sv_zh_en_16k-common_advanced@v1.0.0`，只负责每个 1.5 秒语音窗口的 192 维 speaker embedding。
- 3D-Speaker subsegment：将完整音频中的 VAD 区间切为 1.5 秒窗口，步长 0.75 秒；不是 ASR 的 120 秒 chunk。
- 3D-Speaker spectral clustering：对整场会议所有 embedding 一次性聚类，并通过 eigengap 自动估计人数。
- compressed segment：复用官方规则合并同 speaker，并在不同 speaker 的重叠 embedding 窗口处取中点；因此非 overlap 模式输出不重叠。

CAM++ 不包含 VAD、segmentation 或 clustering。它本质上是 speaker verification/embedding 模型。

## 3. 自动 speaker count

默认没有指定人数，参数为：

- `min_speakers=1`
- `max_speakers=8`
- `oracle_speakers=null`
- spectral `pval=0.012`
- `mer_cos=0.8`
- `min_cluster_size=4`

人数由 3D-Speaker spectral clustering 的特征值间隙自动决定。`--oracle-speakers` 仅作为 debug 对照接口，默认不使用。

## 4. 真实会议结果

| 指标 | GPU | CPU |
|---|---:|---:|
| audio_duration | 3045.781 s | 3045.781 s |
| diarization_time | 24.045 s | 30.818 s |
| RTF | 0.00789 | 0.01012 |
| model_load_time | 4.401 s | 3.633 s |
| VAD time | 16.201 s | 3.917 s |
| embedding time | 1.628 s | 21.252 s |
| clustering time | 0.360 s | 0.335 s |
| speaker_count | 5 | 5 |
| processed segment_count | 616 | 615 |
| raw subsegment_count | 2319 | 2319 |
| speaker switches | 86 | 84 |
| peak VRAM allocated | 0.317 GB | 0 GB |
| peak VRAM reserved | 0.453 GB | 0 GB |
| peak process RSS | 2590 MB | 2392 MB |
| OOM | false | false |

GPU/CPU 的最终 segment 数相差 1、speaker switch 相差 2，说明该结果对设备数值有轻微敏感性，但自动人数一致。不能仅凭这一点宣称 speaker 标签已达到人工准确率。

按 GPU 结果的 speaker duration：

- Speaker 1：2200.360 s
- Speaker 2：312.720 s
- Speaker 3：223.360 s
- Speaker 4：160.820 s
- Speaker 5：248.610 s

## 5. 输出文件

GPU 默认结果：

- `/mnt/e/meeting-asr/benchmark/diarization_probe/diarization_raw.json`
- `/mnt/e/meeting-asr/benchmark/diarization_probe/diarization_segments.json`
- `/mnt/e/meeting-asr/benchmark/diarization_probe/diarization_summary.json`

CPU 对照结果：

- `/mnt/e/meeting-asr/benchmark/diarization_probe/cpu/diarization_raw.json`
- `/mnt/e/meeting-asr/benchmark/diarization_probe/cpu/diarization_segments.json`
- `/mnt/e/meeting-asr/benchmark/diarization_probe/cpu/diarization_summary.json`

`diarization_raw.json` 保存全部 2319 个全局时间 subsegment 及其原始 cluster label；没有按 ASR 文本、字符数或 120 秒 chunk 推算时间。`diarization_segments.json` 只做官方 compressed segment 处理，不人为修改 speaker 结果。

## 6. 短发言

FSMN-VAD 的全局输出包含：

- 小于 0.5 秒：105 个
- 0.5–1 秒：485 个
- 1–2 秒：366 个

官方 CAM++ diarization 路径的固定 1.5 秒 embedding window 导致最终 CAM++ segment 中小于 0.5 秒为 0 个、0.5–1 秒为 346 个、1–2 秒为 1973 个。短 VAD 区间会被窗口化，不能认为每个“嗯/对/好的”都得到独立可靠 speaker 标签。

这是当前方案的明确限制，而不是通过后处理掩盖的问题。

## 7. Overlapping speech

`overlap_supported = false`。

当前没有启用 3D-Speaker 的可选 pyannote segmentation overlap 路径，也没有 Hugging Face token。FSMN-VAD + CAM++ + spectral clustering 是单标签 diarization：同一时间点最多归属一个 speaker。多人同时说话时可能只保留主导声音或产生错误归属，不能输出两个并行 speaker segment。

## 8. 人工抽查

抽查点和 speaker change 点已写入：

`./DIARIZATION_CHECK.md`

当前环境不能进行人耳播放确认，因此报告只记录了可复核的时间点，没有伪造“听音正确”。自动检查覆盖开头、10/25/40 分钟、结尾及 speaker change 附近；正式生产前必须由人在原始音频播放器中确认这些点。

## 9. 推荐参数

短期作为独立 diarization 默认参数：

```text
--device cuda
--min-speakers 1
--max-speakers 8
--cluster-pval 0.012
CAM++ embedding window = 1.5 s
CAM++ embedding step = 0.75 s
overlap_supported = false
```

完整会议必须一次性做 VAD、embedding 和 clustering，不能按 ASR 120 秒 chunk 分别聚类。这样 speaker ID 才在整场会议中保持一致。

对于最终 ASR + Aligner 生产流水线，建议将 diarization 放在 CPU：本次 CPU RTF 0.01012，约 31 秒处理 50 分钟音频，速度已经足够；同时可以让 GPU 专用于 ASR 和 Forced Aligner，降低显存争用。若追求离线 benchmark 最短时间，GPU 仍快约 6.8 秒。

## 10. 已知限制

1. 目前没有人工标注，不能计算 DER、WER 或 CER。
2. speaker 名称只是聚类标签，不是姓名。
3. 自动 speaker 数在本音频上得到 5，但不能外推到所有会议。
4. 设备切换造成少量 segment/switch 差异。
5. 1.5 秒固定 embedding window 对亚秒级发言不理想。
6. 未启用 overlapping speech segmentation。
7. ModelScope 音频 pipeline 在本环境有若干依赖要求；依赖已安装到当前 uv 环境，模型缓存位于 `/mnt/e/models/3d-speaker/`。
8. 当前脚本依赖 `/mnt/e/meeting-asr/benchmark/3d-speaker-src` 中的 3D-Speaker 官方源码快照；该快照仅用于调用官方 CAM++、FBank 和 clustering 实现。

## 11. 复现

```bash
uv run python diarization_probe.py \
  "/mnt/e/meeting-asr/benchmark/preprocessed/test.16k_mono.wav"

uv run python diarization_probe.py \
  "/mnt/e/meeting-asr/benchmark/preprocessed/test.16k_mono.wav" \
  --device cpu \
  --output-dir /mnt/e/meeting-asr/benchmark/diarization_probe/cpu
```
