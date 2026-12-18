# Diarization 抽查记录

音频：`/mnt/e/meeting-asr/benchmark/preprocessed/test.16k_mono.wav`
时长：3045.781 秒

## 抽查点

| 位置 | 输出片段 | 预测 speaker | 听音结论 |
|---:|---|---|---|
| 开头 | 0.570–2.520 | Speaker 2 | 待人工听音确认 |
| 约 10 分钟 | 599.820–623.070 | Speaker 1 | 待人工听音确认；片段较长，需在原音频中定位 |
| 约 25 分钟 | 1500.220–1523.570 | Speaker 1 | 待人工听音确认；片段较长，需在原音频中定位 |
| 约 40 分钟 | 2400.010–2404.550 | Speaker 3 | 待人工听音确认 |
| 结尾 | 3036.815–3045.065 | Speaker 5 | 待人工听音确认 |

## 自动发现的 speaker change 附近

| 位置 | 前后输出 |
|---:|---|
| 134.360 | Speaker 1 → Speaker 2 |
| 203.800 | Speaker 2 → Speaker 5 |
| 2611.900 | Speaker 1 → Speaker 5 |
| 3036.815 | Speaker 1 → Speaker 5 |

## 短发言检查

FSMN-VAD 检出了：

- 小于 0.5 秒：105 个 VAD 区间
- 0.5–1 秒：485 个 VAD 区间
- 1–2 秒：366 个 VAD 区间

CAM++ 使用 3D-Speaker 官方 diarization 的 1.5 秒 embedding window、0.75 秒步长，因此最终 speaker segment 中：

- 小于 0.5 秒：0 个
- 0.5–1 秒：346 个
- 1–2 秒：1973 个

这表示短 VAD 区间没有以原始长度直接输出为独立 embedding segment；不能据此证明“嗯/对/好的”等短发言全部被正确识别。后续若要求可靠保留亚秒级发言，需要单独设计短语音 embedding/邻近 speaker 归属策略，并重新验证。

## 人工验证状态

本文件保存了可复核的全局时间点和 speaker change 点，但当前 CLI 环境不能进行人耳播放确认。因此这里没有把自动结果冒充人工真值；“听音结论”必须由人在原始音频播放器中完成。自动检查确认时间轴有序、无非 overlap 输出重叠，且 CPU/GPU 均得到 5 个聚类。
