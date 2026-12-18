# Data and privacy in EchoNote

EchoNote stores recordings, imported files, transcripts, and task history on your Mac. The default application data folder retains the name `Meeting ASR` so earlier recordings remain accessible.

## Audio and transcripts

- **Local transcription** processes audio on your Mac. Downloading a model connects to its host. Importing a media link connects to the site hosting the content.
- **Cloud transcription** sends audio to the provider you select. Its terms, data policies, and fees apply. EchoNote stores API keys in the macOS Keychain.
- **AI notes** use the title, transcript, and notes you enter. This step does not send the original recording. If you transcribed in the cloud, the transcription provider already received the audio.
- **Ollama** follows the server and model you select. For on-device processing, use a server on your own Mac with a local model.

## Connected accounts

Signing in with ChatGPT, refreshing models or usage, and generating notes with ChatGPT contact OpenAI. EchoNote keeps a separate session in the `.echonote-codex` folder inside its application data directory. Keep that folder private. On a shared Mac, sign out when you finish. Signing out leaves your local meeting history in place.

To display the last known models and usage when you restart, EchoNote caches account and workspace fingerprints, sign-in file version information, models, and usage information with its refresh time in `chatgpt-display.json`. This cache excludes email addresses, credentials, recordings, and transcripts. EchoNote clears the previous cache on sign-out or after confirming an account change. Usage may be out of date if a refresh fails.

## Tasks, Calendar, and sharing

Suggested tasks are stored locally with your notes. Only tasks you confirm enter your personal list. Check names, deadlines, and sensitive details before sharing exports.

Adding a task to Mac Calendar creates an `.ics` file with its title and date in the app cache. You confirm the import in Calendar. The event follows the sync settings of the calendar account you choose. EchoNote does not read your calendar. Editing or deleting a task later leaves the imported event unchanged.

[Back to EchoNote](../../README.en.md) · [简体中文](PRIVACY.md)
