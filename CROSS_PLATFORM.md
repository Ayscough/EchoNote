# Cross-platform base environment

The web application and task-management backend use the same Python project on
Windows, macOS, and Linux. Install a fresh environment on each operating system;
virtual environments are not portable between machines.

## Requirements

- Python 3.11 or 3.12
- `uv` package manager
- FFmpeg and ffprobe on PATH for media conversion
- Node.js only when rebuilding the bundled frontend

Install `uv` using its official instructions, then run:

```sh
uv sync
uv run python app.py
```

Open http://127.0.0.1:8000. The macOS `start.command` and Windows `start.bat`
launchers run the same command. On Linux, use `uv run --project . python app.py`.
The existing WSL launcher also works from any checkout location.

## Paths and settings

Copy `.env.example` to `.env`; settings are loaded by the main app on startup.
By default, Windows stores app data under `%LOCALAPPDATA%/Meeting ASR`, macOS
under `~/Library/Application Support/Meeting ASR`, and Linux under
`$XDG_DATA_HOME/meeting-asr` (or `~/.local/share/meeting-asr`). Task metadata
goes into that location's `data` folder, and user files use its `input` and
`output` folders. Existing WSL installations retain `/mnt/e/meeting-asr` as
their storage root and `backend/data` for task metadata.

Set `MEETING_STORAGE_ROOT` to move both input and output roots. Individual roots
can be set with `MEETING_INPUT_ROOT` and `MEETING_OUTPUT_ROOT`. Set
`MEETING_WEB_DATA_DIR` to move task metadata. Model paths use
`MEETING_ASR_MODEL`, `MEETING_ALIGNER_MODEL`, `MEETING_DIARIZATION_SOURCE`, and
`MEETING_DIARIZATION_CACHE`. `MEETING_PIPELINE_PYTHON` selects a separate Python
environment for inference; by default the web environment's Python is used.

Each saved task record includes local file paths. When moving to another
computer, copy/export the result files and start new jobs there; old task records
are not automatically rewritten for new paths.

## Model runtime status

On Apple Silicon, the web backend invokes `backend/macos_asr.py` using
`.venv-asr/bin/python` and `models/Qwen3-ASR-1.7B-bf16`. The weights are loaded
as FP16 for inference. The default model can be overridden with
`MEETING_MLX_ASR_MODEL`. To recreate the inference environment:

```sh
uv venv --python 3.12 .venv-asr
uv pip install --python .venv-asr/bin/python 'mlx-audio @ git+https://github.com/ailuntx/mlx-audio.git@6241c57d61663725bb8a0ca1e1695c89ab6c09c0' soundfile
uv pip install --python .venv-asr/bin/python huggingface-hub
.venv-asr/bin/hf download mlx-community/Qwen3-ASR-1.7B-bf16 --local-dir models/Qwen3-ASR-1.7B-bf16
```

The Mac adapter produces approximate 30-second segment boundaries, marks
speakers as Unknown, and does not provide forced alignment or diarization.
Resume currently restarts transcription. The Linux/WSL pipeline remains
PyTorch/CUDA oriented; Windows native inference needs its own compatible runtime.
