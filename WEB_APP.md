# Local Meeting ASR Web App

这层 Web 应用只负责本地 UI、任务管理和编辑层，不改动 transcribe_meeting.py 的 ASR、Forced Aligner 或 CAM++ diarization 实现。

## 目录

~~~text
app.py                         # 生产入口，默认 localhost:8000
backend/app.py                 # FastAPI 适配层
backend/requirements-web.txt   # Web 层依赖
frontend/                     # React + TypeScript + Vite
backend/data/                 # Web 上传、任务状态和本地编辑层
~~~

## 最小 API

| Method | Path | 用途 |
| --- | --- | --- |
| GET | /api/health | 检查 pipeline 和服务 |
| GET | /api/jobs | 列出 Web 上传任务 |
| POST | /api/jobs | 上传音频或视频并提取音轨 |
| POST | /api/jobs/{id}/start?resume=true | 启动现有 pipeline |
| GET | /api/jobs/{id}/events | SSE 实时进度和日志 |
| GET | /api/jobs/{id}/data | canonical JSON、复核项和编辑视图 |
| GET | /api/jobs/{id}/audio | 音频播放器流 |
| PUT | /api/jobs/{id}/aliases | 保存 speaker_aliases.json |
| PUT | /api/jobs/{id}/corrections | 保存 segment_corrections.json |
| GET | /api/jobs/{id}/download/{json\|md\|txt\|srt} | 下载编辑视图 |
| GET | /api/meetings | 扫描现有 /mnt/e/meeting-asr/output |
| GET | /api/meetings/{id}/data | 打开已有 canonical meeting |

## 数据层

原始 pipeline 输出保持不变：

~~~text
output/<job>/<stem>.json
output/<job>/FINAL_TRANSCRIPT_CHECK.json
output/<job>/runtime_summary.json
output/<job>/work/{normalized,asr,alignment,diarization}.json
~~~

人工编辑是独立 layer：

~~~json
// speaker_aliases.json
{
  "Speaker 1": "张主任",
  "Speaker 2": "李工"
}
~~~

~~~json
// segment_corrections.json
{
  "17": "Speaker 2",
  "23": "Unknown"
}
~~~

UI 视图增加 original_speaker、effective_speaker 和 display_speaker，但不会覆盖 canonical segments[].speaker。

## 启动

生产模式：

~~~bash
cd ~/projects/qwen3-asr-hf-test
uv run python app.py
~~~

浏览器打开 http://localhost:8000。

开发模式：

~~~bash
# terminal 1
uv run python app.py

# terminal 2
cd frontend
npm run dev
~~~

开发前端是 http://localhost:5173，API 由 Vite 代理到 127.0.0.1:8000。

## 输入格式

音频输入支持 m4a、mp3、wav、flac、aac、ogg、opus 和 wma；视频输入支持 mov、mp4、mkv、avi、webm 和 flv。视频只使用默认音频轨，先由 FFmpeg 转换为 work/normalized.wav，不会分析视频画面。
