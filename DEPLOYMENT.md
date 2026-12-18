# Meeting ASR 一键部署包

这个包适用于当前 WSL 机器，目标目录是：

~~~text
~/projects/qwen3-asr-hf-test
~~~

双击 DEPLOY-ONE-CLICK.bat 后会：

1. 将发布包复制到目标 WSL 项目；
2. 保留目标项目已有的 backend/data 和会议输出；
3. 安装 FastAPI、Uvicorn 和 multipart Web 依赖；
4. 安装前端 npm 依赖并构建静态页面；
5. 启动 localhost-only 服务；
6. 自动打开 http://localhost:8000。

这个包不包含：

- .venv 和模型依赖；
- /mnt/e/models 下的 ASR、Aligner、3D-Speaker 模型；
- /mnt/e/meeting-asr/benchmark/3d-speaker-src 官方源码快照；
- node_modules、缓存和历史运行数据。

因此目标 WSL 环境需要已经完成底层 ASR pipeline 的模型和 Python 环境安装。部署脚本只补齐 Web 层依赖。

生产启动：

~~~bash
cd ~/projects/qwen3-asr-hf-test
uv run python app.py
~~~

网页退出按钮会关闭当前本地服务；桌面快捷方式和 Meeting ASR 启动.bat 可用于日常启动。
