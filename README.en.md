<!-- EchoNote English README -->

<div align="center">
  <img src="src-tauri/icons/128x128.png" width="72" alt="EchoNote icon" />
  <h1>EchoNote</h1>
  <p>Turn meeting recordings and videos into transcripts you can review and organize.</p>
  <p><a href="README.md">简体中文</a></p>
</div>

## EchoNote for macOS · Apple Silicon preview

Record from the main window or floating recorder, import a file, or paste a supported media link. Review timestamps and speakers, then export the transcript. AI minutes can suggest action items. Confirm the ones you want on your Today list.

This standalone build requires Apple Silicon and macOS 26.2 or later. It includes the backend but no model weights. If you have the test DMG, drag EchoNote into Applications. Download or select a local Qwen3-ASR model before your first local transcription. Allow microphone access for voice recording. The build has no Developer ID signature or notarization. Intel Macs are untested.

Cloud transcription sends audio to the selected provider. AI minutes send text and notes to the configured model. Choose local ASR and a local Ollama endpoint for local processing. ChatGPT sign-in provides model selection, quota and minutes through Codex. See [data handling](docs/release/PRIVACY.md) and [release status](docs/release/README.md).

## Web and source workflows

## Features

- Upload common audio and video formats. Videos are transcribed from their audio track; the picture is not analyzed.
- Submit a Bilibili video or collection URL. Collection videos are processed one by one, with a separate Markdown and JSON file for each video.
- Play the recording, jump to a transcript timestamp, filter by speaker, or search the text.
- Add speaker names, correct a speaker on an individual line, and review passages that may need attention. Edits are saved separately so the original transcript is preserved.
- Rename or delete tasks, or create your own collections to organize standalone tasks.
- Download JSON, Markdown, TXT, or SRT subtitle files.

## Start the web server from source

You need Python 3.11 or 3.12, uv, and FFmpeg available in your terminal.

From the project folder, run:

```sh
uv sync
uv run python app.py
```

Then open [http://127.0.0.1:8000](http://127.0.0.1:8000).

You can also use a launcher:

- Windows: double-click `start.bat`
- macOS: open Terminal in the project folder and run `bash start.command`
- Linux / WSL: run `bash start_server.sh` in the project folder

You do not need Node.js for normal use. It is only needed if you change and rebuild the web interface.

## Transcription files

A regular task can be downloaded as JSON, Markdown, TXT, or SRT. Bilibili collections are organized by collection name, with separate Markdown and JSON folders:

```text
Collection name/
├── md/
│   ├── Video title.md
│   └── ...
└── json/
    ├── Video title.json
    └── ...
```

Use **Open local folder** in the app to find a task's files. Renamed tasks and speaker names are reflected in subsequently generated files.

## Using different systems

The web app and task manager can start on Windows, macOS, and Linux. Transcription also needs a working local model setup. Linux / WSL is the current primary environment; macOS and native Windows need their own compatible setup and cannot use the WSL model environment as-is.

Model files are not included in the project. To choose different storage locations, copy `.env.example` to `.env` and set the paths you need. See [Cross-platform setup](CROSS_PLATFORM.md) for details.

## More information

- [Web app and local API](WEB_APP.md)
- [Transcription pipeline](MEETING_TRANSCRIPTION_PIPELINE.md)
- [Cross-platform setup and data locations](CROSS_PLATFORM.md)
- [Deployment notes](DEPLOYMENT.md)
