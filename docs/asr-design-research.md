# ASR 产品研究与项目审计

研究日期：2026-11-16。资料以厂商公开文档为准；未安装竞品或逐项验证其实际界面。产品描述不应视作对本项目已有功能的承诺。

## 竞品对比

| 产品 | 有证据的交互 | 可借鉴 | 注意 |
| --- | --- | --- | --- |
| Wispr Flow | 桌面 Flow Bar 表达待机、录音、处理中，可调整停靠；可设置按住说话、免提和取消快捷键 | 听写使用小范围状态提示、可取消、快捷键冲突提示；主窗口管理历史与设置 | 不照搬图形外观；官方资料没有给出可复用的精确窗口尺寸。失败时保留可恢复内容。 [Flow Bar](https://docs.wisprflow.ai/articles/1790396454-move-and-dock-the-flow-bar-on-desktop) · [快捷键](https://docs.wisprflow.ai/articles/2612050838-supported-unsupported-keyboard-hotkey-shortcuts) |
| MacWhisper | 支持拖入文件、同步播放、搜索、复制、编辑、导出；新版编辑器可直接修改文本并调整说话人 | 将长文本阅读与音频播放并置，提供逐段定位与快捷导出 | 当前 Mac 后端只有分段时间范围，不能表现成词级同步或真实说话人。 [产品功能](https://goodsnooze.gumroad.com/l/macwhisper) · [编辑器更新](https://goodsnooze.gumroad.com/p/macwhisper-14-0-new-editor-improved-performance-and-what-s-next) |
| Superwhisper | 官方展示多模式、本地/云端语音和配置能力 | 将识别引擎、后处理模式和隐私属性分别说明 | 模型与 AI 润色不是同一能力；不能展示未连接的选择项为可用。 [官网](https://superwhisper.com/) |
| VoiceInk | 面向 macOS 的开源听写应用 | 研究快捷键与历史工作流，独立设计实现 | 平台及许可证不同，不复制代码或品牌。 [项目](https://github.com/Beingpax/VoiceInk) |

不建议模仿：未经验证的悬浮条像素尺寸、品牌图形，或为了视觉完整性展示虚假波形、假模型状态与模拟的输入注入。

## 当前项目事实

- `frontend/` 是 React 19 + TypeScript + Vite 7，npm 锁文件、Lucide 和普通 CSS；无 Tailwind、shadcn、路由库。`App.tsx` 集中 UI、请求和状态。
- 尚无 `src-tauri`、Tauri 应用版本或原生窗口；项目内仅安装 Tauri CLI 2.12.4。无托盘、全局快捷键、麦克风采集、流式识别或跨应用文本输入。
- FastAPI 提供文件上传、B 站任务、队列/历史、合集、分段查看、原音播放跳转、说话人别名/修正和多格式导出；已有 Qwen3-ASR 1.7B MLX Mac 文件处理。
- 当前 Mac 输出是约 30 秒分段边界和 Unknown 说话人，没有精细对齐、说话人分离、分段文字编辑或断点恢复。其他平台原有推理流程需单独验证。
- 当前首页重叠上传入口、主视图信息密度不均，任务详情仍暴露英文术语、内部文件名和流程阶段。音频转写与听写并未分开呈现。
- 已安装的项目技能：frontend-design、ui-ux-pro-max、shadcn、react-best-practices、tauri-setup/architecture/frontend/rust/security/plugins/testing/release；仅按需要加载。项目未使用 shadcn，因此不为外观强行注入组件库。

## 跨平台边界

Tauri WebView 与 Rust 之间采用最小授权的命令和窗口能力；快捷键、托盘和各平台权限需要真实应用和测试，不能由网页模拟。macOS 录音必须请求麦克风授权并提供用途说明：[Apple 媒体采集授权](https://developer.apple.com/documentation/bundleresources/requesting-authorization-for-media-capture-on-macos)。Windows 与 macOS 的注入、焦点、透明和置顶行为需要分别验证；输入注入需要目标系统权限/策略并提供复制回退。参见 [Tauri 架构](https://v2.tauri.app/concept/architecture/)、[安全模型](https://v2.tauri.app/security/) 和 [全局快捷键插件](https://v2.tauri.app/plugin/global-shortcut/)。
