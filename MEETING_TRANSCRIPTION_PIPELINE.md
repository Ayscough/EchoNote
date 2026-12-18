# MEETING_TRANSCRIPTION_PIPELINE

## 1. 最终架构

```text
m4a
  -> FFmpeg mono / 16 kHz / PCM WAV
  -> Qwen3-ASR low-energy split, target 120 s, ±5 s, 100 ms, no overlap
  -> Qwen3-ASR-1.7B-hf on GPU
  -> Qwen3-ForcedAligner-0.6B-hf on GPU, one window per ASR chunk
  -> global character timeline

full normalized WAV
  -> FSMN-VAD on CPU
  -> CAM++ embedding on CPU
  -> 3D-Speaker spectral clustering on full meeting
  -> global speaker timeline

character timeline + speaker timeline
  -> speaker-aware sentence aggregation
  -> canonical JSON
  -> Markdown / TXT / SRT
```

ASR、Forced Aligner、diarization 均只加载一次。ASR 和 alignment 在 GPU 阶段顺序执行，阶段结束释放模型和 CUDA cache；diarization 在 CPU 阶段运行。

## 2. 实现文件

生产脚本：

`./transcribe_meeting.py`

测试：

`./test_transcribe_meeting.py`

测试结果：4 passed。

## 3. Global Timeline

ASR chunk 保存 `chunk_id`、`global_start`、`global_end`。Forced Aligner 的局部时间通过：

```text
global_start = chunk.global_start + local_start
global_end = chunk.global_start + local_end
```

转换后 canonical JSON 不依赖 chunk-local timestamp。所有 alignment unit 都使用原始完整会议时间轴。

## 4. Alignment

模型：`Qwen3-ForcedAligner-0.6B-hf`

- 中文按字级 alignment 保存
- 实际时间分辨率约 80 ms
- 每个 alignment window 不超过约 125 秒，低于 180 秒约束
- zero-duration unit 原样保留
- 没有插值、平均修补或按文本长度推算
- 句子的边界优先使用有效 duration unit；zero-duration 字符仍保留在 `alignment_units`

本次全量运行：

- alignment units：14961
- zero-duration units：1684

## 5. Sentence Aggregation

聚合依据：

1. ASR 文本中的中文终止标点
2. 对齐 unit 之间的明显停顿（当前保护阈值 0.9 秒）
3. unit 级 speaker change
4. 最大 80 个 unit 的长度保护

跨 speaker 时只在 alignment unit 之间拆分，不在单个字内部切割。

本次产生：

- 最终 segment：426
- speaker-change split：67

## 6. Speaker Assignment

对于每个聚合句段，计算其完整时间区间与所有 diarization segment 的 intersection duration。

```text
confidence = assigned_speaker_overlap / total_diarization_overlap
```

输出最大 overlap speaker，但满足以下条件才接受：

- confidence >= 0.50
- 第一与第二候选比例差 >= 0.10

否则输出 `Unknown`。

本次结果：

- Unknown：53 / 426
- Unknown 比例：12.44%

没有强制把所有句子分给某个 speaker。

## 7. Speaker Diarization

完整会议一次性处理，不按 ASR 120 秒 chunk 聚类。

- VAD：`iic/speech_fsmn_vad_zh-cn-16k-common-pytorch@v2.0.4`
- Embedding：`iic/speech_campplus_sv_zh_en_16k-common_advanced@v1.0.0`
- Clustering：3D-Speaker spectral clustering
- `min_speakers=1`
- `max_speakers=8`
- `pval=0.012`
- `mer_cos=0.8`
- `speaker_count_method=spectral_eigengap`
- `speaker_count_verified=false`
- `overlap_supported=false`

自动聚类 speaker_count：5。这个数字是声纹簇数量，不是人工确认的人数。

## 8. Canonical JSON

唯一 canonical 文件：

`/mnt/e/meeting-asr/output/test/test.json`

核心字段：

- `metadata.source_file`
- `metadata.duration_seconds`
- `metadata.language`
- `metadata.asr_model`
- `metadata.aligner_model`
- `metadata.diarization`
- `segments[].id`
- `segments[].start`
- `segments[].end`
- `segments[].speaker`
- `segments[].speaker_confidence`
- `segments[].text`
- `segments[].timestamp_quality`
- `segments[].alignment_units[]`

Markdown、TXT、SRT 全部从该 JSON 直接派生。

## 9. 50 分钟真实会议结果

输入：`/mnt/e/meeting-asr/input/test.m4a`

标准化后时长：3045.781 秒

| 阶段 | 时间 |
|---|---:|
| ASR model load | 27.363 s |
| ASR inference | 169.243 s |
| ASR RTF | 0.05557 |
| ASR chunks | 26 |
| Aligner model load | 9.850 s |
| Alignment inference | 6.978 s |
| Diarization CPU | 34.073 s |
| Merge | 0.105 s |
| 总处理时间 | 269.467 s |
| Overall RTF | 0.08847 |

总时间包含模型加载、标准化、ASR、alignment、diarization 和 merge。

## 10. 资源使用

GPU 阶段峰值：

- ASR max allocated：约 5.061 GB
- ASR max reserved：约 5.742 GB
- Alignment max allocated：约 2.822 GB
- Alignment max reserved：约 3.127 GB

两者不是同时常驻 GPU；模型阶段之间已释放。

CPU diarization：

- peak process RSS：约 5116 MB
- 设备：CPU
- 运行时间：34.073 秒

CPU diarization 已足够快，生产默认保持 CPU，以避免与 ASR/Aligner 争用 GPU。

## 11. 输出文件

```text
/mnt/e/meeting-asr/output/test/test.json
/mnt/e/meeting-asr/output/test/test.md
/mnt/e/meeting-asr/output/test/test.txt
/mnt/e/meeting-asr/output/test/test.srt
/mnt/e/meeting-asr/output/test/test.log
/mnt/e/meeting-asr/output/test/FINAL_TRANSCRIPT_CHECK.md
/mnt/e/meeting-asr/output/test/FINAL_TRANSCRIPT_CHECK.json
/mnt/e/meeting-asr/output/test/runtime_summary.json
```

stage cache：

```text
/mnt/e/meeting-asr/output/test/work/normalized.wav
/mnt/e/meeting-asr/output/test/work/normalized.json
/mnt/e/meeting-asr/output/test/work/chunks.json
/mnt/e/meeting-asr/output/test/work/asr.json
/mnt/e/meeting-asr/output/test/work/alignment.json
/mnt/e/meeting-asr/output/test/work/diarization.json
```

`--resume` 会依据输入文件 fingerprint 复用 stage cache，避免 ASR 已完成后因 diarization/派生阶段失败而全部重跑。

## 12. 自动验收

已验证：

- 所有输出文件存在
- 426 个 JSON segment 按全局 start 排序
- 时间范围均在 `0..3045.781` 秒内
- 无 NaN、Infinity、负时间
- speaker 仅为 `Speaker N` 或 `Unknown`
- confidence 均在 `[0, 1]`
- alignment unit 单调且 zero-duration 标志一致
- SRT cue 数与 JSON segment 数一致
- 最终 segment 不超过原始音频时长

## 13. 人工复核

人工复核辅助文件：

`/mnt/e/meeting-asr/output/test/FINAL_TRANSCRIPT_CHECK.md`

自动选择了：

- Unknown 段
- 置信度最低的 10 段
- speaker change 附近段
- 短段
- zero-duration unit 较多的段
- 开头与结尾

当前没有把自动结果称为人工听音结论；仍需人工重点确认 Unknown、低置信度和跨 speaker 边界。

## 14. 已知最大限制

1. Forced Aligner 的有效时间分辨率约 80 ms，不是 1 ms 精度。
2. Qwen Forced Aligner 已观察到 zero-duration span，本系统原样保留，不人为修补。
3. CAM++ diarization 的固定 1.5 秒 embedding window 对亚秒级“嗯/对/好”等发言不理想。
4. 当前 `overlap_supported=false`，多人同时说话时只输出单 speaker 标签。
5. 自动 speaker_count=5 未经过人工听音确认，不能当作真实人数 ground truth。
6. 没有完整人工 reference，因此没有宣称 WER、CER 或 DER。
7. Unknown 比例为 12.44%，这些段落必须人工复核，不能为了减少 Unknown 而强制分配 speaker。
8. 当前自动 sentence aggregation 依赖可对齐文本、停顿和 speaker boundary；复杂口语中的句法边界仍需人工抽查。
