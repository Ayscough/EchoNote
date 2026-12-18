<div align="center">
  <img src="src-tauri/icons/128x128.png" width="72" alt="EchoNote icon" />
  <h1>EchoNote</h1>
  <p>Record conversations, review transcripts, and turn meeting decisions into tasks.</p>
  <p><a href="https://github.com/Ayscough/EchoNote/releases/tag/v0.2.0-beta.1">Download for Mac</a> · <a href="README.md">简体中文</a></p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.png">
  <img src="docs/screenshots/home.png" width="100%" alt="EchoNote home with today’s tasks, file import, and recent transcripts">
</picture>

## What you can do

- **Record meetings.** Start, pause, and finish a recording from the main window or floating controls. Capture your microphone, Mac audio, or both.
- **Transcribe audio and video.** Drag interviews, lectures, or recordings onto the home screen. Paste a supported media link or import a Bilibili collection.
- **Listen as you edit.** Search for a phrase and click its timestamp to hear the original audio. Filter by speaker, rename speakers, and correct the transcript.
- **Create AI meeting notes.** Add an agenda or personal notes to help the AI identify key points, decisions, and action items.
- **Follow up.** Choose which suggested tasks to add to your list. See today’s plans and upcoming deadlines on the home screen, or add an individual task to Mac Calendar.
- **Share your work.** Save meeting notes as Markdown and export transcripts as TXT, Markdown, JSON, or SRT subtitles.

## From recording to meeting notes

Sample session · Planning a city walk podcast episode

| Review speakers and replay any timestamp | Read the summary and choose tasks to follow up on |
| :---: | :---: |
| [![Review speakers and replay any timestamp](docs/screenshots/transcript.png)](docs/screenshots/transcript.png) | [![Read the summary and choose tasks to follow up on](docs/screenshots/notes.png)](docs/screenshots/notes.png) |

## Get started

1. [Download EchoNote](https://github.com/Ayscough/EchoNote/releases/tag/v0.2.0-beta.1), open the DMG, and drag EchoNote into Applications. The current release requires an Apple Silicon Mac running macOS 26.2 or later.
2. Download a model, import a compatible model from your Mac, or choose a cloud transcription service. You can switch at any time in the recognition settings.
3. Start recording from the bottom left, or drag an existing file onto the home screen.
4. Open the transcript to listen and edit. To generate meeting notes, select an AI service in settings and open the AI notes tab.

## Where is my recording processed?

Local transcription runs on your Mac. You can also generate notes with a local AI model. Cloud transcription sends audio to your chosen provider. Online AI notes services receive the title, transcript, and your notes.

[Data and privacy](docs/release/PRIVACY.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
