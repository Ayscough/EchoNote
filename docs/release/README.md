# EchoNote 公开发布准备

目标版本：macOS Apple Silicon。现有 Debug app 不是独立发行包。

## 权属与许可证

原仓库 origin 为 https://github.com/Ayscough/meeting-asr.git。
2026-11-19：维护者确认拥有原始代码的授权权利，选择 MIT；根目录 LICENSE 已添加。
第三方贡献、依赖及素材仍需分别核对，不由本项目 MIT 声明代替。
只参考设计思路不会自动引入参考项目的许可证，但复制或改写代码仍需逐项核对。
参考项目和研究范围见 ../asr-reference-code-review.md 与 ../floating-animation-research.md。

发布前为依赖保留版权与许可全文，形成 THIRD_PARTY_NOTICES；不要只列许可证名称。
模型权重单独审查精确仓库、版本与许可证，默认不随安装包分发。
FFmpeg 必须记录实际构建选项、版本、许可证和对应源码获取方式；不能把所有 FFmpeg 构建都视为 LGPL。
EchoNote 名称和图标还没有完成商标/素材来源核查。

## 可执行的预检

在项目目录运行：

```sh
.venv/bin/python tools/release/audit.py > docs/release/dependency-audit.json
./tools/desktop-env npm --prefix frontend run build
```

审计脚本只输出文件路径及依赖许可元数据，不输出密钥值。
它检查当前 Git 索引，不检查历史记录，也不替代完整的凭据扫描。
不要提交个人录音、下载视频、转写结果、API 密钥、签名证书、工具链、模型或虚拟环境。

## 独立包回归检查

每次先构建前端。将 ECHONOTE_BUILD_DIR 设为新的绝对路径再运行 tools/release/build-sidecar.sh。
如未使用默认 .release 目录，打包时将 tauri.release.conf.json 的 sidecar 资源源目录替换为本次输出下的 dist/echonote-backend/，不要复用旧 dist。
MLX 的 core 扩展必须从 @loader_path/lib/libmlx.dylib 加载，保证同目录存在 mlx.metallib。Tauri 复制资源时可能将符号链接展平。
必须在最终 .app 上运行以下检查，再在无开发环境的机器上测试录音、暂停、关闭主窗口、从 Dock 恢复和转写。

```sh
sidecar="/Applications/EchoNote.app/Contents/Resources/sidecar"
otool -L "$sidecar"/_internal/mlx/core*.so | grep -F '@loader_path/lib/libmlx.dylib'
"$sidecar/echonote-backend" model-verify "$HOME/Library/Application Support/EchoNote/models/Qwen3-ASR-1.7B-bf16"
```

录音与历史沿用 Meeting ASR 数据目录。内置模型优先使用 EchoNote/models，兼容旧版 Meeting ASR/models。自选目录失效后需在模型管理中重新添加并验证。

## 签名与发布

麦克风用途描述已存在于 src-tauri/Info.plist；签名时仍需验证最终包内 Info.plist 与录音权限。
准备 Developer ID Application 证书、Apple Team ID 与公证凭据，放系统钥匙串或 CI secrets，禁止提交仓库。
先打出不依赖源目录的 Release app，再签名、公证、生成 DMG，发布 SHA-256 校验和。
GitHub 上传前检查完整历史的凭据泄漏；若泄漏，应撤销密钥，不能只删当前文件。

## 验收

- 在未安装 Python/Node/Homebrew、无源码目录的 Apple Silicon Mac 启动。
- 首次麦克风权限、主窗口/胶囊控制同一录音、保存和转写通过。
- 模型首次下载、中断恢复/失败提示、本地目录选择和云端配置通过。
- 文件导入、链接下载失败、历史与导出通过。
- 更新后旧数据保留，卸载行为有说明。
- 签名与公证验证通过；说明最低系统版本、未验证功能及模型下载体积。

当前状态：独立 sidecar 和未签名 DMG 已生成；签名、公证和干净环境验收尚未完成。不得把 Debug app 标为正式安装包。

## 独立后端进展（开发中）

`backend/release_sidecar.py` 提供 server、asr、yt-dlp、model-download、model-verify 入口。
在本机 PyInstaller 独立目录中，yt-dlp 版本命令通过；使用 Metal 成功加载现有 Qwen3-ASR 1.7B。
构建入口为 `tools/release/build-sidecar.sh`，需要在 .venv-asr 安装 PyInstaller 与 Web 后端依赖。
安装包不含模型，首次使用需下载或导入权重。
已打包 FFmpeg 及其依赖并配置 app 资源；干净机器隔离安装测试尚未完成。

## 2026-11-19 本机打包验证

已生成未签名、未公证的 Apple Silicon Release DMG：`src-tauri/target/release/bundle/dmg/EchoNote_0.1.0_aarch64.dmg`。
包含 PyInstaller 后端、前端资源和 FFmpeg（含其 19 个本机动态库），不包含模型权重。
模型默认下载到原有用户存储目录下的 `models`，原项目里的模型不会自动迁移。

已验证：DMG 能挂载、镜像内应用能打开并展示模型管理；在临时数据目录和非项目工作目录启动打包后端时首页与模型接口返回 200；独立后端用 Metal 和打包 FFmpeg 对合成语音完成实际 Qwen3-ASR 1.7B 转写；20 项现有测试通过。
尚未在另一台干净 Mac 上验证、未完成安装后录音权限/整条 UI 流程、联网首次下载模型和签名公证。
本次 FFmpeg 来自本机 Homebrew，其构建配置包含 `--enable-gpl`，发布前必须按该二进制具体版本完成对应许可义务；不能声称其为 LGPL 构建。

### ChatGPT 统一登录

本次 Apple Silicon 打包使用官方 npm 包 `@openai/codex@0.178.0-darwin-arm64`。构建前将 `ECHONOTE_CODEX_BIN` 指向其中的 `vendor/aarch64-apple-darwin/bin/codex`，并用 `ECHONOTE_CODEX_LICENSE` 指向相应许可证。运行 `tools/release/build-sidecar.sh`，检查产物 `sidecar/codex/codex --version`。ChatGPT 登录和生成纪要需要此组件。

EchoNote 在应用数据目录下使用独立的 `.echonote-codex` 存放 Codex 会话。登录一次即可通过同一会话读取模型、套餐额度并生成纪要。每次生成使用临时只读线程，禁用 shell、插件、应用和联网搜索。退出登录后模型和额度一起断开。打包和日志均不得包含会话目录。

## 当前候选构建检查

源码与 2026-12-18 的独立安装候选包均为 0.2.0-beta.1。此次 arm64 构建内置的 FFmpeg 和录音助手最低部署版本为 macOS 26.0，MLX 为 26.2。组装时将应用的 LSMinimumSystemVersion 设为 26.2，再进行本地签名。旧版测试记录仅对应当时的构建。合并前在仓库根目录执行 `python3 tools/release/audit.py`，检查工作区及暂存区路径。该命令不扫描历史内容。另行检查 Git 历史和最终应用包，核对[第三方清单](THIRD_PARTY_REVIEW.md)与[数据说明](PRIVACY.md)。尚未通过签名、公证和干净机器验收。

### 0.2.0-beta.1 arm64 预发布构建

主程序使用 `cargo build --release --locked --features custom-protocol --manifest-path src-tauri/Cargo.toml`，在 Tauri 编译前生成 frontend/dist。独立后端使用同一份前端。应用组装后仅使用本地 ad-hoc 签名，未使用 Developer ID，未公证。

发布附件中的 EchoNote-Third-Party-Notices.zip 包含许可清单和基于本次 PyInstaller 模块路径补充的 python-runtime.tsv。三个缺少本地许可原文的 Python 发行包在 upstream 目录有上游文本。EchoNote-Corresponding-Source.zip 包含 FFmpeg 和关联库项目的源码、配方和路径调整脚本。两份附件按审查包拆分，清单包含部分开发和其他平台依赖。下载附件后可在同一目录执行 `shasum -a 256 -c SHA256SUMS.txt`。
