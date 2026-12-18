<!-- EchoNote 简体中文说明 -->

<div align="center">
  <img src="src-tauri/icons/128x128.png" width="72" alt="EchoNote 图标" />
  <h1>EchoNote</h1>
  <p>把会议录音或视频变成可以收听、校对和整理的文字稿。</p>
  <p><a href="README.en.md">English</a></p>
</div>

## EchoNote 桌面预览版 · Apple Silicon Mac

从主窗口或悬浮胶囊录音，也可以导入文件或粘贴支持的媒体链接。转写后按时间戳校对、标注发言人并导出。AI 纪要会提取候选待办，确认后才加入个人待办。

1. 本次独立安装包适用于 Apple Silicon 和 macOS 26.2 及以上版本。如已取得测试版 DMG，将 EchoNote 拖入「应用程序」。当前测试包尚未使用 Developer ID 签名或公证，未验证 Intel Mac。
2. 在「识别引擎」下载或选择本地 Qwen3-ASR 权重。安装包内置后端，模型另行安装。录音时按系统提示授权。
3. 如需 AI 纪要，可配置本机 Ollama，或登录 ChatGPT 选择模型和思考强度。一次授权即可查询 Codex 额度和生成纪要。

云端转写会发送音频，远程纪要服务会接收文稿和笔记。离线处理请使用已安装的本地识别模型和本机纪要服务。详见[数据说明](docs/release/PRIVACY.md)和[发行进度](docs/release/README.md)。

## 网页版与源码运行

## 可以做什么

- 上传常见音频和视频格式。视频会提取声音来转写，不会识别画面。
- 粘贴 B 站视频或合集链接。合集会逐个处理，每个视频各自生成 Markdown 和 JSON 文件。
- 一边播放录音，一边点击文字时间点跳到对应位置；也可以按说话人筛选或搜索文字。
- 给说话人加姓名，修正单句的说话人，并查看需要人工确认的内容。修改会另外保存，原始转写记录保留。
- 修改任务名称、删除记录，或创建自己的合集，把零散任务整理在一起。
- 下载 JSON、Markdown、TXT 或 SRT 字幕文件。

## 从源码启动网页服务

需要 Python 3.11 或 3.12、uv，以及可从终端使用的 FFmpeg。

在项目文件夹中运行：

```sh
uv sync
uv run python app.py
```

然后打开 [http://127.0.0.1:8000](http://127.0.0.1:8000)。

也可以启动脚本：

- Windows：双击 `start.bat`
- macOS：打开终端，在项目文件夹中运行 `bash start.command`
- Linux / WSL：在项目文件夹中运行 `bash start_server.sh`

日常使用不需要安装 Node.js。只有修改网页并重新打包时才需要它。

## 转写结果

普通任务可以下载 JSON、Markdown、TXT 和 SRT。B 站合集会按合集名称整理，每个视频分别放入 Markdown 和 JSON 文件夹：

```text
合集名称/
├── md/
│   ├── 视频标题.md
│   └── ...
└── json/
    ├── 视频标题.json
    └── ...
```

网页中的“本地文件夹”可以直接打开对应结果。任务名称或说话人名字更新后，之后生成的文件也会使用新名称。

## 关于不同系统

网页和任务管理可在 Windows、macOS、Linux 上启动。Apple Silicon Mac 使用本地 Qwen3-ASR-1.7B MLX 环境进行转写；当前输出按约 30 秒分段，尚不支持精细时间对齐和自动说话人区分，页面中的 Unknown 表示未识别说话人。Linux / WSL 采用原有转写流程；原生 Windows 需要另外准备兼容的模型环境。

语音模型不包含在项目下载内容中。需要自定义文件存放位置时，可复制 `.env.example` 为 `.env` 后设置；更多说明见 [跨平台环境说明](CROSS_PLATFORM.md)。

## 更多说明

- [网页功能和本地 API](WEB_APP.md)
- [语音转写流程](MEETING_TRANSCRIPTION_PIPELINE.md)
- [跨平台环境和文件位置](CROSS_PLATFORM.md)
- [部署说明](DEPLOYMENT.md)


## 开源与发行状态

本项目自有代码采用 [MIT License](LICENSE)，第三方依赖和模型保留各自许可证。
维护者已确认有权授权原始仓库代码。发行前的第三方清单仍需完成，MIT 声明不覆盖第三方内容。

独立测试包与源码开发环境分开构建。
发布计划、隐私行为说明及依赖预检见 [发布准备](docs/release/README.md)。
请勿把个人录音、转写数据、密钥、签名证书或下载模型提交到公开仓库。
