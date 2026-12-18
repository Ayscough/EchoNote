import {
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  FileText,
  Headphones,
  Link2,
  ListMusic,
  Mic,
  MonitorSpeaker,
  PanelLeftOpen,
  Pause,
  Play,
  RefreshCw,
  Square,
  UploadCloud,
  X,
} from "lucide-react";
import { useLayoutEffect, useState } from "react";
import {
  formatShortDate,
  formatTime,
  isMacPlatform,
  startMainWindowDrag,
  statusText,
  toggleMainWindowMaximize,
} from "../lib/api";
import { cn } from "../lib/utils";
import type {
  AudioAppTarget,
  AudioInputDevice,
  CaptureMode,
  FloatingState,
  Job,
  NativeAudioCapabilities,
} from "../types";
import { Recorder } from "./Recorder";
import {
  Button,
  MacPopover,
  MacPopoverContent,
  MacPopoverTrigger,
  MacTooltip,
  StatusDot,
} from "./ui/primitives";

type Props = {
  todoPreview: React.ReactNode;
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  isDesktop: boolean;
  activeEngineLabel: string;
  activeEngineIsCloud: boolean;
  onOpenEngines: () => void;
  newTaskName: string;
  onNewTaskNameChange: (val: string) => void;
  sessionNotes: string;
  onSessionNotesChange: (val: string) => void;
  captureMode: CaptureMode;
  onCaptureModeChange: (mode: CaptureMode) => void;
  nativeCaps: NativeAudioCapabilities;
  audioDevices: AudioInputDevice[];
  selectedDeviceId: string;
  onSelectDevice: (id: string) => void;
  onRefreshDevices: () => void;
  audioApps: AudioAppTarget[];
  selectedAppBundleId: string;
  selectedAppName: string;
  onSelectAudioApp: (app: AudioAppTarget | null) => void;
  onRefreshAudioApps: () => void;
  isRecordingOrPaused: boolean;
  floatingState: FloatingState | null;
  liveLevels: number[];
  startingRecording: boolean;
  busy: boolean;
  onStartRecording: () => void;
  onTogglePauseRecording: () => void;
  onFinishRecording: () => void;
  onCancelRecording: () => void;
  onWebSaveRecording: (file: File) => Promise<boolean>;
  onWebActiveChange: (active: boolean) => void;
  onTriggerUpload: () => void;
  onOpenCaptureModal: (mode: "url" | "collection") => void;
  recentJobs: Job[];
  onSelectJob: (id: string) => void;
  onLoadLegacyResults: () => void;
};

const CAPTURE_MODES: {
  id: CaptureMode;
  label: string;
  requiresNative: boolean;
}[] = [
  { id: "mic", label: "仅麦克风", requiresNative: false },
  { id: "system", label: "系统声音", requiresNative: true },
  { id: "dual", label: "会议双轨", requiresNative: true },
];

export function StudioHome({
  todoPreview,
  sidebarCollapsed,
  onExpandSidebar,
  isDesktop,
  activeEngineLabel,
  activeEngineIsCloud,
  onOpenEngines,
  newTaskName,
  onNewTaskNameChange,
  sessionNotes,
  onSessionNotesChange,
  captureMode,
  onCaptureModeChange,
  nativeCaps,
  audioDevices,
  selectedDeviceId,
  onSelectDevice,
  onRefreshDevices,
  audioApps,
  selectedAppBundleId,
  selectedAppName,
  onSelectAudioApp,
  onRefreshAudioApps,
  isRecordingOrPaused,
  floatingState,
  liveLevels,
  startingRecording,
  busy,
  onStartRecording,
  onTogglePauseRecording,
  onFinishRecording,
  onCancelRecording,
  onWebSaveRecording,
  onWebActiveChange,
  onTriggerUpload,
  onOpenCaptureModal,
  recentJobs,
  onSelectJob,
  onLoadLegacyResults,
}: Props) {
  const [webLevels, setWebLevels] = useState<number[]>([0, 0, 0, 0, 0, 0, 0]);
  const [options, setOptions] = useState(false);
  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false);
  const [appMenuOpen, setAppMenuOpen] = useState(false);

  const isMacDesktop = isDesktop && isMacPlatform();
  const nativeSystemSupported = isDesktop && nativeCaps.supported;
  const activeLevels = isDesktop ? liveLevels : webLevels;
  const showRecorder = !isDesktop || isRecordingOrPaused || startingRecording ||
    floatingState?.status === "requesting" || floatingState?.status === "saving";
  const panelOpen = options || showRecorder;
  // Keep the previous content in the grid while its row collapses.
  const [lastPanel, setLastPanel] = useState<"settings" | "recorder">();
  useLayoutEffect(() => {
    if (panelOpen) setLastPanel(options ? "settings" : "recorder");
  }, [panelOpen, options]);
  const renderOptions = options || (!panelOpen && lastPanel === "settings");
  const renderRecorder = showRecorder || (!panelOpen && lastPanel === "recorder");
  const date = new Date();
  const isLive = isDesktop
    ? floatingState?.status === "recording"
    : webLevels.some((v) => v > 0.02);

  const currentDeviceLabel =
    audioDevices.find((d) => d.deviceId === selectedDeviceId)?.label || "系统默认麦克风";
  const matchedApp = selectedAppBundleId
    ? audioApps.find((a) => a.bundle_id === selectedAppBundleId)
    : undefined;
  const activeAppLabel = selectedAppBundleId
    ? matchedApp?.name || selectedAppName || selectedAppBundleId
    : "";

  const bars = Array.from({ length: 29 }, (_, idx) => {
    const centerDist = Math.abs(idx - 14);
    const bandIdx = Math.min(6, Math.floor((centerDist / 14) * 6));
    const energy = activeLevels[bandIdx] || 0;
    const envelope = 1 - (centerDist / 17) * 0.48;
    const restHeight = Math.max(4, Math.round(20 * Math.exp(-(centerDist * centerDist) / 42)));
    const liveHeight = Math.max(5, Math.round(6 + energy * envelope * 44));
    return isLive ? liveHeight : restHeight;
  });

  const idleCaption =
    captureMode === "dual" && nativeSystemSupported
      ? activeAppLabel
        ? `双轨就绪 · 麦克风 + 仅「${activeAppLabel}」（互不串音）`
        : "双轨就绪 · 同步录制麦克风与电脑声音（免虚拟声卡）"
      : captureMode === "system" && nativeSystemSupported
        ? activeAppLabel
          ? `应用内录就绪 · 仅录制「${activeAppLabel}」，其他软件声音不串入`
          : "系统内录就绪 · 录制整台 Mac 播放的声音（免虚拟声卡）"
        : "就绪 · 完成后自动开始识别";

  const liveCaption =
    floatingState?.status === "paused"
      ? "录音已暂停"
      : captureMode === "dual"
        ? activeAppLabel
          ? `双轨录音中 · 麦克风 + 仅「${activeAppLabel}」`
          : "正在会议双轨录音（麦克风 + 电脑声音）"
        : captureMode === "system"
          ? floatingState?.message?.startsWith("等待")
            ? floatingState.message
            : activeAppLabel
              ? `正在内录「${activeAppLabel}」（互不串音）`
              : "正在录制电脑系统声音"
          : "正在录音，结束后自动转写";

  const renderAppSourcePicker = (maxWidthClass = "max-w-[188px]") => (
    <MacPopover
      open={appMenuOpen}
      onOpenChange={(next) => {
        setAppMenuOpen(next);
        if (next) onRefreshAudioApps();
      }}
    >
      <MacPopoverTrigger asChild>
        <button
          type="button"
          disabled={isRecordingOrPaused}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-[7px] bg-[var(--surface-canvas)] border border-[var(--hairline)] px-2.5 text-[11.5px] font-medium text-[var(--ink-secondary)] hover:border-[var(--hairline-strong)] hover:text-[var(--ink-primary)] disabled:opacity-50 transition-colors duration-120 cursor-pointer shrink-0",
            maxWidthClass,
          )}
        >
          {activeAppLabel ? (
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--ok)] shrink-0" />
          ) : (
            <MonitorSpeaker size={11.5} className="shrink-0 opacity-75" />
          )}
          <span className="truncate">{activeAppLabel ? `仅录 ${activeAppLabel}` : "全部系统声音"}</span>
          <ChevronDown size={11} className="shrink-0 opacity-60" />
        </button>
      </MacPopoverTrigger>
      <MacPopoverContent align="end" className="w-[292px]">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-[11px] font-semibold text-[var(--ink-tertiary)]">
            选择内录声音来源
          </span>
          <button
            type="button"
            onClick={onRefreshAudioApps}
            title="刷新运行中的应用"
            className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--ink-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <RefreshCw size={11} />
          </button>
        </div>

        <div className="space-y-0.5 max-h-[250px] overflow-y-auto pr-0.5">
          <button
            type="button"
            onClick={() => {
              onSelectAudioApp(null);
              setAppMenuOpen(false);
            }}
            className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-[12.5px] text-left hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <div className="min-w-0">
              <div className="truncate font-medium text-[var(--ink-primary)]">全部系统声音</div>
              <div className="truncate text-[10.5px] text-[var(--ink-tertiary)]">
                录制整台 Mac 播放的所有声音
              </div>
            </div>
            {!selectedAppBundleId && <Check size={12} className="text-[var(--accent)] shrink-0" />}
          </button>

          <div className="my-1 border-t border-[var(--hairline)] pt-1 px-2 text-[10.5px] font-semibold text-[var(--ink-tertiary)]">
            指定应用 / 浏览器（互不串音）
          </div>

          {selectedAppBundleId && !matchedApp && (
            <button
              type="button"
              onClick={() => setAppMenuOpen(false)}
              className="flex w-full items-center justify-between gap-2 rounded-[6px] bg-[var(--surface-selected)] px-2 py-1.5 text-[12.5px] text-left cursor-pointer"
            >
              <span className="truncate text-[var(--ink-primary)]">
                {activeAppLabel}
                <span className="ml-1.5 text-[10.5px] text-[var(--warn)]">未运行</span>
              </span>
              <Check size={12} className="text-[var(--accent)] shrink-0" />
            </button>
          )}

          {audioApps.length === 0 ? (
            <div className="px-2 py-2 text-[11.5px] text-[var(--ink-tertiary)]">
              未检测到运行中的应用窗口
            </div>
          ) : (
            audioApps.map((app) => {
              const selected = selectedAppBundleId === app.bundle_id;
              return (
                <button
                  key={app.bundle_id}
                  type="button"
                  onClick={() => {
                    onSelectAudioApp(app);
                    setAppMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-[12.5px] text-left hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full shrink-0",
                        app.playing ? "bg-[var(--ok)]" : "bg-transparent",
                      )}
                    />
                    <span className="truncate text-[var(--ink-primary)]">{app.name}</span>
                    {app.playing ? (
                      <span className="rounded bg-[var(--ok-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ok)] shrink-0">
                        播放中
                      </span>
                    ) : (
                      app.is_browser && (
                        <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--ink-tertiary)] shrink-0">
                          浏览器
                        </span>
                      )
                    )}
                  </div>
                  {selected && <Check size={12} className="text-[var(--accent)] shrink-0" />}
                </button>
              );
            })
          )}
        </div>

        <div className="mt-1.5 border-t border-[var(--hairline)] px-2 pt-2 pb-1 text-[10.5px] leading-relaxed text-[var(--ink-tertiary)]">
          锁定单个浏览器（如 Chrome / Safari）后，其他软件与微信提示音不会串入；同一浏览器内多个标签页共用音频输出。
        </div>
      </MacPopoverContent>
    </MacPopover>
  );

  return (
    <main className="flex h-full flex-1 min-w-0 flex-col bg-[var(--surface-canvas)]">
      {/* Unified Draggable macOS Topbar */}
      <header
        onMouseDown={startMainWindowDrag}
        onDoubleClick={toggleMainWindowMaximize}
        className={cn(
          "flex h-[48px] shrink-0 items-center justify-between px-5 border-b border-[var(--hairline)]",
          sidebarCollapsed && isMacDesktop && "pl-[82px]",
        )}
      >
        <div className="flex items-center gap-2">
          {sidebarCollapsed && (
            <MacTooltip content="展开侧栏" shortcut="⌘\">
              <Button variant="ghost" size="icon" onClick={onExpandSidebar} aria-label="展开侧栏">
                <PanelLeftOpen size={15} />
              </Button>
            </MacTooltip>
          )}
          <span className="text-[13px] font-medium text-[var(--ink-secondary)]">首页</span>
        </div>

        <button
          type="button"
          onClick={onOpenEngines}
          className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--surface-subtle)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-active)] hover:text-[var(--ink-primary)] transition-colors duration-120 cursor-pointer"
        >
          <StatusDot status={activeEngineIsCloud ? "cloud" : "local"} />
          <span className="max-w-[180px] truncate">{activeEngineLabel}</span>
          <Cpu size={12} className="opacity-65" />
        </button>
      </header>

      <div className="@container flex-1 overflow-y-auto px-7 py-7">
        <div className="mx-auto w-full max-w-[780px] space-y-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-[25px] font-semibold tracking-tight">
                {date.getHours() < 6 ? "夜深了" : date.getHours() < 12 ? "早上好" : date.getHours() < 18 ? "下午好" : "晚上好"}
              </h1>
              <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
                {date.toLocaleDateString("zh-CN", {month:"long", day:"numeric", weekday:"long"})}
              </p>
            </div>
            <div className="flex gap-2 items-center">
              <div className="inline-flex">
                {isDesktop && !showRecorder && <Button variant="record" disabled={busy} onClick={onStartRecording} className="rounded-r-none pr-2" title={idleCaption}>
                  <span className="w-2 h-2 rounded-full bg-[var(--rec)]"/>开始录音
                </Button>}
                <Button variant={showRecorder ? "secondary" : "record"} onClick={()=>setOptions(v=>!v)}
                  title="录音设置、标题与会前笔记" aria-label="录音设置与笔记" aria-expanded={options}
                  className={cn(!showRecorder && "rounded-l-none pl-1.5 pr-2")}>
                  {showRecorder && "设置与笔记"}<ChevronDown size={12} className={cn("transition-transform",options && "rotate-180")}/>
                </Button>
              </div>
            </div>
          </div>
          <div className="en-fold !mb-0" data-open={panelOpen} inert={!panelOpen}>
            <div>
            <section
              className={cn(
                "mb-7 flex flex-col justify-between overflow-hidden rounded-[14px] border bg-[var(--surface-sidebar)]/70 transition-colors duration-200",
                isLive ? "border-[var(--rec)]/40" : "border-[var(--hairline)]",
              )}
            >
              {renderOptions && (
              <div className="flex items-center justify-between gap-2.5 border-b border-[var(--hairline)] px-4 py-2.5">
                <input
                  name="studio-task-title"
                  value={newTaskName}
                  onChange={(e) => onNewTaskNameChange(e.target.value)}
                  placeholder="输入录音或会议标题（可选）"
                  disabled={busy}
                  className="flex-1 min-w-0 bg-transparent text-[13.5px] font-medium text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
                />

                {captureMode === "system" && nativeSystemSupported ? (
                  renderAppSourcePicker()
                ) : (
                  <MacPopover open={deviceMenuOpen} onOpenChange={setDeviceMenuOpen}>
                    <MacPopoverTrigger asChild>
                      <button
                        type="button"
                        disabled={isRecordingOrPaused}
                        className="inline-flex h-7 max-w-[178px] items-center gap-1.5 rounded-[7px] bg-[var(--surface-canvas)] border border-[var(--hairline)] px-2.5 text-[11.5px] font-medium text-[var(--ink-secondary)] hover:border-[var(--hairline-strong)] hover:text-[var(--ink-primary)] disabled:opacity-50 transition-colors duration-120 cursor-pointer shrink-0"
                      >
                        <Mic size={11.5} className="shrink-0 opacity-75" />
                        <span className="truncate">{currentDeviceLabel}</span>
                        <ChevronDown size={11} className="shrink-0 opacity-60" />
                      </button>
                    </MacPopoverTrigger>
                    <MacPopoverContent align="end" className="w-[264px]">
                      <div className="flex items-center justify-between px-2 py-1">
                        <span className="text-[11px] font-semibold text-[var(--ink-tertiary)]">
                          选择麦克风输入设备
                        </span>
                        <button
                          type="button"
                          onClick={onRefreshDevices}
                          title="刷新设备"
                          className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--ink-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                        >
                          <RefreshCw size={11} />
                        </button>
                      </div>
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectDevice("");
                            setDeviceMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-[12.5px] text-left hover:bg-[var(--surface-hover)] cursor-pointer"
                        >
                          <span className="truncate">系统默认麦克风</span>
                          {!selectedDeviceId && (
                            <Check size={12} className="text-[var(--accent)] shrink-0" />
                          )}
                        </button>
                        {audioDevices.map((dev) => (
                          <button
                            key={dev.deviceId}
                            type="button"
                            onClick={() => {
                              onSelectDevice(dev.deviceId);
                              setDeviceMenuOpen(false);
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-[12.5px] text-left hover:bg-[var(--surface-hover)] cursor-pointer"
                          >
                            <span className="truncate">{dev.label}</span>
                            {selectedDeviceId === dev.deviceId && (
                              <Check size={12} className="text-[var(--accent)] shrink-0" />
                            )}
                          </button>
                        ))}
                      </div>
                      <div className="mt-1.5 border-t border-[var(--hairline)] px-2 pt-2 pb-1 text-[11px] leading-relaxed text-[var(--ink-tertiary)]">
                        {nativeSystemSupported
                          ? "已在下方支持 macOS 原生系统内录与会议双轨，无需安装 BlackHole。"
                          : "当前环境采集麦克风输入；如需同录电脑声音请使用 macOS 14.2+ 桌面端。"}
                      </div>
                    </MacPopoverContent>
                  </MacPopover>
                )}
              </div>

              )}
              {renderRecorder && (
              <div className="flex flex-wrap items-center justify-center gap-4 px-4 py-3">
                <div
                  className="flex h-[44px] items-center justify-center gap-[3.5px]"
                  aria-hidden="true"
                >
                  {bars.map((height, idx) => (
                    <span
                      key={idx}
                      style={{ height: `${height}px` }}
                      className={cn(
                        "w-[3px] rounded-full transition-[height,background-color] duration-75",
                        isLive ? "bg-[var(--rec)]" : "bg-[var(--ink-tertiary)]/30",
                      )}
                    />
                  ))}
                </div>

                {isDesktop ? (
                  <div className="flex flex-wrap justify-center items-center gap-4">
                    <div className="flex flex-col items-center gap-1">
                      <div
                        className="text-[21px] font-medium tracking-[-0.03em] tabular-nums leading-none text-[var(--ink-primary)]"
                        role="status"
                      >
                        {isRecordingOrPaused
                          ? formatTime(floatingState?.elapsed || 0)
                          : startingRecording || floatingState?.status === "requesting"
                            ? "准备中…"
                            : floatingState?.status === "saving"
                              ? "保存中…"
                              : "00:00"}
                      </div>
                      <span className="text-[11.5px] text-[var(--ink-tertiary)] text-center">
                        {isRecordingOrPaused ? liveCaption : idleCaption}
                      </span>
                    </div>

                    {isRecordingOrPaused ? (
                      <div className="flex items-center gap-2">
                        <Button variant="secondary" size="lg" onClick={onTogglePauseRecording}>
                          {floatingState?.status === "paused" ? (
                            <Play size={13.5} />
                          ) : (
                            <Pause size={13.5} />
                          )}
                          {floatingState?.status === "paused" ? "继续" : "暂停"}
                        </Button>
                        <Button
                          variant="recording-stop"
                          size="lg"
                          className="px-5"
                          onClick={onFinishRecording}
                        >
                          <Square size={11.5} fill="currentColor" /> 完成并转写
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-9 w-9"
                          onClick={onCancelRecording}
                          title="丢弃当前录音"
                          aria-label="丢弃当前录音"
                        >
                          <X size={15} />
                        </Button>
                      </div>
                    ) : (
                      <span className="text-xs text-[var(--ink-secondary)]">请稍候</span>
                    )}
                  </div>
                ) : (
                  <Recorder
                    busy={busy}
                    deviceId={selectedDeviceId}
                    onActiveChange={onWebActiveChange}
                    onLevelsChange={setWebLevels}
                    onSave={onWebSaveRecording}
                  />
                )}
              </div>

              )}
              {renderOptions && isDesktop && captureMode === "dual" && nativeSystemSupported && (
                <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] bg-[var(--surface-canvas)]/55 px-4 py-2">
                  <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--ink-secondary)]">
                    <MonitorSpeaker size={12.5} className="opacity-70" />
                    <span>内录来源</span>
                  </span>
                  {renderAppSourcePicker("max-w-[210px]")}
                </div>
              )}

              {renderOptions && isDesktop && (
                <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] bg-[var(--surface-canvas)]/75 px-4 py-2.5">
                  <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--ink-secondary)]">
                    <Headphones size={12.5} className="opacity-70" />
                    <span>采集模式</span>
                  </span>

                  <div
                    className="inline-flex rounded-[7px] bg-[var(--surface-subtle)] p-[2px]"
                    role="radiogroup"
                    aria-label="音频采集模式"
                  >
                    {CAPTURE_MODES.map((m) => {
                      const disabled =
                        isRecordingOrPaused || (m.requiresNative && !nativeSystemSupported);
                      const active = captureMode === m.id;
                      return (
                        <MacTooltip
                          key={m.id}
                          content={
                            m.requiresNative && !nativeSystemSupported
                              ? "需要 macOS 14.2+ 桌面端以启用原生系统内录"
                              : m.id === "dual"
                                ? "同时录制麦克风与电脑播放声音（开会首选）"
                                : m.id === "system"
                                  ? "仅录制电脑内部播放的声音（网课/视频/播客）"
                                  : "仅录制所选麦克风的声音"
                          }
                        >
                          <button
                            type="button"
                            role="radio"
                            aria-checked={active}
                            disabled={disabled}
                            onClick={() => onCaptureModeChange(m.id)}
                            className={cn(
                              "h-6 rounded-[5px] px-2.5 text-[11.5px] font-medium transition-[background-color,color,box-shadow] duration-120 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
                              active
                                ? "bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-[var(--shadow-xs)]"
                                : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                            )}
                          >
                            {m.label}
                          </button>
                        </MacTooltip>
                      );
                    })}
                  </div>
                </div>
              )}
              {renderOptions && (
          <div className="border-t border-[var(--hairline)]">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--hairline)] px-4 py-2">
              <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink-secondary)]">
                <FileText size={12.5} className="opacity-75" />
                <span>会前议程 / 随手笔记</span>
              </span>
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] text-[var(--ink-tertiary)] hidden sm:inline">
                  转写后将连同逐字稿一并用于 AI 纪要
                </span>
                {sessionNotes.trim() && (
                  <button
                    type="button"
                    onClick={() => onSessionNotesChange("")}
                    className="text-[11px] text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] cursor-pointer"
                  >
                    清空
                  </button>
                )}
              </div>
            </div>
            <textarea
              name="studio-session-notes"
              value={sessionNotes}
              onChange={(e) => onSessionNotesChange(e.target.value)}
              rows={3}
              placeholder={"开会前或录音时随手记下议题、参会人名或关键词（选填，自动保存草稿）\n例如：1. 确认下周发版范围  2. 同步系统内录测试结论…"}
              className="block w-full resize-y min-h-[82px] max-h-[200px] bg-transparent px-4 py-2.5 text-[13px] leading-[1.6] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
            />
          </div>

              )}
            </section>
            </div>
          </div>
          {todoPreview}

          <section aria-labelledby="home-import-title" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
              <h2 id="home-import-title" className="text-[14px] font-semibold">文件导入</h2>
              <div className="flex items-center gap-1">
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => onOpenCaptureModal("url")}>
                  <Link2 size={13} />音视频链接
                </Button>
                <span aria-hidden className="h-3 w-px bg-[var(--hairline)]" />
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => onOpenCaptureModal("collection")}>
                  <ListMusic size={13} />B 站合集
                </Button>
              </div>
            </div>
            <button
              type="button"
              onClick={onTriggerUpload}
              disabled={busy}
              className="group flex w-full cursor-pointer flex-wrap items-center gap-3 rounded-[12px] border border-dashed border-[var(--hairline-strong)] bg-[var(--surface-sidebar)]/40 px-4 py-4 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] disabled:cursor-default disabled:opacity-50"
            >
              <span className="grid size-9 place-items-center rounded-[10px] bg-[var(--accent-soft)] text-[var(--accent)]">
                <UploadCloud size={19} aria-hidden />
              </span>
              <span className="flex flex-1 flex-col gap-0.5">
                <span className="text-[13px] font-medium">拖入音频或视频文件</span>
                <span className="text-[11.5px] text-[var(--ink-secondary)]">MP3、M4A、WAV、MP4、MOV 等</span>
              </span>
              <span className="rounded-[7px] border border-[var(--hairline)] bg-[var(--surface-canvas)] px-3 py-1 text-[12px] font-medium shadow-[var(--shadow-xs)]">选择文件</span>
            </button>
          </section>

          {/* Persistent Recent Transcripts Block */}
          <section className="space-y-2">
            <div className="flex items-center justify-between px-0.5">
              <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">最近文稿</h2>
              {recentJobs.length === 0 && (
                <button
                  type="button"
                  onClick={onLoadLegacyResults}
                  className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  <span>查看本地旧结果</span>
                  <ChevronRight size={12} />
                </button>
              )}
            </div>

            {recentJobs.length > 0 ? (
              <div className="divide-y divide-[var(--hairline)] overflow-hidden rounded-[12px] border border-[var(--hairline)] bg-[var(--surface-canvas)]">
                {recentJobs.slice(0, 2).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectJob(item.id)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[var(--surface-hover)] transition-colors duration-120 cursor-pointer"
                  >
                    <StatusDot status={item.status} />
                    <span className="flex-1 truncate text-[13px] font-medium text-[var(--ink-primary)]">
                      {item.task_name || item.audio_filename}
                    </span>
                    {item.capture_mode === "dual" && (
                      <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-secondary)] shrink-0">
                        双轨
                      </span>
                    )}
                    {item.capture_mode === "system" && (
                      <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-secondary)] shrink-0">
                        内录
                      </span>
                    )}
                    <span className="text-[11.5px] text-[var(--ink-tertiary)] tabular-nums shrink-0">
                      {item.status !== "completed"
                        ? statusText(item.status)
                        : formatShortDate(item.created_at)}
                    </span>
                    <ChevronRight size={13} className="text-[var(--ink-tertiary)] shrink-0" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 rounded-[12px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/40 px-4 py-3 text-[12.5px] text-[var(--ink-tertiary)]">
                <span>暂无文稿，录音或导入文件后会显示在这里。</span>
              </div>
            )}
          </section>


        </div>
      </div>
    </main>
  );
}
