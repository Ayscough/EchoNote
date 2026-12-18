# 悬浮录音胶囊：研究、实现与验证

## 当前架构

- Tauri 创建独立的 `recorder` 透明窗口；窗口始终置顶并跳过任务栏。
- 主窗口中的 `QuickRecorder` 持有唯一一段 `MediaRecorder` 和麦克风流。悬浮窗口只通过 `BroadcastChannel` 发送录音控制、接收状态，不会另开一段录音。
- `FloatingRecorder` 在独立 WebView 中显示胶囊。业务状态是 `idle / requesting / recording / paused / saving / transcribing / success / error`；展开状态单独由 React 管理。
- Rust 管窗口尺寸、位置和显示。展开前读取锚点，更新 React 锚点后再一次性调整窗口边界；动画期间没有逐帧尺寸 IPC。

## 参考源码检查

- [NotchKit 形状源码](https://github.com/duongductrong/NotchKit/blob/master/Sources/NotchKit/NotchShapes.swift) 与 [动作源码](https://github.com/duongductrong/NotchKit/blob/master/Sources/NotchKit/NotchMotion.swift)：可见的实现把形状变化与窗口/指针动作分开处理；仓库使用 MIT 许可证。本项目只借鉴这种“视觉形变与原生窗口职责分离”的思路，没有复制代码。
- [DynamicLanding](https://github.com/bring-shrubbery/dynamic-landing)：项目说明使用锚点布局和紧凑/展开状态；本次未能验证其动画源码，因此不把它的具体实现描述成已检查的事实。
- [Crest](https://github.com/andrealo20/crest)：README 可确认是 Tauri 与 React 项目，仓库标注 GPL-3.0。本项目没有复制其代码或资源。
- [islandcn](https://github.com/opencoredev/islandcn)：React 灵动岛参考；本次未能读取相关动画实现源码，只作为形态参考。
- [Sotto](https://github.com/vedantggwp/Sotto)：README 说明其胶囊接收后端传来的音频电平；本项目目前没有实时电平数据，因此没有把装饰动画伪装成真实波形。

## 实施方案

- 保持同一个圆角表面；展开时在内部显露录音/转写控制面板，收起时反向过渡。使用 `clip-path` 从胶囊形状揭开整个面板，避免每帧动画宽高造成布局重排；去掉大面积实时背景模糊，面板保持固定阴影。内容与胶囊使用同一侧边缘对齐。
- 展开使用轻微回弹，收起用单调缓动；内容延迟淡入，收起立即淡出并保持挂载到形状收拢后，避免文字被挤压或面板闪空。这个节奏参考 NotchKit 源码中分开的开合曲线与内容编排，不增加动画依赖。
- Rust 先测出锚点，React 在原窗口尺寸内先应用锚点，再由 Rust 根据当前显示器缩放比例，以物理坐标移动窗口并调整逻辑尺寸。窗口靠近右/下边缘时向左/上扩展，让胶囊本身仍落在原锚点。
- 可用空间不足时，展开尺寸收缩到当前显示器边界内。展开返回 x/y 锚点，前端据此把胶囊固定在面板的对应边缘。
- 动画期间将连续展开/收起请求排队串行处理，避免迟到的收起指令把已经重新展开的窗口缩回去。
- 显示悬浮窗时不主动调用 `set_focus`，避免快捷键唤起时抢走用户正在输入的应用焦点；用户主动选择“查看完整结果”时仍由主窗口明确取得焦点。
- 尊重系统“减少动态效果”偏好。录音时用状态指示与计时反馈；装饰条保持静态，不冒充真实声音振幅。

## 状态流程

```text
idle → requesting → recording ↔ paused → saving → transcribing → success / error
                           └──────── cancel ────────→ idle

展开状态单独叠加在上述任意录音/任务状态上；胶囊的主窗口状态不会改变录音所有权。
```

## 验证结果

- `frontend` TypeScript 编译与 Vite 生产构建通过。
- `cargo check` 通过。`cargo fmt --check` 未运行成功：当前隔离工具链没有安装 `rustfmt` 组件。
- 已创建未签名的 macOS Debug `.app` 并实际打开。桌面自动化检查确认独立的“快速录音”窗口显示；点击展开后能看到完整面板，再连续快速点击收起/展开后窗口仍保持展开状态，没有消失或回到错误尺寸。
- 之后将开合曲线分开并补齐内容淡入/淡出；最终 TypeScript/Vite 构建与 Debug `.app` 重新打包通过。自动化连接在重启该最终包时超时，因此这最后一组内容转场没有第二次截图复核；实际录音权限流也没有在这次检查中触发。

## 约束与后续边界

- Retina 坐标使用物理像素定位、逻辑像素设定窗口尺寸，并以当前显示器 scale factor 换算。
- Tauri 的 `Monitor` 信息提供显示器边界，不提供 macOS Dock/菜单栏或 Windows 任务栏的可用工作区；因此当前按屏幕矩形约束，不承诺绕开系统栏。窗口跨显示器后展开时重新读取当前显示器信息。
- 胶囊保留可点击控制区，因此没有启用整窗点击穿透。若未来需要悬浮窗不挡底下应用，应设计独立的拖动/按钮命中区域，不能直接整窗忽略鼠标。
- CSS 曲线提供轻微回弹，但不是物理弹簧求解器；本环境没有 Motion for React 依赖，网络安装尝试未成功，所以没有增加依赖或假称使用了 Motion。当前动效以单一容器和低频状态更新为主，避免高频重绘与 IPC。
- 本次没有拿到 CPU/GPU 数值剖析；实现上已移除展开过程中的宽高逐帧重排和大面积背景模糊，空闲时没有持续波形动画，状态点只在录音/转写时轻量运转。
