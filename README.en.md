<div align="center">
  <img src="src-tauri/icons/128x128.png" width="84" alt="">
  <h1>EchoNote</h1>
  <p><strong>Record the conversation. Leave with a transcript, notes, and a plan.</strong><br>
  A recorder for Mac that can transcribe audio and write AI notes entirely on your device.</p>
  <p><a href="https://github.com/Ayscough/EchoNote/releases/download/v0.2.0-beta.1/EchoNote_0.2.0-beta.1_arm64.dmg"><img src="docs/readme/download-en.svg" width="222" height="48" alt="Download EchoNote for Mac as a DMG"></a><br>
  Apple Silicon &nbsp;·&nbsp; macOS 26.2+ &nbsp;·&nbsp; <a href="https://github.com/Ayscough/EchoNote/releases/tag/v0.2.0-beta.1">v0.2.0-beta.1</a></p>
  <p><a href="README.md">简体中文</a> &nbsp;·&nbsp; <a href="#record-and-import">Tour</a> &nbsp;·&nbsp; <a href="#models-and-privacy">Models &amp; privacy</a> &nbsp;·&nbsp; <a href="#get-started">Get started</a></p>
</div>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/screenshots/capsule.png">
    <img src="docs/screenshots/capsule.gif" width="680" alt="The capsule opens to show a waveform and today’s tasks, pauses, resumes, and folds away">
  </picture>
</p>
<p align="center">
  <kbd>⌘</kbd> + <kbd>⇧</kbd> + <kbd>Space</kbd> &nbsp; Open the capsule to pause, resume, or check today’s tasks without switching windows.
</p>

## Record and import

**On a call?** Capture your mic and Mac audio together. Pick just the meeting app to keep other apps out of the recording. No meeting bot or virtual audio driver is required.

**Already have a recording?** Drop an interview, a lecture video, or a voice memo onto the home screen. You can also paste a supported audio or video link, or import a Bilibili collection in one go.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.png"><img src="docs/screenshots/home.png" width="100%" alt="EchoNote home with today’s tasks, file import, and recent transcripts"></picture>

*The screenshots show the current Chinese interface with sample data from a fictional podcast team.*

## From a conversation to a plan

> **01:12 · Lin Xia** &nbsp; “I’ll map out the route and recording spots today and send them to the group.”

Search for “route” and click the timestamp to hear the original line. Filter by speaker, correct a name, or edit the text as you listen. Add your agenda before generating notes to give the AI context about the decisions that matter.

| Review the transcript | Generate AI notes |
| :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/transcript-dark.png"><img src="docs/screenshots/transcript.png" width="100%" alt="A podcast planning conversation with speaker names and timestamps"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/notes-dark.png"><img src="docs/screenshots/notes.png" width="100%" alt="A summary of the route, the editorial decision, and three suggested tasks"></picture> |

Choose a template for meetings, interviews, lectures and podcasts, or a quick recap. Save notes as **Markdown** and export transcripts as **TXT, Markdown, JSON, or SRT subtitles**.

## Choose what goes on your calendar

The team picked a breakfast stall, a tram stop, and a bookshop. If you’re planning the route, add **Map the three recording spots** to your list. The other suggestions stay in the meeting notes until you choose them.

See upcoming deadlines on the home screen or plan the month in the calendar. To put a task on your Mac calendar, choose **加入 Mac 日历** and confirm the import. This creates a separate all-day event.

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/calendar-dark.png"><img src="docs/screenshots/calendar.png" width="100%" alt="The task calendar showing location scouting, interview scheduling, and editing for the selected day"></picture>

## Models and privacy

Choose transcription and note-taking models separately. For example, keep the audio on your Mac and use an online service only when you want a summary.

| Step | On your Mac | With an online service |
| --- | --- | --- |
| Transcription | Download a model or open a compatible local model folder. Audio stays on your Mac. | Your selected provider receives the audio. |
| AI notes | Use a local model running in Ollama on your Mac. | The provider receives the title, transcript, and any notes you add. The summary request excludes the recording. |

Downloading models and importing links require a connection. Once local models are ready, you can work offline with recordings and files on your Mac. [Data and privacy](docs/release/PRIVACY.en.md)

## Get started

1. [Download EchoNote for Mac](https://github.com/Ayscough/EchoNote/releases/download/v0.2.0-beta.1/EchoNote_0.2.0-beta.1_arm64.dmg), open the DMG, and drag EchoNote into Applications.
2. Open **识别引擎** (Recognition engines) and download a model, choose a local folder, or connect a cloud service.
3. Click **开始录音** (Start recording) or drop a file onto the home screen. Open **文稿** (Transcript) to review the text. For a summary, choose a notes model in **识别引擎** and open **AI 纪要** (AI notes).

[Installation help and release notes](https://github.com/Ayscough/EchoNote/releases/tag/v0.2.0-beta.1) · [Report an issue](https://github.com/Ayscough/EchoNote/issues) · [MIT license](LICENSE)
