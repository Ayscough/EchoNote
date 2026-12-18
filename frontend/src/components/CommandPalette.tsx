import { Command } from "cmdk";
import {
  Cpu,
  ListChecks,
  Link2,
  ListMusic,
  Mic,
  Moon,
  PlusCircle,
  PictureInPicture2,
  Search,
  Settings,
  Sun,
  UploadCloud,
} from "lucide-react";
import { formatShortDate, isMacPlatform } from "../lib/api";
import type { Job } from "../types";
import { Kbd, StatusDot } from "./ui/primitives";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobs: Job[];
  isDesktop: boolean;
  isRecordingOrPaused: boolean;
  activeEngineLabel: string;
  darkMode: boolean;
  onStartOrFinishRecord: () => void;
  onOpenStudio: () => void;
  onOpenFloating: () => void;
  onUploadFile: () => void;
  onOpenUrl: () => void;
  onOpenCollection: () => void;
  onOpenEngines: () => void;
  onOpenTodos: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
  onSelectJob: (id: string) => void;
};

export function CommandPalette({
  open,
  onOpenChange,
  jobs,
  isDesktop,
  isRecordingOrPaused,
  activeEngineLabel,
  darkMode,
  onStartOrFinishRecord,
  onOpenStudio,
  onOpenFloating,
  onUploadFile,
  onOpenUrl,
  onOpenCollection,
  onOpenEngines,
  onOpenTodos,
  onOpenSettings,
  onToggleTheme,
  onSelectJob,
}: Props) {
  if (!open) return null;

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 pt-[14vh] backdrop-blur-[1px]"
      onMouseDown={() => onOpenChange(false)}
    >
      {/* Zero open/close animation per Raycast / Emil Kowalski keyboard-shortcut rule */}
      <div
        className="w-[min(560px,calc(100vw-32px))] overflow-hidden rounded-[12px] bg-[var(--surface-elevated)] border border-[var(--hairline-strong)] shadow-[var(--shadow-sheet)]"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <Command label="命令面板" className="flex flex-col">
          <div className="flex items-center gap-2.5 border-b border-[var(--hairline)] px-3.5 h-11">
            <Search size={15} className="text-[var(--ink-tertiary)] shrink-0" />
            <Command.Input
              autoFocus
              placeholder="搜索文稿记录或执行命令…"
              className="flex-1 bg-transparent text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
            />
            <Kbd>ESC</Kbd>
          </div>

          <Command.List className="max-h-[360px] overflow-y-auto p-1.5">
            <Command.Empty className="py-8 text-center text-[12.5px] text-[var(--ink-tertiary)]">
              无匹配项
            </Command.Empty>

            <Command.Group
              heading="快捷操作"
              className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-[var(--ink-tertiary)]"
            >
              <PaletteItem
                icon={<Mic size={14} className={isRecordingOrPaused ? "text-[var(--rec)]" : ""} />}
                label={isRecordingOrPaused ? "结束录音并开始转写" : "开始新录音"}
                onSelect={() => run(onStartOrFinishRecord)}
              />
              <PaletteItem
                icon={<PlusCircle size={14} />}
                label="打开录制与导入工作台"
                shortcut="⌘N"
                onSelect={() => run(onOpenStudio)}
              />
              {isDesktop && (
                <PaletteItem
                  icon={<PictureInPicture2 size={14} />}
                  label="最小化到胶囊"
                  shortcut={isMacPlatform() ? "⌘⇧Space" : "Ctrl+Shift+Space"}
                  onSelect={() => run(onOpenFloating)}
                />
              )}
              <PaletteItem
                icon={<UploadCloud size={14} />}
                label="导入本地音视频文件"
                onSelect={() => run(onUploadFile)}
              />
              <PaletteItem
                icon={<Link2 size={14} />}
                label="从视频 / 音频链接导入"
                onSelect={() => run(onOpenUrl)}
              />
              <PaletteItem
                icon={<ListMusic size={14} />}
                label="导入 B 站合集"
                onSelect={() => run(onOpenCollection)}
              />
              <PaletteItem
                icon={<Cpu size={14} />}
                label="识别引擎与模型管理"
                meta={activeEngineLabel}
                onSelect={() => run(onOpenEngines)}
              />
              <PaletteItem
                icon={<ListChecks size={14} />}
                label="查看待办事项 Todo"
                onSelect={() => run(onOpenTodos)}
              />
              <PaletteItem
                icon={<Settings size={14} />}
                label="打开偏好设置"
                shortcut="⌘,"
                onSelect={() => run(onOpenSettings)}
              />
              <PaletteItem
                icon={darkMode ? <Sun size={14} /> : <Moon size={14} />}
                label={darkMode ? "切换至浅色外观" : "切换至深色外观"}
                onSelect={() => run(onToggleTheme)}
              />
            </Command.Group>

            {jobs.length > 0 && (
              <Command.Group
                heading="文稿记录"
                className="mt-1 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-[var(--ink-tertiary)]"
              >
                {jobs.slice(0, 24).map((item) => (
                  <Command.Item
                    key={item.id}
                    value={`${item.task_name || ""} ${item.audio_filename} ${item.id}`}
                    onSelect={() => run(() => onSelectJob(item.id))}
                    className="flex items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-[13px] text-[var(--ink-primary)] cursor-pointer data-[selected=true]:bg-[var(--surface-selected)]"
                  >
                    <StatusDot status={item.status} />
                    <span className="flex-1 truncate font-medium">
                      {item.task_name || item.audio_filename}
                    </span>
                    <span className="text-[11.5px] text-[var(--ink-tertiary)] tabular-nums shrink-0">
                      {formatShortDate(item.created_at)}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </Command>
      </div>
    </div>
  );
}

function PaletteItem({
  icon,
  label,
  meta,
  shortcut,
  onSelect,
}: {
  icon: React.ReactNode;
  label: string;
  meta?: string;
  shortcut?: string;
  onSelect: () => void;
}) {
  return (
    <Command.Item
      value={`${label} ${meta || ""}`}
      onSelect={onSelect}
      className="flex items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-[13px] text-[var(--ink-primary)] cursor-pointer data-[selected=true]:bg-[var(--surface-selected)]"
    >
      <span className="text-[var(--ink-secondary)] shrink-0">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {meta && (
        <span className="max-w-[160px] truncate text-[11.5px] text-[var(--ink-tertiary)]">
          {meta}
        </span>
      )}
      {shortcut && <Kbd>{shortcut}</Kbd>}
    </Command.Item>
  );
}
