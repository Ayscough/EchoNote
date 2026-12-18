import {
  House,
  ListChecks,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Cpu,
  FileAudio,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Inbox,
  Mic,
  LoaderCircle,
  PanelLeftClose,
  PictureInPicture2,
  Pause,
  Play,
  Plus,
  Power,
  Search,
  Settings,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
  FloatingState,
  Job,
  LegacyMeeting,
  Project,
  Selection,
  Surface,
} from "../types";
import {
  BrandGlyph,
  Button,
  Kbd,
  MacPopover,
  MacPopoverContent,
  MacPopoverTrigger,
  MacTooltip,
  StatusDot,
} from "./ui/primitives";

type DragState = {
  job: Job;
  x: number;
  y: number;
};

type Props = {
  width: number;
  onWidthChange: (width: number) => void;
  onWidthCommit: (width: number) => void;
  onCollapse: () => void;
  isDesktop: boolean;
  surface: Surface;
  dueCount: number;
  onSurfaceChange: (surface: Surface) => void;
  selected: Selection | null;
  onSelectJob: (id: string) => void;
  onSelectMeeting: (id: string) => void;
  onOpenStudio: () => void;
  filterMode: "all" | "running";
  onFilterModeChange: (mode: "all" | "running") => void;
  listQuery: string;
  onListQueryChange: (q: string) => void;
  collectionJobs: Job[];
  nonCollectionJobs: Job[];
  standaloneJobs: Job[];
  runningCount: number;
  projects: Project[];
  meetings: LegacyMeeting[];
  legacyExpanded: boolean;
  existingResultsLoading: boolean;
  onLoadLegacyResults: () => void;
  collapsedFolders: string[];
  onToggleFolder: (id: string) => void;
  selectedJobIds: string[];
  onToggleJobSelection: (item: Job) => void;
  onClearSelection: () => void;
  bulkProjectId: string;
  onBulkProjectIdChange: (id: string) => void;
  onApplyBulkProject: (projectId: string | null) => void;
  onCreateProject: (name: string) => Promise<void>;
  onRemoveProject: (project: Project) => void;
  onDeleteJob: (item: Job) => void;
  onDeleteMeeting: (item: LegacyMeeting) => void;
  onMoveJob: (item: Job, projectId: string | null) => void;
  recorder: React.ReactNode;
  busy: boolean;
  onOpenCommandPalette: () => void;
  activeEngineLabel: string;
  activeEngineIsCloud: boolean;
  onOpenFloating: () => void;
  onShutdown: () => void;
};

type SidebarRecorderProps = {
  isRecordingOrPaused: boolean;
  floatingState: FloatingState | null;
  liveLevels: number[];
  busy: boolean;
  onTogglePauseRecording: () => void;
  onFinishRecording: () => void;
  onCancelRecording: () => void;
  startingRecording: boolean;
  onStartRecording: () => void;
  compact: boolean;
  onExpand: () => void;
};

export function SidebarRecorder({
  compact, onExpand, busy, startingRecording, isRecordingOrPaused, floatingState,
  liveLevels, onStartRecording, onTogglePauseRecording, onFinishRecording, onCancelRecording,
}: SidebarRecorderProps) {
  const paused = floatingState?.status === "paused";
  const pending = floatingState?.status === "saving" ? "保存中…"
    : startingRecording || floatingState?.status === "requesting" ? "准备中…" : null;

  if (!isRecordingOrPaused || compact) {
    const label = isRecordingOrPaused
      ? (paused ? "已暂停，展开录音控制" : "录音中，展开录音控制")
      : pending ?? "开始录音";
    const button = (
      <Button
        variant="record"
        size={compact ? "icon" : "md"}
        aria-label={label}
        className={compact
          ? "fixed bottom-14 left-3 z-30 size-9 rounded-full shadow-[var(--shadow-xs)]"
          : "mb-1.5 h-9 w-full gap-2 rounded-[9px]"}
        disabled={!isRecordingOrPaused && (busy || Boolean(pending))}
        onClick={isRecordingOrPaused ? onExpand : onStartRecording}
      >
        {pending ? <LoaderCircle aria-hidden size={14} className="motion-safe:animate-spin" />
          : isRecordingOrPaused ? <span className={cn("size-2.5 rounded-full bg-[var(--rec)]", !paused && "mac-pulse-dot")} />
          : <Mic aria-hidden size={15} />}
        {!compact && label}
      </Button>
    );
    return compact ? <MacTooltip content={label} side="right">{button}</MacTooltip> : button;
  }

  return (
    <div className="flex flex-col gap-2 rounded-[9px] bg-[var(--rec-soft)] border border-[var(--rec)]/25 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={cn("h-2 w-2 rounded-full bg-[var(--rec)]", !paused && "mac-pulse-dot")} />
          <strong className="text-[13.5px] font-semibold tabular-nums text-[var(--ink-primary)]">
            {formatTime(floatingState?.elapsed || 0)}
          </strong>
          {paused && <span className="text-xs">已暂停</span>}
        </div>
        <div className="flex h-3.5 items-center gap-[2.5px]" aria-hidden="true">
          {liveLevels.slice(0, 5).map((v, i) => (
            <span
              key={i}
              style={{ height: `${Math.round(4 + v * 11)}px` }}
              className="w-[2.5px] rounded-full bg-[var(--rec)] transition-[height] duration-75"
            />
          ))}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          variant="secondary"
          size="xs"
          className="flex-1"
          onClick={onTogglePauseRecording}
        >
          {paused ? <Play size={11} /> : <Pause size={11} />}
          {paused ? "继续" : "暂停"}
        </Button>
        <Button
          variant="recording-stop"
          size="xs"
          className="flex-1"
          onClick={onFinishRecording}
        >
          <Square size={10} fill="currentColor" /> 完成
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onCancelRecording}
          title="丢弃录音"
          aria-label="丢弃录音"
        >
          <X size={12} />
        </Button>
      </div>
    </div>
  );
}

export function CapsuleButton({ onClick, compact = false }: { onClick: () => void; compact?: boolean }) {
  const label = "最小化到胶囊";
  const shortcut = isMacPlatform() ? "⌘⇧Space" : "Ctrl ⇧ Space";
  const button = (
    <Button
      variant="ghost"
      size={compact ? "icon" : "md"}
      onClick={onClick}
      aria-label={label}
      className={compact
        ? "fixed bottom-3 left-3 z-30 size-9 rounded-full border border-[var(--hairline)] bg-[var(--surface-elevated)] shadow-[var(--shadow-xs)] hover:bg-[var(--surface-subtle)]"
        : "h-8 w-full justify-start gap-2 rounded-[7px] px-2.5 text-[12.5px]"}
    >
      <PictureInPicture2 size={compact ? 16 : 13.5} aria-hidden />
      {!compact && <><span>{label}</span><Kbd className="ml-auto">{shortcut}</Kbd></>}
    </Button>
  );
  return compact ? <MacTooltip content={label} shortcut={shortcut} side="right">{button}</MacTooltip> : button;
}

export function Sidebar({
  width,
  onWidthChange,
  onWidthCommit,
  onCollapse,
  isDesktop,
  surface,
  dueCount,
  onSurfaceChange,
  selected,
  onSelectJob,
  onSelectMeeting,
  onOpenStudio,
  filterMode,
  onFilterModeChange,
  listQuery,
  onListQueryChange,
  collectionJobs,
  nonCollectionJobs,
  standaloneJobs,
  runningCount,
  projects,
  meetings,
  legacyExpanded,
  existingResultsLoading,
  onLoadLegacyResults,
  collapsedFolders,
  onToggleFolder,
  selectedJobIds,
  onToggleJobSelection,
  onClearSelection,
  bulkProjectId,
  onBulkProjectIdChange,
  onApplyBulkProject,
  onCreateProject,
  onRemoveProject,
  onDeleteJob,
  onDeleteMeeting,
  onMoveJob,
  recorder,
  busy,
  onOpenCommandPalette,
  activeEngineLabel,
  activeEngineIsCloud,
  onOpenFloating,
  onShutdown,
}: Props) {
  const [creatingProject, setCreatingProject] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [bulkMode, setBulkMode] = useState(false);
  const [moveMenuJobId, setMoveMenuJobId] = useState<string | null>(null);

  // True 1:1 Pointer-Event Drag-and-Drop (reliable in macOS Tauri WKWebView)
  const [dragging, setDragging] = useState<DragState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const pendingDragRef = useRef<{
    job: Job;
    startX: number;
    startY: number;
    active: boolean;
  } | null>(null);
  const suppressClickUntil = useRef<number>(0);
  const dropTargetRef = useRef<string | null>(null);
  dropTargetRef.current = dropTarget;
  const onMoveJobRef = useRef(onMoveJob);
  onMoveJobRef.current = onMoveJob;

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const pending = pendingDragRef.current;
      if (!pending) return;
      const dx = e.clientX - pending.startX;
      const dy = e.clientY - pending.startY;
      if (!pending.active) {
        if (Math.hypot(dx, dy) < 6) return;
        pending.active = true;
      }
      setDragging({ job: pending.job, x: e.clientX, y: e.clientY });
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const zone = el?.closest<HTMLElement>("[data-drop-folder]");
      setDropTarget(zone?.dataset.dropFolder || null);
    };

    const finishDrag = () => {
      const pending = pendingDragRef.current;
      if (!pending) return;
      const wasActive = pending.active;
      const target = dropTargetRef.current;
      const draggedJob = pending.job;
      pendingDragRef.current = null;
      setDragging(null);
      setDropTarget(null);

      if (wasActive) {
        suppressClickUntil.current = Date.now() + 260;
        if (target === "ungroup") {
          onMoveJobRef.current(draggedJob, null);
        } else if (target && target.startsWith("proj:")) {
          onMoveJobRef.current(draggedJob, target.slice(5));
        }
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
    };
  }, []);

  const isMacDesktop = isDesktop && isMacPlatform();
  const isHomeActive = surface === "library" && !selected;
  const showBulkCheckboxes = bulkMode || selectedJobIds.length > 0;

  const matchesFilter = (item: Job) => {
    if (
      filterMode === "running" &&
      item.status !== "running" &&
      item.status !== "queued" &&
      item.status !== "uploaded"
    ) {
      return false;
    }
    const q = listQuery.trim().toLowerCase();
    if (!q) return true;
    return `${item.task_name || ""} ${item.audio_filename}`.toLowerCase().includes(q);
  };

  const visibleMeetings = listQuery.trim()
    ? meetings.filter((m) => (m.name || m.id).toLowerCase().includes(listQuery.trim().toLowerCase()))
    : meetings;

  const handleProjectCreate = async () => {
    const trimmed = projectName.trim();
    if (!trimmed) return;
    await onCreateProject(trimmed);
    setProjectName("");
    setCreatingProject(false);
  };

  const renderJobRow = (item: Job, deletable = true) => {
    const isActive = surface === "library" && selected?.kind === "job" && selected.id === item.id;
    const canMove = !item.collection_id && item.job_type !== "collection";
    const isChecked = selectedJobIds.includes(item.id);
    const isBeingDragged = dragging?.job.id === item.id;
    const title = item.task_name || item.audio_filename;

    return (
      <div
        key={item.id}
        onPointerDown={(e) => {
          if (!canMove || busy || e.button !== 0) return;
          const targetEl = e.target as HTMLElement | null;
          if (targetEl?.closest("input, [data-row-action]")) return;
          pendingDragRef.current = {
            job: item,
            startX: e.clientX,
            startY: e.clientY,
            active: false,
          };
        }}
        className={cn(
          "group relative flex items-center gap-1 rounded-[7px] px-2 transition-colors duration-120",
          isActive
            ? "bg-[var(--surface-selected)] text-[var(--ink-primary)]"
            : "hover:bg-[var(--surface-hover)] text-[var(--ink-primary)]",
          isBeingDragged && "opacity-40",
          canMove && !busy && "cursor-grab active:cursor-grabbing",
        )}
      >
        {canMove && showBulkCheckboxes && (
          <input
            type="checkbox"
            checked={isChecked}
            onClick={(e) => e.stopPropagation()}
            onChange={() => onToggleJobSelection(item)}
            aria-label={`选择 ${title}`}
            className="h-3.5 w-3.5 shrink-0 rounded-[4px] accent-[var(--accent)] cursor-pointer"
          />
        )}

        <button
          type="button"
          aria-current={isActive ? "page" : undefined}
          onClick={() => {
            if (Date.now() < suppressClickUntil.current) return;
            onSelectJob(item.id);
          }}
          className="flex flex-1 min-w-0 items-start gap-2 py-2 text-left cursor-inherit"
        >
          <StatusDot status={item.status} className="mt-[6px]" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] font-medium leading-[1.35]">
              {title}
            </div>
            <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--ink-tertiary)] tabular-nums">
              {item.collection_index ? <span>P{item.collection_index} ·</span> : null}
              <span>{formatShortDate(item.created_at)}</span>
              {item.status !== "completed" && (
                <span
                  className={cn(
                    item.status === "failed"
                      ? "text-[var(--danger)]"
                      : item.status === "running"
                        ? "text-[var(--warn)]"
                        : "",
                  )}
                >
                  · {statusText(item.status)}
                </span>
              )}
            </div>
          </div>
        </button>

        {canMove && projects.length > 0 && (
          <MacPopover
            open={moveMenuJobId === item.id}
            onOpenChange={(open) => setMoveMenuJobId(open ? item.id : null)}
          >
            <MacPopoverTrigger asChild>
              <button
                type="button"
                data-row-action="true"
                disabled={busy}
                title="移至文件夹"
                aria-label={`移动 ${title} 到文件夹`}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[var(--ink-tertiary)] opacity-0 transition-opacity duration-120 hover:bg-[var(--surface-active)] hover:text-[var(--ink-primary)] group-hover:opacity-100 focus:opacity-100 cursor-pointer"
              >
                <FolderInput size={12} />
              </button>
            </MacPopoverTrigger>
            <MacPopoverContent align="end" className="w-[172px]">
              <div className="px-2 py-1 text-[11px] font-semibold text-[var(--ink-tertiary)]">
                移至文件夹
              </div>
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setMoveMenuJobId(null);
                    onMoveJob(item, p.id);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[12px] text-left hover:bg-[var(--surface-hover)] cursor-pointer",
                    item.project_id === p.id && "font-semibold text-[var(--accent)]",
                  )}
                >
                  <FolderOpen size={12} className="shrink-0 opacity-75" />
                  <span className="truncate">{p.name}</span>
                </button>
              ))}
              {item.project_id && (
                <>
                  <div className="my-1 h-px bg-[var(--hairline)]" />
                  <button
                    type="button"
                    onClick={() => {
                      setMoveMenuJobId(null);
                      onMoveJob(item, null);
                    }}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[12px] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    移出文件夹
                  </button>
                </>
              )}
            </MacPopoverContent>
          </MacPopover>
        )}

        {deletable && (
          <button
            type="button"
            data-row-action="true"
            onClick={() => onDeleteJob(item)}
            disabled={busy || item.status === "running"}
            title="删除"
            aria-label={`删除 ${title}`}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[var(--ink-tertiary)] opacity-0 transition-opacity duration-120 hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] group-hover:opacity-100 focus:opacity-100 disabled:pointer-events-none cursor-pointer"
          >
            <Trash2 size={12} />
          </button>
        )}
      </div>
    );
  };

  const hasGroups = collectionJobs.length > 0 || projects.length > 0;

  return (
    <aside
      style={{ width: `${width}px` }}
      className="relative flex h-full shrink-0 flex-col bg-[var(--surface-sidebar)] border-r border-[var(--hairline)] select-none"
    >
      {/* Floating 1:1 Pointer Drag Ghost Pill */}
      {dragging && (
        <div
          style={{
            transform: `translate3d(${dragging.x + 12}px, ${dragging.y + 10}px, 0)`,
          }}
          className="mac-vibrancy-strong pointer-events-none fixed left-0 top-0 z-[60] flex max-w-[220px] items-center gap-1.5 rounded-[8px] border border-[var(--accent)]/40 px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] shadow-[var(--shadow-popover)]"
        >
          <GripVertical size={12} className="text-[var(--accent)] shrink-0" />
          <span className="truncate">{dragging.job.task_name || dragging.job.audio_filename}</span>
        </div>
      )}

      {/* 1. Calm macOS Window Titlebar */}
      <div
        onMouseDown={startMainWindowDrag}
        onDoubleClick={toggleMainWindowMaximize}
        className={cn(
          "flex h-[48px] shrink-0 items-center justify-between pr-2.5",
          isMacDesktop ? "pl-[78px]" : "pl-3.5",
        )}
      >
        <div className="flex items-center gap-2 text-[var(--ink-primary)]">
          <BrandGlyph />
          <span className="text-[13px] font-semibold tracking-[-0.02em]">EchoNote</span>
        </div>

        <MacTooltip content="收起侧栏" shortcut="⌘\">
          <Button variant="ghost" size="icon" onClick={onCollapse} aria-label="收起侧栏">
            <PanelLeftClose size={14} />
          </Button>
        </MacTooltip>
      </div>

      {/* 2. Navigation and search */}
      <div className="flex flex-col gap-2 border-b border-[var(--hairline)] px-3 pb-3">
        <button
          type="button"
          onClick={onOpenStudio}
          className={cn(
            "flex h-8 w-full items-center justify-between rounded-[7px] px-2.5 text-[13px] transition-colors duration-120 cursor-pointer",
            isHomeActive
              ? "bg-[var(--surface-selected)] font-semibold text-[var(--accent)]"
              : "font-medium text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]",
          )}
        >
          <span className="flex items-center gap-2">
            <House size={14} />
            <span>首页</span>
          </span>
          <Kbd>⌘N</Kbd>
        </button>

        <button type="button" onClick={() => onSurfaceChange("todos")}
          className={cn("flex h-8 w-full items-center gap-2 rounded-[7px] px-2.5 text-[13px] cursor-pointer",
            surface === "todos" ? "bg-[var(--surface-selected)] text-[var(--accent)] font-semibold" : "hover:bg-[var(--surface-hover)]")}>
          <ListChecks size={14}/>待办事项
          {dueCount > 0 && <span title="今日截止和已逾期" className="ml-auto text-[11px] text-[var(--accent)] rounded-full px-1.5 bg-[var(--accent-soft)]">{dueCount}</span>}
        </button>

        {/* Unified Search Input + Cmd+K Trigger */}
        <div className="relative flex items-center">
          <Search
            size={12.5}
            className="pointer-events-none absolute left-2.5 text-[var(--ink-tertiary)]"
          />
          <input
            value={listQuery}
            onChange={(e) => onListQueryChange(e.target.value)}
            placeholder="搜索文稿…"
            className="h-8 w-full rounded-[7px] bg-[var(--surface-subtle)] border border-transparent pl-7 pr-11 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:border-[var(--accent)] focus:bg-[var(--surface-canvas)] focus:outline-none transition-colors duration-120"
          />
          {listQuery ? (
            <button
              type="button"
              onClick={() => onListQueryChange("")}
              aria-label="清空搜索"
              className="absolute right-2 flex h-4 w-4 items-center justify-center rounded-full text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <X size={11} />
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              title="打开命令面板 (⌘K)"
              className="absolute right-1.5 cursor-pointer"
            >
              <Kbd>⌘K</Kbd>
            </button>
          )}
        </div>
      </div>

      {/* 3. Clear, Spacious Document Library */}
      <div className="flex-1 overflow-y-auto px-2.5 pt-3 pb-3 space-y-4">
        {/* Folders & Collections Section */}
        <section className="space-y-1">
          <div className="flex items-center justify-between px-1.5">
            <span className="text-[11px] font-semibold tracking-[0.02em] text-[var(--ink-tertiary)]">
              文件夹
            </span>
            {hasGroups ? (
              <MacTooltip content="新建文件夹">
                <button
                  type="button"
                  onClick={() => setCreatingProject((v) => !v)}
                  aria-label="新建文件夹"
                  className="flex h-5 w-5 items-center justify-center rounded-[5px] text-[var(--ink-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <FolderPlus size={12.5} />
                </button>
              </MacTooltip>
            ) : (
              <button
                type="button"
                onClick={() => setCreatingProject((v) => !v)}
                className="inline-flex h-5 items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium text-[var(--ink-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
              >
                <Plus size={11} />
                <span>新建</span>
              </button>
            )}
          </div>

          {creatingProject && (
            <div className="flex items-center gap-1 px-1 pb-1">
              <input
                autoFocus
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleProjectCreate();
                  if (e.key === "Escape") setCreatingProject(false);
                }}
                placeholder="输入文件夹名称…"
                disabled={busy}
                className="h-7 flex-1 min-w-0 rounded-[6px] bg-[var(--surface-canvas)] border border-[var(--accent)] px-2 text-[12px] text-[var(--ink-primary)] focus:outline-none"
              />
              <Button
                variant="primary"
                size="xs"
                className="h-7"
                onClick={() => void handleProjectCreate()}
                disabled={busy || !projectName.trim()}
              >
                创建
              </Button>
            </div>
          )}

          {/* Bilibili Collections */}
          {collectionJobs.map((col) => {
            const children = nonCollectionJobs
              .filter((j) => j.collection_id === col.id && matchesFilter(j))
              .sort((a, b) => (a.collection_index || 0) - (b.collection_index || 0));
            if (listQuery.trim() && children.length === 0) return null;
            const isOpen = !collapsedFolders.includes(`col:${col.id}`);
            const total = col.collection_total || children.length;
            const done =
              col.collection_completed || children.filter((j) => j.status === "completed").length;

            return (
              <div key={col.id} className="space-y-0.5">
                <div className="group flex items-center gap-1 rounded-[6px] px-1.5 hover:bg-[var(--surface-hover)]">
                  <button
                    type="button"
                    onClick={() => onToggleFolder(`col:${col.id}`)}
                    className="flex h-7 flex-1 min-w-0 items-center gap-1.5 text-left cursor-pointer"
                  >
                    {isOpen ? (
                      <ChevronDown size={12} className="text-[var(--ink-tertiary)] shrink-0" />
                    ) : (
                      <ChevronRight size={12} className="text-[var(--ink-tertiary)] shrink-0" />
                    )}
                    <StatusDot status={col.status} />
                    <span className="flex-1 truncate text-[12.5px] font-medium text-[var(--ink-primary)]">
                      {col.task_name || "B 站合集"}
                    </span>
                    <span className="text-[11px] text-[var(--ink-tertiary)] tabular-nums shrink-0">
                      {done}/{total || "…"}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={busy || col.status === "running"}
                    onClick={() => onDeleteJob(col)}
                    title="删除合集"
                    className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--ink-tertiary)] opacity-0 hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] group-hover:opacity-100 cursor-pointer"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
                {isOpen && (
                  <div className="pl-3 space-y-0.5">
                    {children.length === 0 ? (
                      <div className="px-2 py-1 text-[11px] text-[var(--ink-tertiary)]">暂无分集</div>
                    ) : (
                      children.map((child) => renderJobRow(child, false))
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Custom Folders (Pointer-Event Drop Targets) */}
          {projects.map((project) => {
            const folderJobs = nonCollectionJobs.filter(
              (j) => j.project_id === project.id && !j.collection_id && matchesFilter(j),
            );
            if (listQuery.trim() && folderJobs.length === 0) return null;
            const dropKey = `proj:${project.id}`;
            const isOpen = !collapsedFolders.includes(dropKey);
            const isDropOver = dropTarget === dropKey;

            return (
              <div
                key={project.id}
                data-drop-folder={dropKey}
                className={cn(
                  "rounded-[8px] transition-colors duration-120 space-y-0.5",
                  isDropOver && "bg-[var(--accent-soft)] ring-1 ring-dashed ring-[var(--accent)]",
                )}
              >
                <div className="group flex items-center gap-1 rounded-[6px] px-1.5 hover:bg-[var(--surface-hover)]">
                  <button
                    type="button"
                    onClick={() => onToggleFolder(dropKey)}
                    className="flex h-7 flex-1 min-w-0 items-center gap-1.5 text-left cursor-pointer"
                  >
                    {isOpen ? (
                      <ChevronDown size={12} className="text-[var(--ink-tertiary)] shrink-0" />
                    ) : (
                      <ChevronRight size={12} className="text-[var(--ink-tertiary)] shrink-0" />
                    )}
                    <FolderOpen
                      size={13}
                      className={cn(
                        "shrink-0",
                        isDropOver ? "text-[var(--accent)]" : "text-[var(--ink-secondary)]",
                      )}
                    />
                    <span className="flex-1 truncate text-[12.5px] font-medium text-[var(--ink-primary)]">
                      {project.name}
                    </span>
                    <span className="text-[11px] text-[var(--ink-tertiary)] tabular-nums shrink-0">
                      {folderJobs.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveProject(project)}
                    title="删除文件夹"
                    aria-label={`删除 ${project.name}`}
                    className="flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--ink-tertiary)] opacity-0 hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] group-hover:opacity-100 cursor-pointer"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
                {isOpen && (
                  <div className="pl-3 space-y-0.5">
                    {folderJobs.length === 0 ? (
                      <div className="px-2 py-1 text-[11px] text-[var(--ink-tertiary)]">
                        拖拽文稿到此归类
                      </div>
                    ) : (
                      folderJobs.map((item) => renderJobRow(item))
                    )}
                  </div>
                )}
              </div>
            );
          })}

        </section>

        {/* Ungroup drop zone visible while dragging a grouped job */}
        {dragging && dragging.job.project_id && (
          <div
            data-drop-folder="ungroup"
            className={cn(
              "rounded-[7px] border border-dashed border-[var(--hairline-strong)] px-2.5 py-2 text-center text-[11.5px] text-[var(--ink-secondary)] transition-colors",
              dropTarget === "ungroup" &&
                "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]",
            )}
          >
            松开移出文件夹
          </div>
        )}

        {/* Standalone Records Section */}
        <section className="space-y-1">
          <div className="flex items-center justify-between px-1.5">
            <span className="text-[11px] font-semibold tracking-[0.02em] text-[var(--ink-tertiary)]">
              {projects.length > 0 ? "未归类" : "全部文稿"}{" "}
              <span className="font-normal tabular-nums">({standaloneJobs.length})</span>
            </span>

            <div className="flex items-center gap-1">
              {(runningCount > 0 || filterMode === "running") && (
                <button
                  type="button"
                  onClick={() => {
                    onSurfaceChange("library");
                    onFilterModeChange(filterMode === "running" ? "all" : "running");
                  }}
                  className={cn(
                    "h-5 rounded-full px-2 text-[10.5px] font-medium transition-colors cursor-pointer",
                    filterMode === "running"
                      ? "bg-[var(--warn-soft)] text-[var(--warn)]"
                      : "text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)]",
                  )}
                >
                  队列 {runningCount}
                </button>
              )}

              {projects.length > 0 && nonCollectionJobs.length > 0 && (
                <MacTooltip content={bulkMode ? "退出多选" : "批量归类"}>
                  <button
                    type="button"
                    onClick={() => {
                      if (bulkMode) {
                        setBulkMode(false);
                        onClearSelection();
                      } else {
                        setBulkMode(true);
                      }
                    }}
                    className={cn(
                      "flex h-5 w-5 items-center justify-center rounded-[5px] transition-colors cursor-pointer",
                      showBulkCheckboxes
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "text-[var(--ink-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
                    )}
                    aria-label="批量选择"
                  >
                    <CheckSquare size={12} />
                  </button>
                </MacTooltip>
              )}
            </div>
          </div>

          {selectedJobIds.length > 0 && (
            <div className="flex items-center gap-1 rounded-[7px] bg-[var(--accent-soft)] px-2 py-1.5 mx-0.5">
              <span className="text-[11px] font-semibold text-[var(--accent)] shrink-0 tabular-nums">
                已选 {selectedJobIds.length}
              </span>
              <select
                value={bulkProjectId}
                onChange={(e) => onBulkProjectIdChange(e.target.value)}
                disabled={busy || projects.length === 0}
                className="h-6 flex-1 min-w-0 rounded-[5px] bg-[var(--surface-canvas)] border border-[var(--hairline)] px-1.5 text-[11px] text-[var(--ink-primary)]"
              >
                <option value="">移入文件夹…</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <Button
                variant="primary"
                size="xs"
                onClick={() => {
                  onApplyBulkProject(bulkProjectId);
                  setBulkMode(false);
                }}
                disabled={busy || !bulkProjectId}
              >
                移入
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  setBulkMode(false);
                  onClearSelection();
                }}
                aria-label="取消多选"
              >
                <X size={12} />
              </Button>
            </div>
          )}

          {standaloneJobs.length > 0 ? (
            <div className="space-y-0.5">{standaloneJobs.map((item) => renderJobRow(item))}</div>
          ) : (
            !hasGroups && (
              <div className="flex flex-col items-center justify-center gap-1.5 py-8 text-[var(--ink-tertiary)]">
                <Inbox size={17} strokeWidth={1.6} />
                <span className="text-[12px]">{listQuery ? "无匹配文稿" : "暂无转写记录"}</span>
              </div>
            )
          )}
        </section>

        {/* Legacy Local Results */}
        <section className="pt-2 border-t border-[var(--hairline)]">
          <button
            type="button"
            onClick={onLoadLegacyResults}
            disabled={existingResultsLoading}
            className="flex h-7 w-full items-center gap-1.5 rounded-[6px] px-1.5 text-left text-[12px] text-[var(--ink-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            {legacyExpanded ? (
              <ChevronDown size={12} className="shrink-0" />
            ) : (
              <ChevronRight size={12} className="shrink-0" />
            )}
            <FileAudio size={12.5} className="shrink-0" />
            <span className="flex-1 truncate">
              {existingResultsLoading ? "读取本地旧结果…" : "本地旧结果"}
            </span>
            {meetings.length > 0 && (
              <span className="text-[11px] tabular-nums">{meetings.length}</span>
            )}
          </button>
          {legacyExpanded && (
            <div className="mt-1 pl-2 space-y-0.5">
              {visibleMeetings.length === 0 ? (
                <div className="px-2 py-1 text-[11px] text-[var(--ink-tertiary)]">无旧结果</div>
              ) : (
                visibleMeetings.map((item) => {
                  const isActive =
                    surface === "library" &&
                    selected?.kind === "meeting" &&
                    selected.id === item.id;
                  return (
                    <div
                      key={item.id}
                      className={cn(
                        "group flex items-center gap-1 rounded-[7px] px-1.5",
                        isActive
                          ? "bg-[var(--surface-selected)]"
                          : "hover:bg-[var(--surface-hover)]",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectMeeting(item.id)}
                        className="flex flex-1 min-w-0 items-start gap-2 py-1.5 text-left cursor-pointer"
                      >
                        <StatusDot status="completed" className="mt-[6px] opacity-60" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12.5px] font-medium">
                            {item.name || item.id}
                          </div>
                          <div className="text-[11px] text-[var(--ink-tertiary)] tabular-nums">
                            {item.segment_count || 0} 段 · {formatTime(item.duration_seconds || 0)}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteMeeting(item)}
                        disabled={busy}
                        title="删除"
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[var(--ink-tertiary)] opacity-0 hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] group-hover:opacity-100 cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
      </div>

      {/* 4. Minimal Clean Footer */}
      <div className="shrink-0 border-t border-[var(--hairline)] p-2.5 space-y-0.5">
        {recorder}
        {isDesktop && <CapsuleButton onClick={onOpenFloating} />}
        <button
          type="button"
          onClick={() => onSurfaceChange("engines")}
          className={cn(
            "flex h-8 w-full items-center justify-between gap-2 rounded-[7px] px-2.5 text-left transition-colors duration-120 cursor-pointer",
            surface === "engines"
              ? "bg-[var(--surface-selected)] font-semibold text-[var(--accent)]"
              : "text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
          )}
        >
          <span className="flex items-center gap-2 shrink-0 text-[12.5px] font-medium">
            <Cpu size={13.5} />
            <span>识别引擎</span>
          </span>
          <span className="flex items-center gap-1.5 min-w-0 text-[11px] text-[var(--ink-tertiary)]">
            <StatusDot status={activeEngineIsCloud ? "cloud" : "local"} />
            <span className="truncate">{activeEngineLabel}</span>
          </span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSurfaceChange("settings")}
            className={cn(
              "flex h-8 flex-1 items-center gap-2 rounded-[7px] px-2.5 text-[12.5px] transition-colors duration-120 cursor-pointer",
              surface === "settings"
                ? "bg-[var(--surface-selected)] font-semibold text-[var(--accent)]"
                : "font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
            )}
          >
            <Settings size={13.5} />
            <span>偏好设置</span>
          </button>
          <MacTooltip content="退出 EchoNote 服务" side="top">
            <Button
              variant="ghost"
              size="icon"
              onClick={onShutdown}
              aria-label="退出服务"
              className="text-[var(--ink-tertiary)] hover:text-[var(--danger)]"
            >
              <Power size={13} />
            </Button>
          </MacTooltip>
        </div>
      </div>

      {/* Smooth Resizer Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="调整侧栏宽度"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const left = e.currentTarget.parentElement?.getBoundingClientRect().left || 0;
          onWidthChange(Math.max(230, Math.min(350, Math.round(e.clientX - left))));
        }}
        onPointerUp={(e) => {
          e.currentTarget.releasePointerCapture(e.pointerId);
          onWidthCommit(width);
        }}
        className="absolute right-[-3px] top-0 bottom-0 z-20 w-[6px] cursor-col-resize hover:bg-[var(--accent)]/25 transition-colors"
      />
    </aside>
  );
}
