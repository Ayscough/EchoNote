import { Segments } from "./ui/Motion";
import { useState } from "react";
import { Check, ChevronLeft, Laptop, Moon, PanelLeftOpen, RefreshCw, Sun } from "lucide-react";
import {
  ACCENT_PRESETS,
  isMacPlatform,
  startMainWindowDrag,
  toggleMainWindowMaximize,
} from "../lib/api";
import { cn } from "../lib/utils";
import type { AudioInputDevice, ThemePreference } from "../types";
import { Button, Kbd, MacSlider, MacSwitch, MacTooltip } from "./ui/primitives";

type Props = {
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  onBack: () => void;
  isDesktop: boolean;
  themePref: ThemePreference;
  onThemePrefChange: (pref: ThemePreference) => void;
  accentColor: string;
  onAccentChange: (hex: string) => void;
  audioDevices: AudioInputDevice[];
  selectedDeviceId: string;
  onSelectDevice: (id: string) => void;
  onRefreshDevices: () => void;
  recorderWidth: number;
  onRecorderWidthChange: (w: number) => void;
  onRecorderWidthCommit: (w: number) => void;
  minimizeRecorder: boolean;
  onMinimizeRecorderChange: (enabled: boolean) => void;
};

export function SettingsView({
  sidebarCollapsed,
  onExpandSidebar,
  onBack,
  isDesktop,
  themePref,
  onThemePrefChange,
  accentColor,
  onAccentChange,
  audioDevices,
  selectedDeviceId,
  onSelectDevice,
  onRefreshDevices,
  recorderWidth,
  onRecorderWidthChange,
  onRecorderWidthCommit,
  minimizeRecorder,
  onMinimizeRecorderChange,
}: Props) {
  const [island, setIsland] = useState(() => localStorage.getItem("echo-island") !== "off");
  const mac = isMacPlatform();
  const isMacDesktop = isDesktop && mac;

  const shortcuts = [
    ["新建录制 / 采集工作台", mac ? "⌘ N" : "Ctrl + N"],
    ["命令面板（快速跳文稿与操作）", mac ? "⌘ K" : "Ctrl + K"],
    ["展开 / 收起侧边栏", mac ? "⌘ \\" : "Ctrl + \\"],
    ["在当前文稿中查找", mac ? "⌘ F" : "Ctrl + F"],
    ["打开偏好设置", mac ? "⌘ ," : "Ctrl + ,"],
    ["播放 / 暂停音频", "Space"],
    ["全局唤起悬浮录音胶囊", mac ? "⌘ ⇧ Space" : "Ctrl + Shift + Space"],
  ];

  return (
    <main className="flex h-full flex-1 min-w-0 flex-col bg-[var(--surface-canvas)]">
      <header
        onMouseDown={startMainWindowDrag}
        onDoubleClick={toggleMainWindowMaximize}
        className={cn(
          "flex h-[48px] shrink-0 items-center gap-2 border-b border-[var(--hairline)] px-5",
          sidebarCollapsed && isMacDesktop && "pl-[82px]",
        )}
      >
        {sidebarCollapsed && (
          <MacTooltip content="展开侧栏" shortcut="⌘\">
            <Button variant="ghost" size="icon" onClick={onExpandSidebar} aria-label="展开侧栏">
              <PanelLeftOpen size={15} />
            </Button>
          </MacTooltip>
        )}
        <Button variant="ghost" size="sm" onClick={onBack} className="-ml-1 text-[var(--ink-secondary)]">
          <ChevronLeft size={14} /> 返回
        </Button>
        <span className="h-3.5 w-px bg-[var(--hairline-strong)]" aria-hidden="true" />
        <h1 className="text-[14.5px] font-semibold tracking-[-0.02em] text-[var(--ink-primary)]">
          偏好设置
        </h1>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-[680px] space-y-7">
          {/* Appearance */}
          <section className="space-y-2.5">
            <h2 className="px-1 text-[12px] font-semibold text-[var(--ink-secondary)]">外观</h2>
            <div className="divide-y divide-[var(--hairline)] overflow-hidden rounded-[10px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/40">
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="text-[13px] font-medium text-[var(--ink-primary)]">显示模式</span>
                <Segments value={themePref} label="显示模式" className="inline-flex rounded-[7px] bg-[var(--surface-subtle)] p-[2px]">
                  {(
                    [
                      ["light", "浅色", Sun],
                      ["dark", "深色", Moon],
                      ["system", "跟随系统", Laptop],
                    ] as const
                  ).map(([val, label, Icon]) => (
                    <button
                      key={val} aria-pressed={themePref === val}
                      type="button"
                      onClick={() => onThemePrefChange(val)}
                      className={cn(
                        "inline-flex h-6 items-center gap-1.5 rounded-[5px] px-2.5 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-120 cursor-pointer",
                        themePref === val
                          ? "text-[var(--ink-primary)]"
                          : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                      )}
                    >
                      <Icon size={12} /> {label}
                    </button>
                  ))}
                </Segments>
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="text-[13px] font-medium text-[var(--ink-primary)]">强调色</span>
                <div className="flex items-center gap-2">
                  {ACCENT_PRESETS.map((preset) => {
                    const selected = accentColor.toLowerCase() === preset.hex.toLowerCase();
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        title={preset.name}
                        aria-label={preset.name}
                        aria-pressed={selected}
                        onClick={() => onAccentChange(preset.hex)}
                        style={{ backgroundColor: preset.hex }}
                        className={cn(
                          "flex h-5 w-5 items-center justify-center rounded-full text-white transition-transform duration-120 hover:scale-110 active:scale-95 cursor-pointer",
                          selected && "ring-2 ring-offset-2 ring-[var(--accent)] ring-offset-[var(--surface-canvas)]",
                        )}
                      >
                        {selected && <Check size={11} strokeWidth={2.8} />}
                      </button>
                    );
                  })}
                  <label
                    title="自定义强调色"
                    className="relative flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-[var(--hairline-strong)] text-[11px] font-semibold text-[var(--ink-secondary)] hover:border-[var(--ink-primary)] cursor-pointer overflow-hidden"
                  >
                    <span>+</span>
                    <input
                      type="color"
                      value={accentColor}
                      onChange={(e) => onAccentChange(e.target.value)}
                      className="absolute inset-0 opacity-0 cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            </div>
          </section>

          {/* Audio & Floating Capsule */}
          <section className="space-y-2.5">
            <h2 className="px-1 text-[12px] font-semibold text-[var(--ink-secondary)]">
              录音与悬浮胶囊
            </h2>
            <div className="divide-y divide-[var(--hairline)] overflow-hidden rounded-[10px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/40">
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="text-[13px] font-medium text-[var(--ink-primary)]">
                  默认录音输入设备
                </span>
                <div className="flex items-center gap-1.5">
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => onSelectDevice(e.target.value)}
                    className="h-7 max-w-[240px] rounded-[6px] bg-[var(--surface-canvas)] border border-[var(--hairline)] px-2 text-[12px] text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    <option value="">系统默认麦克风</option>
                    {audioDevices.map((dev) => (
                      <option key={dev.deviceId} value={dev.deviceId}>
                        {dev.label}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={onRefreshDevices}
                    title="刷新设备"
                    aria-label="刷新设备"
                  >
                    <RefreshCw size={12} />
                  </Button>
                </div>
              </div>

              {isMacDesktop && <div className="flex items-center justify-between gap-4 px-4 py-3">
                <div><div className="text-[13px] font-medium">顶部灵动岛</div>
                  <div className="text-[11.5px] text-[var(--ink-tertiary)]">悬停查看录音和今日待办，关闭后使用可拖动胶囊</div></div>
                <MacSwitch checked={island} ariaLabel="顶部灵动岛" onCheckedChange={v=>{
                  setIsland(v); localStorage.setItem("echo-island", v ? "on" : "off");
                }}/>
              </div>}

              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <div>
                  <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                    悬浮胶囊宽度
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-tertiary)] tabular-nums">
                    {recorderWidth} px
                  </div>
                </div>
                <div className="w-[180px]">
                  <MacSlider
                    min={250}
                    max={360}
                    step={10}
                    value={recorderWidth}
                    onValueChange={onRecorderWidthChange}
                    onValueCommit={onRecorderWidthCommit}
                    ariaLabel="悬浮胶囊宽度"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <div>
                  <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                    最小化主窗口时弹出悬浮胶囊
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-tertiary)]">
                    {isMacDesktop ? "点黄色按钮或按 ⌘M 时隐藏主窗口，录音和转写继续在后台运行" : "开会切回其他窗口时保持随手控录"}
                  </div>
                </div>
                <MacSwitch
                  checked={minimizeRecorder}
                  onCheckedChange={onMinimizeRecorderChange}
                  ariaLabel="最小化主窗口时弹出悬浮胶囊"
                />
              </div>
            </div>
          </section>

          {/* Keyboard Shortcuts */}
          <section className="space-y-2.5">
            <h2 className="px-1 text-[12px] font-semibold text-[var(--ink-secondary)]">快捷键</h2>
            <div className="divide-y divide-[var(--hairline)] overflow-hidden rounded-[10px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/40">
              {shortcuts.map(([label, keys]) => (
                <div key={label} className="flex items-center justify-between gap-4 px-4 py-2.5">
                  <span className="text-[13px] text-[var(--ink-primary)]">{label}</span>
                  <Kbd>{keys}</Kbd>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
