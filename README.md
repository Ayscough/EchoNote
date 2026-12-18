<div align="center">
  <img src="src-tauri/icons/128x128.png" width="72" alt="EchoNote 图标" />
  <h1>EchoNote</h1>
  <p>把对话、访谈和课程变成可搜索的文稿，也能从会议中整理纪要和待办。</p>
  <p><a href="https://github.com/Ayscough/EchoNote/releases/tag/v0.2.0-beta.1">下载 Mac 版</a> · <a href="README.en.md">English</a></p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.png">
  <img src="docs/screenshots/home.png" width="100%" alt="EchoNote 首页，包含今日待办、文件导入和最近文稿">
</picture>

## 用 EchoNote 做什么

- **录制会议**　在主窗口或悬浮胶囊里开始、暂停和结束录音。可以只录麦克风、只录电脑声音，或同时录下双方的声音。
- **转写音视频**　把录音、访谈或课程视频拖到首页，也可以粘贴支持的音视频链接，或批量导入 B 站合集。
- **边听边校对**　搜索关键词，点击时间戳回听原声。按发言人筛选内容，修改姓名和文稿。
- **整理 AI 纪要**　补充会议议程或随手笔记，让 AI 提炼讨论要点、关键决定和待办事项。
- **跟进待办**　从纪要里选出要跟进的事项，确认后加入个人待办。在首页查看今天的安排和近期截止事项，也可以把单项待办加入 Mac 日历。
- **导出与分享**　把纪要保存为 Markdown，把文稿导出为 TXT、Markdown、JSON 或 SRT 字幕。

## 从录音到纪要

示例会议「城市漫游 · 播客选题会」

| 按发言人校对，点击时间戳回听 | 查看 AI 纪要，确认要跟进的待办 |
| :---: | :---: |
| [![按发言人校对，点击时间戳回听](docs/screenshots/transcript.png)](docs/screenshots/transcript.png) | [![查看 AI 纪要，确认要跟进的待办](docs/screenshots/notes.png)](docs/screenshots/notes.png) |

## 第一次使用

1. [下载 EchoNote](https://github.com/Ayscough/EchoNote/releases/tag/v0.2.0-beta.1)，打开 DMG，将 EchoNote 拖入「应用程序」。当前版本适用于搭载 Apple 芯片、运行 macOS 26.2 或更高版本的 Mac。
2. 在「识别引擎」中下载模型、导入已有的本地模型，或选择云端转写服务。以后可以随时切换。
3. 点击左下角「开始录音」，或将已有文件拖到首页的「文件导入」区域。
4. 转写完成后，打开「文稿」回听校对。需要整理会议时，在「识别引擎」中选好 AI 服务，再到「AI 纪要」生成摘要。

## 我的录音在哪里处理？

选择本地转写时，录音在 Mac 上处理。选择本地 AI 模型，纪要也可以在 Mac 上生成。选择云端转写时，音频会发送给所选服务商。使用在线 AI 纪要时，服务商会收到标题、文稿和笔记。

[数据与隐私](docs/release/PRIVACY.md) · [版本更新](CHANGELOG.md) · [MIT 许可证](LICENSE)
