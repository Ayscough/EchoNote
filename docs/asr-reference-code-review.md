# 四个开源 ASR 桌面项目的源码研究

研究日期：2026-11-16。以下是阅读源码与 README 的结果，不代表已在本机编译或实测这些参考应用；也没有复制任何代码或资源。所有参考仓库使用浅克隆，位于 `/private/tmp/meeting-asr-reference-0` 至 `-3`，临时目录可能被系统清理。

| 项目 | 本次版本 | 技术栈 | 许可证 | 本项目主要价值 |
| --- | --- | --- | --- | --- |
| [VoiceInk](https://github.com/Beingpax/VoiceInk) | `b5d1be9` | Swift / SwiftUI，macOS 原生 | GPL-3.0 | 原生录音浮窗、权限、快捷键和 provider 分层 |
| [Murmur](https://github.com/kurenn/murmur) | `dfbcb46` | Tauri 2 / Rust / React | MIT | 独立录音窗、状态机、快捷键、模型下载和跨应用粘贴 |
| [OpenWhisper](https://github.com/AstyanM/open-whisper) | `8ff23b3` | Tauri 2 / React / Python FastAPI | MIT | 与现有项目最接近的后端组合、文件转写任务及历史页面 |
| [Verenu](https://github.com/Verenu/Verenu) | `d1a809c` | Tauri 2 / Rust / **Svelte** / SQLite | MIT | 跨平台运行时、provider、凭据和模型配置；不是 React 项目 |

MIT 项目如实际复制或修改其代码，需要保留相关版权和许可声明；VoiceInk 是 GPL-3.0，直接复用代码前需评估许可义务。本研究只记录思路，不合并项目、模型或品牌素材。

## 1. 悬浮录音窗口和状态

- VoiceInk 的 [`MiniRecorderPanel.swift`](https://github.com/Beingpax/VoiceInk/blob/b5d1be9/VoiceInk/Features/Recording/Presentation/MiniRecorderPanel.swift) 使用 macOS `NSPanel`、`nonactivatingPanel` 和 floating 层级，提供与普通窗口不同的系统行为；其 Swift 实现不能直接当作跨平台 Tauri 方案。
- Murmur 在 [`tauri.conf.json`](https://github.com/kurenn/murmur/blob/dfbcb46/src-tauri/tauri.conf.json) 声明独立 overlay webview，置顶、无边框、初始隐藏、不主动聚焦；[`lib.rs`](https://github.com/kurenn/murmur/blob/dfbcb46/src-tauri/src/lib.rs) 负责显示、位置与尺寸；[`Overlay.tsx`](https://github.com/kurenn/murmur/blob/dfbcb46/src/components/Overlay.tsx) 根据真实状态与音量渲染。Rust 的 [`state.rs`](https://github.com/kurenn/murmur/blob/dfbcb46/src-tauri/src/state.rs) 管理 idle/listening/transcribing/polishing/done/error，并向窗口发事件。
- 建议我们使用独立的 Tauri webview 和统一录音状态机，但录音波形必须来自真实音量，取消/失败须保留清晰恢复途径；不要直接沿用参考项目的 `csp: null`。透明窗口和 macOS private API 对签名、发布方式与平台表现的影响要单独实测。

## 2. 快捷键、录音与插入

- Murmur 使用 Tauri global-shortcut 管理按住和切换模式，在 macOS 对 Fn 键另有专门监听；[`inject.rs`](https://github.com/kurenn/murmur/blob/dfbcb46/src-tauri/src/inject.rs) 明确检查 Accessibility，使用剪贴板、合成粘贴并可恢复旧文本。剪贴板可能包含非文本内容，不能假定简单的文本保存足以无损恢复。
- VoiceInk 的快捷键部分使用 macOS 事件监听和权限检查；这是平台细节的参考，不能假设 Windows 相同。
- Verenu 的 [架构文档](https://github.com/Verenu/Verenu/blob/d1a809c/docs/ARCHITECTURE.md) 明确区分录音、识别、后处理与输入注入，并说明凭据使用系统安全存储。
- 建议优先完成 macOS 麦克风权限、可配置快捷键和复制结果；输入到其他应用在辅助功能权限、焦点恢复、失败回退与真实签名构建测试后再启用。Windows 应另行实现和验证。

## 3. 文件转写和历史

- OpenWhisper 将 [`FileUploadPage.tsx`](https://github.com/AstyanM/open-whisper/blob/8ff23b3/frontend/src/pages/FileUploadPage.tsx)、[`useFileTranscription.ts`](https://github.com/AstyanM/open-whisper/blob/8ff23b3/frontend/src/hooks/useFileTranscription.ts) 与 API 客户端拆分；状态包含上传、连接、模型加载、转写、完成和失败，进度通过 WebSocket 更新；会话与历史采用 SQLite。
- 其 React 侧的 [`OverlayPage.tsx`](https://github.com/AstyanM/open-whisper/blob/8ff23b3/frontend/src/pages/OverlayPage.tsx) 包含周期动画，不应将其视作已验证的真实音频波形；不能照搬为实际信号反馈。
- 我们已有 FastAPI、任务历史、合集和 Qwen 文件流程，应复用数据与输出协议，逐步拆分 React 页面、API 与状态，而不是替换成另一个引擎或数据库。文件切片的 30 秒时间边界不能描述成词级对齐。

## 4. 模型与 Provider

- Murmur 的 [`transcribe.rs`](https://github.com/kurenn/murmur/blob/dfbcb46/src-tauri/src/transcribe.rs) 用目录、下载状态、`.part` 临时文件和进度事件管理 Whisper；模型格式与我们的 Qwen MLX safetensors 不同。下载完整性验证需单独设计，不能仅凭文件存在声称模型可用。
- Verenu 使用独立的 provider、模型下载/本地引擎、SQLite 和系统凭据存储；[`credentials.rs`](https://github.com/Verenu/Verenu/blob/d1a809c/src-tauri/src/data/credentials.rs) 与 [架构](https://github.com/Verenu/Verenu/blob/d1a809c/docs/ARCHITECTURE.md) 可作为责任边界参考。
- 建议将引擎能力、模型清单、文件完整性、真实加载验证和当前选择分开；任务启动时固定模型配置。云 ASR 和文本润色是两类 provider。API 密钥放系统凭据库，测试连接时说明会发送的数据。下载应支持失败重试、空间检查、来源与许可证展示。
- Murmur 的远程识别失败后会回退本地，源码还包含识别文本的日志输出；我们的应用应明确展示最终运行位置，默认避免将转写内容写入日志。

## 5. 与 Meeting ASR 当前状态的差距

当前项目已加入实验性 Tauri 开发壳和本地模型管理初稿，但它仍依赖本机项目目录、Python 虚拟环境及回环 HTTP 后端，并未成为可分发的独立 App。尚无真正的独立听写浮窗、全局快捷键、麦克风采集、跨应用插入、系统凭据库和已选定的云 ASR 接入；不要将开发壳称为完整桌面产品。

本地模型管理目前提供 Qwen 1.7B 与 0.6B 的目录检查、后台下载、单独加载验证及新任务的模型选择；“文件完整”不等于识别质量或持续稳定性已验证。研究期间以加载现有 1.7B 进行过单次验证，0.6B 下载及切换后的完整音频任务尚待实测。实际模型可用状态及失败处理应在集成前再次验证。

## 6. 建议实施顺序

1. 修正桌面架构：打包前端资源；为 Python/MLX/FFmpeg 设计可分发 sidecar、端口隔离、生命周期和窗口安全；不能依赖绝对 checkout 路径。
2. 模型管理：用当前 Qwen 1.7B 进行端到端测试；实际下载第二模型，验证校验、失败恢复、切换及每个任务的配置快照。
3. 实现录音状态机、麦克风与独立浮窗，再加入托盘与快捷键；优先 macOS，Windows 留出可测试的平台实现。
4. 文件工作台按页面拆分，保留现有任务和用户数据；补充真实文字编辑、播放器与时间戳能力。
5. 经用户选定服务后接入 ASR API，采用系统凭据库、明确数据传输与错误回退；把 AI 文本后处理作为独立功能。
6. 对照源码与官方文档做权限、生命周期、长音频、失败恢复和打包测试；macOS/Windows 分别验证。
