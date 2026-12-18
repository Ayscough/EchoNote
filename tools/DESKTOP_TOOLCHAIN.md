# Meeting ASR 桌面开发工具链

工具仅安装在项目的 `.toolchain/` 中，不修改用户的 shell 配置。系统已有的 Xcode Command Line Tools 不在项目目录内。

在项目根目录运行命令时，通过下面的包装脚本设置 Node、pnpm、Rust 和项目内缓存：

```sh
./tools/desktop-env node --version
./tools/desktop-env cargo --version
./tools/desktop-env tauri --version
```

也可以进入临时的桌面开发 shell：

```sh
./tools/desktop-env zsh
```

现有前端使用 npm 和 `frontend/package-lock.json`：

```sh
cd frontend
../tools/desktop-env npm ci
../tools/desktop-env npm run build
```

安装的 Tauri CLI 位于隔离工具目录。完整 Xcode 在当前设备上未检测到；Command Line Tools 能编译基本 Rust 程序和开发壳，但尚未验证独立应用打包。

当前已添加实验性 Tauri 桌面开发壳，可在项目根目录运行 `./tools/start-desktop`。它启动独立本机后端并打开桌面窗口，退出时关闭由它启动的后端。该开发版仍依赖项目目录、`.venv`、`.venv-asr`、FFmpeg 和本地模型，尚不是可独立安装或发布的应用。首页支持录音和导入；录音会请求麦克风权限，并在结束后上传到本机任务服务保存及转写。麦克风授权和录音在实际 macOS Tauri 窗口中的端到端行为仍需实测。

清理工具链时，删除项目目录下的 `.toolchain/` 即可；如果也要删除前端依赖，可另外删除 `frontend/node_modules/`。这些目录均不纳入 Git。
