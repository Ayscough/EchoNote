<div align="center">
  <img src="src-tauri/icons/128x128.png" width="84" alt="">
  <h1>EchoNote</h1>
  <p><strong>录下对话，带走文稿、纪要和待办。</strong><br>
  在 Mac 上录制会议、转写访谈、整理课程笔记。全程可用本地模型。</p>
  <p><a href="https://github.com/Ayscough/EchoNote/releases/download/v0.2.0-beta.1/EchoNote_0.2.0-beta.1_arm64.dmg"><img src="docs/readme/download.svg" width="222" height="48" alt="下载 Mac 版 EchoNote 安装包"></a><br>
  Apple Silicon &nbsp;·&nbsp; macOS 26.2+ &nbsp;·&nbsp; <a href="https://github.com/Ayscough/EchoNote/releases/tag/v0.2.0-beta.1">v0.2.0-beta.1</a></p>
  <p><a href="README.en.md">English</a> &nbsp;·&nbsp; <a href="#录音与导入">功能预览</a> &nbsp;·&nbsp; <a href="#模型与隐私">模型与隐私</a> &nbsp;·&nbsp; <a href="#快速开始">快速开始</a></p>
</div>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/screenshots/capsule.png">
    <img src="docs/screenshots/capsule.gif" width="680" alt="屏幕顶部的录音胶囊展开，显示波形和今日待办，暂停、继续录音后收起">
  </picture>
</p>
<p align="center">
  <kbd>⌘</kbd> + <kbd>⇧</kbd> + <kbd>Space</kbd> &nbsp; 唤出录音胶囊。暂停、继续，或看一眼今日待办，都不用切换窗口。
</p>

## 录音与导入

**正在开线上会议？** 同时录下麦克风和电脑声音，也可以只选会议应用，避开其他应用的提示音。无需邀请机器人入会，也不用安装虚拟声卡。

**已经有录音了？** 把采访录音、课程视频或语音备忘录拖到首页就能转写。也可以粘贴支持的音视频链接，或一次导入整个 B 站合集。

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.png"><img src="docs/screenshots/home.png" width="100%" alt="EchoNote 首页，今日待办下方是文件导入和最近文稿"></picture>

## 从一句话到一份纪要

以「城市漫游」播客选题会为例，大家正在商量下一期去哪里录音。

> **01:12 · 林夏**　好，我今天把路线和录音点整理出来，发到群里。

搜索「路线」，点击时间戳就能听到这句话的原声。你可以按发言人筛选，修改姓名，边听边校对文稿。生成纪要前，填上会前议程或随手笔记，让 AI 知道这次讨论最关心什么。

| 回听文稿 | 整理 AI 纪要 |
| :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/transcript-dark.png"><img src="docs/screenshots/transcript.png" width="100%" alt="选题会文稿，按发言人和时间戳查看对话"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/notes-dark.png"><img src="docs/screenshots/notes.png" width="100%" alt="选题会纪要，包含路线、关键决定和三条待确认的待办"></picture> |

按场景选择会议、访谈、课程与播客模板，赶时间时可以只看「精简要点速览」。纪要可保存为 **Markdown**，文稿支持导出 **TXT、Markdown、JSON 和 SRT 字幕**。

## 哪些事放进日历，由你决定

早餐铺、电车站、街角书店，三个录音点定下来了。如果你负责路线，就把「**整理老街沿线的三处录音点**」加入个人待办。约采访、剪试听版这些建议会留在纪要里，等你确认。

在首页查看今日待办和近期截止事项。切到月历，可以按日期查看安排。想在 Mac 日历里看到某项待办，点击「加入 Mac 日历」并确认导入，就会生成一条独立的全天日程。

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/calendar-dark.png"><img src="docs/screenshots/calendar.png" width="100%" alt="待办月历，选择日期查看当天的录音点、采访和剪辑安排"></picture>

## 模型与隐私

转写和纪要可以分别选择模型。比如，录音留在 Mac 上转写，需要摘要时再把文稿交给在线服务。

| 使用场景 | 选择本地模型 | 选择在线服务 |
| --- | --- | --- |
| 音频转写 | 下载模型或选择已有的兼容模型文件夹，音频在 Mac 上处理。 | 所选服务商会收到待转写的音频。 |
| AI 纪要 | 通过本机的 Ollama 运行本地模型，在 Mac 上整理纪要。 | 服务商会收到标题、文稿和补充笔记。生成纪要这一步不会上传录音。 |

下载模型和导入链接需要联网。本地模型准备好后，录音、转写本机文件和整理纪要都可以离线完成。[了解数据与隐私](docs/release/PRIVACY.md)

## 快速开始

1. [下载 Mac 版](https://github.com/Ayscough/EchoNote/releases/download/v0.2.0-beta.1/EchoNote_0.2.0-beta.1_arm64.dmg)，打开 DMG，把 EchoNote 拖入「应用程序」。
2. 打开「**识别引擎**」，下载模型、选择本地模型文件夹，或连接云端转写服务。
3. 点击「**开始录音**」或把文件拖到首页。转写完成后打开「文稿」回听校对。需要总结时，在「识别引擎」选好纪要模型，再打开「AI 纪要」。

[安装帮助](https://github.com/Ayscough/EchoNote/releases/tag/v0.2.0-beta.1) · [版本更新](CHANGELOG.md) · [反馈问题](https://github.com/Ayscough/EchoNote/issues) · [MIT 许可证](LICENSE)
