mod appearance;
#[cfg(target_os = "macos")]
mod mac_island;
#[cfg(target_os = "macos")]
mod mac_minimize;
#[cfg(target_os = "macos")]
mod mac_transition;
#[cfg(target_os = "macos")]
mod todo_calendar;

use std::{
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    path::PathBuf,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

struct Backend {
    child: Mutex<Child>,
    port: u16,
}

struct MinimizePreference(AtomicBool);

struct RecordingsDir(PathBuf);

struct ActiveNativeCapture {
    child: Child,
    stdin: Option<ChildStdin>,
    output_filename: String,
}

struct NativeRecorderState(Mutex<Option<ActiveNativeCapture>>);

fn resolve_audio_helper_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    {
        let dev_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("native/bin/echonote-audio-capture");
        if dev_path.is_file() {
            return Some(dev_path);
        }
    }
    if let Ok(resources) = app.path().resource_dir() {
        let bundled = resources.join("native/echonote-audio-capture");
        if bundled.is_file() {
            return Some(bundled);
        }
    }
    None
}

fn dispatch_native_recorder_event(app: &tauri::AppHandle, payload: &serde_json::Value) {
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    let Ok(serialized) = serde_json::to_string(payload) else {
        return;
    };
    let safe = serialized
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029");
    let script = format!(
        "window.dispatchEvent(new CustomEvent('echonote-native-recorder', {{ detail: {safe} }}));"
    );
    let _ = main.eval(&script);
}

fn stop_active_native_recorder_on_exit(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<NativeRecorderState>() {
        if let Ok(mut guard) = state.0.lock() {
            if let Some(mut active) = guard.take() {
                if let Some(mut stdin) = active.stdin.take() {
                    let _ = writeln!(stdin, "cancel");
                    let _ = stdin.flush();
                }
                let _ = active.child.kill();
                let _ = active.child.wait();
            }
        }
    }
}

#[tauri::command]
fn native_audio_capabilities(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("窗口无权执行此操作".into());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        return Ok(serde_json::json!({
            "supported": false,
            "platform": std::env::consts::OS,
            "modes": ["mic"]
        }));
    }
    #[cfg(target_os = "macos")]
    {
        let Some(helper) = resolve_audio_helper_path(&app) else {
            return Ok(serde_json::json!({
                "supported": false,
                "platform": "macos",
                "modes": ["mic"],
                "reason": "未找到原生音频采集助手"
            }));
        };
        let output = Command::new(helper)
            .arg("--check-capabilities")
            .output()
            .map_err(|e| format!("无法检测原生录音能力: {e}"))?;
        if !output.status.success() {
            return Ok(serde_json::json!({
                "supported": false,
                "platform": "macos",
                "modes": ["mic"]
            }));
        }
        let parsed: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap_or_else(|_| {
            serde_json::json!({
                "supported": false,
                "platform": "macos",
                "modes": ["mic"]
            })
        });
        Ok(parsed)
    }
}

#[tauri::command]
fn native_list_audio_apps(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("窗口无权执行此操作".into());
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        return Ok(serde_json::json!([]));
    }
    #[cfg(target_os = "macos")]
    {
        let Some(helper) = resolve_audio_helper_path(&app) else {
            return Ok(serde_json::json!([]));
        };
        let output = Command::new(helper)
            .arg("--list-apps")
            .output()
            .map_err(|e| format!("无法获取运行中的应用列表: {e}"))?;
        if !output.status.success() {
            return Ok(serde_json::json!([]));
        }
        let parsed: serde_json::Value =
            serde_json::from_slice(&output.stdout).unwrap_or_else(|_| serde_json::json!([]));
        Ok(parsed)
    }
}

#[tauri::command]
fn native_recorder_start(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    mode: String,
    mic_label: Option<String>,
    target_bundle_id: Option<String>,
    target_pid: Option<i32>,
) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("窗口无权执行此操作".into());
    }
    if !matches!(mode.as_str(), "mic" | "system" | "dual") {
        return Err("不支持的录制模式".into());
    }
    let clean_bundle = target_bundle_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if let Some(ref bid) = clean_bundle {
        if bid.starts_with('-') || bid.contains('\0') || bid.contains('\n') || bid.contains('\r') {
            return Err("无效的目标应用标识".into());
        }
    }

    let helper = resolve_audio_helper_path(&app)
        .ok_or_else(|| "当前环境不支持原生系统内录（未找到采集助手）".to_string())?;

    let state = app.state::<NativeRecorderState>();
    {
        let mut guard = state.0.lock().map_err(|_| "录音状态锁定失败")?;
        if let Some(active) = guard.as_mut() {
            if active.child.try_wait().ok().flatten().is_none() {
                return Err("已有原生录音正在进行中".into());
            }
            *guard = None;
        }
    }

    let recordings_dir = &app.state::<RecordingsDir>().0;
    std::fs::create_dir_all(recordings_dir).map_err(|e| format!("无法创建录音缓存目录: {e}"))?;
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let output_filename = format!("recording-{mode}-{ts}.wav");
    let output_path = recordings_dir.join(&output_filename);

    let mut cmd = Command::new(helper);
    cmd.arg("--mode")
        .arg(&mode)
        .arg("--output")
        .arg(&output_path);
    if let Some(label) = mic_label.filter(|s| !s.trim().is_empty()) {
        cmd.arg("--mic-label").arg(label.trim());
    }
    if mode != "mic" {
        if let Some(ref bid) = clean_bundle {
            cmd.arg("--target-bundle").arg(bid);
            if let Some(pid) = target_pid.filter(|p| *p > 0) {
                cmd.arg("--target-pid").arg(pid.to_string());
            }
        }
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动原生音频采集进程: {e}"))?;
    let stdin = child.stdin.take();
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法读取原生音频采集输出".to_string())?;

    {
        let mut guard = state.0.lock().map_err(|_| "录音状态锁定失败")?;
        *guard = Some(ActiveNativeCapture {
            child,
            stdin,
            output_filename: output_filename.clone(),
        });
    }

    let app_handle = app.clone();
    let fname_for_thread = output_filename.clone();
    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        let mut saw_terminal = false;
        for line in reader.lines().map_while(Result::ok) {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(mut payload) = serde_json::from_str::<serde_json::Value>(trimmed) {
                let kind = payload.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if kind == "stopped" {
                    saw_terminal = true;
                    if let Some(obj) = payload.as_object_mut() {
                        obj.insert(
                            "filename".into(),
                            serde_json::Value::String(fname_for_thread.clone()),
                        );
                    }
                } else if kind == "cancelled" || kind == "error" {
                    saw_terminal = true;
                }
                dispatch_native_recorder_event(&app_handle, &payload);
            }
        }

        // Clean up exited process handle
        if let Some(st) = app_handle.try_state::<NativeRecorderState>() {
            if let Ok(mut guard) = st.0.lock() {
                let matches_current = guard
                    .as_ref()
                    .map(|a| a.output_filename == fname_for_thread)
                    .unwrap_or(false);
                if matches_current {
                    if let Some(mut active) = guard.take() {
                        let _ = active.child.wait();
                    }
                }
            }
        }

        if !saw_terminal {
            dispatch_native_recorder_event(
                &app_handle,
                &serde_json::json!({
                    "type": "error",
                    "code": "unexpected_exit",
                    "message": "原生录音进程意外结束，请检查系统音频权限设置。"
                }),
            );
        }
    });

    Ok(serde_json::json!({
        "ok": true,
        "mode": mode,
        "filename": output_filename
    }))
}

#[tauri::command]
fn native_recorder_control(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    action: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("窗口无权执行此操作".into());
    }
    if !matches!(action.as_str(), "pause" | "resume" | "stop" | "cancel") {
        return Err("未知原生录音控制指令".into());
    }
    let state = app.state::<NativeRecorderState>();
    let mut guard = state.0.lock().map_err(|_| "录音状态锁定失败")?;
    let Some(active) = guard.as_mut() else {
        return Err("当前没有正在进行的原生录音".into());
    };
    if let Some(stdin) = active.stdin.as_mut() {
        writeln!(stdin, "{action}").map_err(|e| format!("无法发送录音控制指令: {e}"))?;
        stdin.flush().map_err(|e| format!("无法刷新录音控制指令: {e}"))?;
    }
    if action == "stop" || action == "cancel" {
        // Close stdin after sending stop/cancel so helper exits promptly even if blocked on readLine
        active.stdin.take();
    }
    Ok(())
}

#[tauri::command]
fn set_minimize_recorder(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    enabled: bool,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("窗口无权执行此操作".into());
    }
    let previous = app.state::<MinimizePreference>().0.swap(enabled, Ordering::Relaxed);
    if previous != enabled {
        let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&dir)
            .and_then(|_| std::fs::write(dir.join("minimize-to-capsule.txt"), enabled.to_string()))
            .map_err(|_| "无法保存最小化偏好")?;
    }
    Ok(())
}

#[tauri::command]
async fn pick_model_folder(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Option<String>, String> {
    if window.label() != "main" {
        return Err("窗口无权执行此操作".into());
    }
    match app
        .dialog()
        .file()
        .set_title("选择模型文件夹")
        .blocking_pick_folder()
    {
        Some(path) => {
            let path = path.into_path().map_err(|e| e.to_string())?;
            Ok(Some(
                path.into_os_string()
                    .into_string()
                    .map_err(|_| "文件夹路径无法转换为文字")?,
            ))
        }
        None => Ok(None),
    }
}

fn ensure_recorder(
    app: &tauri::AppHandle,
) -> Result<tauri::WebviewWindow, Box<dyn std::error::Error>> {
    if let Some(window) = app.get_webview_window("recorder") {
        return Ok(window);
    }
    let port = app.state::<Backend>().port;
    let url = format!("http://127.0.0.1:{port}/?view=recorder").parse()?;
    let window = WebviewWindowBuilder::new(app, "recorder", WebviewUrl::External(url))
        .title("快速录音")
        .inner_size(270.0, 36.0)
        .focused(false)
        .accept_first_mouse(true)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build()?;
    if let Some(monitor) = window.current_monitor()? {
        let position = monitor.position();
        let size = monitor.size();
        let scale = monitor.scale_factor();
        let x = position.x + (size.width as i32 - (270.0 * scale) as i32) / 2;
        let y = monitor.work_area().position.y;
        window.set_position(tauri::PhysicalPosition::new(x, y))?;
    }
    Ok(window)
}

#[cfg(not(target_os = "macos"))]
fn show_recorder(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let window = ensure_recorder(app)?;
    window.show()?;
    window.eval("window.dispatchEvent(new Event('meeting-recorder-show'))")?;
    Ok(())
}

#[tauri::command]
async fn prepare_recorder(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("窗口无权执行此操作".into());
    }
    ensure_recorder(&app).map(|_| ()).map_err(|e| e.to_string())
}

// Keep the original WebView (and the live recording it owns) running.
// Only hide after the capsule has successfully opened.
fn enter_capsule(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(not(target_os = "macos"))]
    let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
    #[cfg(target_os = "macos")]
    {
        ensure_recorder(app)?;
        mac_transition::present(app, true, false)?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        show_recorder(app)?;
        main.minimize()?;
    }
    Ok(())
}

#[tauri::command]
async fn open_recorder(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("窗口无权执行此操作".into());
    }
    enter_capsule(&app).map_err(|e| e.to_string())
}

#[tauri::command]
fn main_window_action(
    window: tauri::WebviewWindow,
    action: &str,
    preference: Option<&str>,
    dark: Option<bool>,
    generation: Option<u32>,
    reduced: Option<bool>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("窗口无权执行此操作".into());
    }
    let result = match action {
        #[cfg(target_os = "macos")]
        "painted" => mac_transition::painted(
            &window,
            generation.ok_or("缺少窗口切换序号")?,
            reduced.unwrap_or(false),
        ),
        "drag" => window.start_dragging(),
        "appearance" => {
            return window.state::<appearance::Appearance>().apply(
                &window,
                preference.ok_or("缺少外观设置")?,
                dark.ok_or("缺少主题颜色")?,
            );
        }
        "toggle_maximize" => {
            if window.is_maximized().unwrap_or(false) {
                window.unmaximize()
            } else {
                window.maximize()
            }
        }
        _ => return Err("未知窗口操作".into()),
    };
    result.map_err(|e| e.to_string())
}

#[tauri::command]
fn recorder_window_action(
    window: tauri::WebviewWindow,
    action: &str,
    width: Option<f64>,
    generation: Option<u32>,
    reduced: Option<bool>,
) -> Result<(), String> {
    if window.label() != "recorder" {
        return Err("窗口无权执行此操作".into());
    }
    let app = window.app_handle();
    let result = match action {
        #[cfg(target_os = "macos")]
        "painted" => mac_transition::painted(
            &window,
            generation.ok_or("缺少窗口切换序号")?,
            reduced.unwrap_or(false),
        ),
        "drag" => window.start_dragging(),
        "hide" => {
            #[cfg(target_os = "macos")]
            {
                mac_island::stop();
                mac_transition::cancel(app);
            }
            window.hide()
        }
        #[cfg(target_os = "macos")]
        "mounted" => mac_transition::mounted(&window),
        #[cfg(target_os = "macos")]
        "open_main" => mac_transition::present(app, false, false),
        #[cfg(not(target_os = "macos"))]
        "open_main" => {
            let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
            appearance::restore_main(&main).map_err(|e| e.to_string())?;
            window.hide()
        }
        #[cfg(target_os = "macos")]
        "island" | "panel" | "classic" => {
            use objc2_app_kit::{NSWindow, NSFloatingWindowLevel, NSMainMenuWindowLevel};
            use objc2_foundation::{NSPoint, NSRect, NSSize};
            let compact = width.filter(|w| w.is_finite() && (250.0..=360.0).contains(w))
                .ok_or("无效胶囊宽度")?;
            let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
            let anchor = main.ns_window().map_err(|e| e.to_string())?;
            let target = window.ns_window().map_err(|e| e.to_string())?;
            // Synchronous Tauri commands execute on the UI thread. Both handles
            // stay alive here. One AppKit frame update keeps the top center fixed.
            unsafe {
                let panel = &*target.cast::<NSWindow>();
                let screen = (&*anchor.cast::<NSWindow>()).screen()
                    .or_else(|| panel.screen()).ok_or("无法定位显示器")?;
                let classic = action == "classic";
                let screen_frame = screen.frame();
                let area = if classic { screen.visibleFrame() } else { screen_frame };
                let mut cutout = 0.0_f64;
                let mut inset = 0.0_f64;
                let mut center = area.origin.x + area.size.width / 2.0;
                if !classic && objc2::available!(macos = 12.0) {
                    let top = screen.safeAreaInsets().top;
                    if top > 0.0 {
                        let left = screen.auxiliaryTopLeftArea();
                        let right = screen.auxiliaryTopRightArea();
                        let edge = left.origin.x + left.size.width;
                        let gap = right.origin.x - edge;
                        if gap > 0.0 && gap < 360.0 {
                            cutout = gap.ceil();
                            inset = top.ceil();
                            center = (edge + right.origin.x) / 2.0;
                        }
                    }
                }
                let small = compact.max(cutout + 148.0);
                // Only placement and display changes should resize the WebView.
                // Compact and expanded states share the same native backing store.
                let (w, h) = if classic { (compact, 102.0) } else { (544.0, 192.0 + inset) };
                let x = center - w / 2.0;
                let y = area.origin.y + area.size.height - h;
                let frame = NSRect::new(NSPoint::new(x.round(), y), NSSize::new(w, h));
                let level = if classic { NSFloatingWindowLevel } else { NSMainMenuWindowLevel + 1 };
                if panel.level() != level {
                    panel.setLevel(level);
                }
                if panel.frame() != frame {
                    panel.setFrame_display(frame, true);
                }
                if classic {
                    mac_island::stop();
                } else {
                    let (hit_width, hit_height) = if action == "panel" {
                        (510.0, 174.0 + inset)
                    } else {
                        (small - 24.0, inset.max(32.0) + 4.0)
                    };
                    mac_island::set_region(panel, &window, hit_width, hit_height)?;
                    let actual = panel.frame();
                    let top_gap = screen_frame.origin.y + screen_frame.size.height
                        - actual.origin.y - actual.size.height;
                    window.eval(&format!(
                        "(()=>{{let s=document.documentElement.style;s.setProperty('--notch-top','{inset}px');s.setProperty('--notch-width','{cutout}px');s.setProperty('--island-width','{small}px');s.setProperty('--frame-gap','{top_gap}px')}})()"
                    )).map_err(|e| e.to_string())?;
                }
            }
            Ok(())
        }
        "resize" => {
            let width = width
                .filter(|w| w.is_finite() && (250.0..=360.0).contains(w))
                .ok_or("悬浮窗大小无效")?;
            window.set_size(tauri::LogicalSize::new(width, 102.0))
        }
        _ => return Err("未知窗口操作".into()),
    };
    result.map_err(|e| e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            open_recorder,
            prepare_recorder,
            recorder_window_action,
            main_window_action,
            pick_model_folder,
            #[cfg(target_os = "macos")]
            todo_calendar::add_todo_to_calendar,
            set_minimize_recorder,
            native_audio_capabilities,
            native_list_audio_apps,
            native_recorder_start,
            native_recorder_control
        ])
        .manage(MinimizePreference(AtomicBool::new(true)))
        .manage(NativeRecorderState(Mutex::new(None)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        #[cfg(target_os = "macos")]
                        let result = mac_transition::present(app, true, true);
                        #[cfg(not(target_os = "macos"))]
                        let result = show_recorder(app);
                        if let Err(error) = result {
                            eprintln!("无法打开快速录音窗口: {error}");
                        }
                    }
                })
                .build(),
        )
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if matches!(window.label(), "main" | "recorder") {
                    // The main WebView owns the session and imports the finished WAV.
                    api.prevent_close();
                    if window.label() == "recorder" {
                        mac_island::stop();
                    }
                    mac_transition::cancel(window.app_handle());
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let recordings_dir = app
                .path()
                .app_cache_dir()
                .map(|p| p.join("recordings"))
                .unwrap_or_else(|_| std::env::temp_dir().join("echonote-recordings"));
            let _ = std::fs::create_dir_all(&recordings_dir);
            app.manage(RecordingsDir(recordings_dir.clone()));

            {
                #[cfg(debug_assertions)]
                let mut backend_command = {
                    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                        .parent()
                        .ok_or("missing project root")?;
                    let python = if cfg!(windows) {
                        root.join(".venv/Scripts/python.exe")
                    } else {
                        root.join(".venv/bin/python")
                    };
                    if !python.is_file() {
                        return Err("Python backend environment not found".into());
                    }
                    let mut command = Command::new(python);
                    command.arg(root.join("app.py")).current_dir(root);
                    command
                };
                #[cfg(not(debug_assertions))]
                let mut backend_command = {
                    let resources = app.path().resource_dir()?;
                    let executable = resources.join("sidecar/echonote-backend");
                    if !executable.is_file() {
                        return Err("Packaged backend not found".into());
                    }
                    let mut command = Command::new(executable);
                    command.arg("server");
                    command.env(
                        "PATH",
                        format!("{}:/usr/bin:/bin", resources.join("ffmpeg/bin").display()),
                    );
                    command
                };
                let listener = TcpListener::bind("127.0.0.1:0")?;
                let port = listener.local_addr()?.port();
                drop(listener);
                let mut child = backend_command
                    .env("HOST", "127.0.0.1")
                    .env("PORT", port.to_string())
                    .env("ECHONOTE_RECORDINGS_DIR", &recordings_dir)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()?;
                let deadline = Instant::now() + Duration::from_secs(20);
                loop {
                    if let Some(status) = child.try_wait()? {
                        return Err(format!("Backend exited: {status}").into());
                    }
                    if TcpStream::connect(("127.0.0.1", port)).is_ok() {
                        break;
                    }
                    if Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err("Backend startup timed out".into());
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
                app.manage(Backend {
                    child: Mutex::new(child),
                    port,
                });
                let shortcut = if cfg!(target_os = "macos") {
                    "Super+Shift+Space"
                } else {
                    "Control+Shift+Space"
                };
                if let Err(error) = app.global_shortcut().register(shortcut) {
                    eprintln!("无法注册快捷键 {shortcut}: {error}");
                }
                // Local storage is scoped to the randomly assigned backend port.
                let appearance = appearance::Appearance::new(app.handle());
                let saved = appearance.saved();
                app.manage(appearance);
                let mut url: tauri::Url = format!("http://127.0.0.1:{port}/?desktop=1").parse()?;
                if let Some(pref) = saved.as_deref() {
                    url.query_pairs_mut().append_pair("appearance", pref);
                }
                if let Ok(dir) = app.path().app_config_dir() {
                    if let Ok(saved) = std::fs::read_to_string(dir.join("minimize-to-capsule.txt")) {
                        if let Ok(enabled) = saved.parse::<bool>() {
                            app.state::<MinimizePreference>().0.store(enabled, Ordering::Relaxed);
                            url.query_pairs_mut().append_pair("capsule", &saved);
                        }
                    }
                }
                let main_builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                    .title("EchoNote")
                    .visible(false)
                    .focused(false)
                    .background_color(appearance::canvas(saved.as_deref() != Some("light")))
                    .inner_size(1280.0, 820.0)
                    .min_inner_size(860.0, 580.0)
                    .disable_drag_drop_handler();
                #[cfg(target_os = "macos")]
                let main_builder = main_builder
                    // The hidden owner still receives native events and capsule commands.
                    .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
                    .title_bar_style(tauri::TitleBarStyle::Overlay)
                    .hidden_title(true);
                let _main = main_builder.build()?;
                #[cfg(target_os = "macos")]
                if let Err(error) = mac_minimize::install(&_main) {
                    eprintln!("无法绑定最小化按钮: {error}");
                }
                // Load the transparent recorder once, without showing it or starting audio.
                #[cfg(target_os = "macos")]
                if let Err(error) = ensure_recorder(app.handle()) {
                    eprintln!("无法预加载胶囊: {error}");
                }
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    #[cfg(not(target_os = "macos"))]
                    let mut was_minimized = false;
                    let started = Instant::now();
                    loop {
                        std::thread::sleep(Duration::from_millis(300));
                        let Some(main) = handle.get_webview_window("main") else {
                            break;
                        };
                        // A missing bundle or failed IPC must not strand a hidden application.
                        let appearance = handle.state::<appearance::Appearance>();
                        if appearance.starting() && started.elapsed() >= Duration::from_secs(8) {
                            let _ = appearance.reveal_once(&main);
                        }
                        #[cfg(target_os = "macos")]
                        if !appearance.starting() {
                            // AppKit handles the action directly, no ongoing polling.
                            break;
                        }
                        #[cfg(not(target_os = "macos"))]
                        {
                            let minimized = main.is_minimized().unwrap_or(false);
                            if minimized
                                && !was_minimized
                                && handle.state::<MinimizePreference>().0.load(Ordering::Relaxed)
                            {
                                if let Err(error) = show_recorder(&handle) {
                                    eprintln!("无法打开快速录音窗口: {error}");
                                }
                            }
                            was_minimized = minimized;
                        }
                    }
                });
                Ok(())
            }
        })
        .build(tauri::generate_context!())
        .expect("error while starting Meeting ASR")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            {
                let mut restore = matches!(&event, tauri::RunEvent::Reopen { .. });
                if let tauri::RunEvent::ExitRequested { api, .. } = &event {
                    if app.state::<NativeRecorderState>().0.lock().is_ok_and(|s| s.is_some()) {
                        api.prevent_exit();
                        restore = true;
                    }
                }
                if restore {
                    let _ = mac_transition::present(app, false, false);
                }
            }
            if matches!(event, tauri::RunEvent::Exit) {
                stop_active_native_recorder_on_exit(app);
                if let Some(state) = app.try_state::<Backend>() {
                    if let Ok(mut child) = state.child.lock() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
        });
}
