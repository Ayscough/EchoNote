# 第三方许可审查清单

本文件是待核查清单，不是完成的第三方许可声明。

| 范围 | 需要收集的证据 |
| --- | --- |
| React / React DOM / Lucide / Vite / TypeScript | 锁定版本的 LICENSE 与版权声明；前端元数据见 dependency-audit.json |
| Tauri / Rust crates / plugins | Cargo.lock 全部发行依赖的许可与声明，不仅顶层依赖 |
| FastAPI / Uvicorn / yt-dlp 与间接依赖 | 最终打包环境的版本、许可全文、二进制内包含范围 |
| MLX / mlx-audio / soundfile 与原生库 | 实际 ASR 运行时环境的依赖与模型实现授权 |
| FFmpeg / ffprobe | 构建配置、源码版本、许可证、源码提供义务 |
| Qwen3-ASR 模型与 MLX 转换权重 | 精确模型仓库、revision、原模型与转换权重许可证 |
| 研究参考工程 | 若发现实际复制的代码，逐文件标记来源与授权；GPL 代码不能以“仅参考”替代审查 |
| ChatGPT 服务图标 | `frontend/public/chatgpt.png` 取自 [ChatGPT 官网](https://chatgpt.com/cdn/assets/startup-v2/optimized/assets/favicon-180x180.9e0103ce69.png)，仅用于标识连接的服务。图标归 OpenAI 所有，发布时核对[品牌使用规范](https://openai.com/brand/)，不纳入项目 MIT 授权。 |
| 图标和名称 | SVG 及打包图标的来源、创作者授权，名称商标检索 |

不把第三方版权署名改成 EchoNote。许可兼容性有疑问的组件先隔离核对，再决定发行方式。

## 0.1.0 arm64 统一登录测试包核验记录

- 本机应用的 `Contents/Resources/ffmpeg/bin/ffmpeg` 报告版本 9.0.2，启用了 `--enable-gpl` 和 `--enable-version3`。发行前需核对同包动态库、对应源码及构建配置，补充许可材料。
- Codex CLI 0.178.0 的许可证随程序放在 `Contents/Resources/sidecar/codex/LICENSE`。仍需核对随附声明及依赖。
- 模型权重另行下载。应单独说明所选权重来源和许可。依赖清单不等同于最终安装包所含文件清单。

## Beta 源码准备

[许可清单](license-inventory.tsv)按来源列出 650 条候选记录。npm 使用锁文件中未标为开发依赖的条目，Cargo 包括其他平台和构建依赖，Python 仅覆盖测试包内可找到的 dist-info。Homebrew 库按动态库文件名映射到本机安装目录，仍需核实构建来源。

### 第三轮许可核对

[补充索引](license-supplement.tsv)逐项记录第二轮剩余的 113 条。请结合 evidence 和 archive_path 查看审查包。collected_files 仅统计收录的许可文件，0 表示只有声明或共享上游文件等间接依据。

- 12 条按源码提交获取，2 条从 crate 的 AUTHORS 提取，2 条附 MPL 2.0 标准文本，5 条提供上游其他版本或分支的参考文本。
- 72 个 npm 平台依赖引用相同版本的上游项目许可。需根据最终构建确认实际分发范围。
- 19 个 Apple 绑定相关 crate 有提交对应的项目授权说明，保留其 SDK 说明，未代填版权人。
- Linux x64 的 @napi-rs/lzma-linux-x64-gnu 1.5.1 仅查到包内 MIT 声明。压缩包未附独立许可文件。勿用模板代替原始声明。

[FFmpeg 源码索引](ffmpeg-sources.tsv)覆盖 FFmpeg 和 11 个库项目。11 份源码归档按 Homebrew 配方 SHA-256 校验，x264 按配方提交号获取，核对归档顶层目录并记录独立摘要。配方包含构建参数及内联补丁，另附 EchoNote 动态库路径调整脚本。链接指向配方来源，镜像下载以摘要为准。

审查包 EchoNote-license-review-v3.zip 的 SHA-256 为 `aa23e5d7542993e68f2d75a91ab194a202fbaedea9f3a3422dc51d04f12bd75c`。该包保留在交付目录，未提交 Git。最终 Beta 构建仍需核对实际二进制、未携带元数据的 Python 模块和原生依赖，再随发布物提供适用的声明和对应源码。
