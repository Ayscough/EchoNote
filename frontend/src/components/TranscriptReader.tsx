import { Segments, useContentChange } from "./ui/Motion";
import { GPTControls, GPTMeter } from "./SummaryServices";
import { SpeakerAnalysis, useSpeakerAnalysis } from "./SpeakerAnalysis";
import type { SummaryProgress } from "../lib/summaryStream";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Copy,
  Download,
  Edit3,
  FileText,
  FolderOpen,
  LocateFixed,
  PanelLeftOpen,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  SPEAKER_COLORS,
  formatTime,
  isMacPlatform,
  speakerToneIndex,
  startMainWindowDrag,
  statusText,
  toggleMainWindowMaximize,
} from "../lib/api";
import { cn } from "../lib/utils";
import type {
  AISummaryActionItem,
  AISummaryConfig,
  Bundle,
  Job,
  Project,
  Selection,
  Stage,
} from "../types";
import {
  Button,
  MacPopover,
  MacPopoverContent,
  MacPopoverTrigger,
  MacSlider,
  MacTooltip,
  StatusDot,
} from "./ui/primitives";

const previewLabels: Record<string,string> = {
  overview:"摘要", key_points:"要点", decisions:"结论", action_items:"待办", topics:"议题",
  title:"标题", summary:"内容", timestamp:"时间", task:"任务", owner:"负责人", deadline:"期限",
};

type Props = {
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  isDesktop: boolean;
  selected: Selection;
  job: Job | null;
  bundle: Bundle | null;
  projects: Project[];
  busy: boolean;
  resume: boolean;
  onResumeChange: (val: boolean) => void;
  onStartJob: () => void;
  onAssignProject: (projectId: string) => void;
  onSaveTaskName: (name: string) => Promise<boolean>;
  onCopyText: (text: string, label?: string) => void;
  downloadUrl: (fmt: string) => string;
  onExport: (fmt: string) => void;
  onOpenLocal: (fmt: "folder" | "md") => void;
  aliasDraft: Record<string, string>;
  onAliasDraftChange: (next: Record<string, string>) => void;
  onRefreshTranscript: () => Promise<void>;
  correctionDraft: Record<string, string>;
  onCorrectionDraftChange: (next: Record<string, string>) => void;
  onSaveCorrections: () => void;
  audioUrl: string;
  audioRef: RefObject<HTMLAudioElement | null>;
  currentTime: number;
  audioDuration: number;
  isPlaying: boolean;
  playbackRate: number;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  onSkip: (delta: number) => void;
  onCycleRate: () => void;
  onTimeUpdate: (t: number) => void;
  onLoadedMetadata: (d: number) => void;
  onPlayStateChange: (playing: boolean) => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  aiSummaryConfig: AISummaryConfig | null;
  summaryBusy: boolean;
  progress: SummaryProgress | null;
  otherSummaryBusy: boolean;
  onGenerateSummary: (template: string, notes: string, think: boolean, reasoningEffort?: string) => Promise<void>;
  linkedAction: string;
  savingTodo: boolean;
  onToggleAction: (item: AISummaryActionItem, accept?: boolean) => Promise<void>;
  onSaveJobNotes: (notes: string) => Promise<void>;
  onOpenEngines: () => void;
};

function parseTimestampSeconds(ts: string): number | null {
  const m = ts.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const sec = Number(m[3] || 0);
  return h * 3600 + min * 60 + sec;
}

function highlightMatch(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  if (parts.length <= 1) return text;
  return parts.map((part, i) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark key={i} className="transcript-hit">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

export function TranscriptReader({
  sidebarCollapsed,
  onExpandSidebar,
  isDesktop,
  selected,
  job,
  bundle,
  projects,
  busy,
  resume,
  onResumeChange,
  onStartJob,
  onAssignProject,
  onSaveTaskName,
  onCopyText,
  downloadUrl,
  onExport,
  onOpenLocal,
  aliasDraft,
  onAliasDraftChange,
  onRefreshTranscript,
  correctionDraft,
  onCorrectionDraftChange,
  onSaveCorrections,
  audioUrl,
  audioRef,
  currentTime,
  audioDuration,
  isPlaying,
  playbackRate,
  onSeek,
  onTogglePlay,
  onSkip,
  onCycleRate,
  onTimeUpdate,
  onLoadedMetadata,
  onPlayStateChange,
  searchInputRef,
  aiSummaryConfig,
  summaryBusy,
  progress,
  otherSummaryBusy,
  onGenerateSummary,
  linkedAction,
  savingTodo,
  onToggleAction,
  onSaveJobNotes,
  onOpenEngines,
}: Props) {
  const [tab, setTab] = useState<"transcript" | "summary" | "review" | "json">(linkedAction ? "summary" : "transcript");
  const [summaryTemplate, setSummaryTemplate] = useState("meeting");
  const [notesDraft, setNotesDraft] = useState("");
  const [notesSaving, setNotesSaving] = useState(false);
  const [speakerFilter, setSpeakerFilter] = useState("全部");
  const [transcriptQuery, setTranscriptQuery] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [autoFollow, setAutoFollow] = useState(true);
  const [muted, setMuted] = useState(false);

  const contentRef = useContentChange(tab);
  const activeRowRef = useRef<HTMLElement | null>(null);
  const isMacDesktop = isDesktop && isMacPlatform();
  const exportClick = (event: React.MouseEvent<HTMLAnchorElement>, fmt: string) => {
    setExportOpen(false);
    if (isMacDesktop && selected.kind === "job") {
      event.preventDefault();
      onExport(fmt);
    }
  };

  useEffect(() => {
    setTab(linkedAction ? "summary" : "transcript");
    setSpeakerFilter("全部");
    setTranscriptQuery("");
    setEditingTitle(false);
    setTitleDraft(job?.task_name || "");
  }, [selected.kind, selected.id, linkedAction]);

  const actionsLoaded = !!bundle?.summary;
  useEffect(() => {
    if (!actionsLoaded || !linkedAction || tab !== "summary") return;
    const el = document.getElementById("action-" + linkedAction);
    el?.scrollIntoView({block: "center"});
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el?.animate([{backgroundColor:"var(--accent-soft)"},{backgroundColor:"transparent"}], 1600);
    }
  }, [linkedAction, actionsLoaded, tab]);

  useEffect(() => {
    setNotesDraft(bundle?.notes ?? job?.notes ?? "");
  }, [selected.id, bundle?.notes, job?.notes]);

  useEffect(() => {
    if (bundle?.summary?.template) {
      setSummaryTemplate(bundle.summary.template);
    } else if (aiSummaryConfig?.default_template) {
      setSummaryTemplate(aiSummaryConfig.default_template);
    }
  }, [bundle?.summary?.template, aiSummaryConfig?.default_template]);

  useEffect(() => {
    if (job?.task_name && !editingTitle) {
      setTitleDraft(job.task_name);
    }
  }, [job?.task_name, editingTitle]);

  const status = job?.status || (bundle ? "completed" : "");
  const metadata = bundle?.meeting.metadata || {};
  const reviewItems = bundle?.review?.segments || [];
  const diarization = (metadata.diarization || {}) as Record<string, unknown>;
  const gpt = aiSummaryConfig?.provider === "chatgpt" && aiSummaryConfig.configured ? aiSummaryConfig : null;
  const defaultEffort = gpt?.providers.chatgpt.reasoning_effort ?? "";
  const [effort, setEffort] = useState(defaultEffort);
  useEffect(() => { setEffort(defaultEffort); }, [selected.id, gpt?.chatgpt_client, gpt?.model, defaultEffort]);
  const [think, setThink] = useState(() => localStorage.getItem("echonote.ollama.think") === "true");
  const canAnalyze = selected.kind === "job" && !job?.source_deleted &&
    (bundle?.segments[0]?.timestamp_quality === "chunk" || !!metadata.aligner_model);
  const analysis = useSpeakerAnalysis(canAnalyze ? selected.id : "", onRefreshTranscript);
  const dirty = JSON.stringify(aliasDraft) !== JSON.stringify(bundle?.aliases) ||
    JSON.stringify(correctionDraft) !== JSON.stringify(bundle?.corrections);
  const isLocalOllama = aiSummaryConfig?.provider === "ollama" &&
    /^http:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d+(?:\/v1)?\/?$/i.test(aiSummaryConfig.base_url);
  const [marked, setMarked] = useState<string[]>([]);
  useEffect(() => { setMarked(prev => prev.length ? [] : prev); setSpeakerFilter("全部"); }, [bundle?.segments]);
  const analyzing = canAnalyze && !!analysis.status.running;
  const [newName, setNewName] = useState("");
  useEffect(() => { setNewName(""); setInspectorOpen(false); }, [selected.id]);
  const downloadFormats = job?.collection_id ? ["json", "md"] : ["json", "md", "txt", "srt"];

  const speakers = useMemo(() => {
    if (!bundle) return [];
    return Array.from(
      new Set(bundle.segments.map((s) => s.display_speaker || s.speaker)),
    ).sort();
  }, [bundle]);

  const rawSpeakers = useMemo(() => {
    if (!bundle) return [];
    return Array.from(new Set([...bundle.meeting.segments.map(s => s.speaker),
      ...Object.keys(aliasDraft), ...Object.values(correctionDraft)]))
      .filter(name => name !== "Unknown").sort((a,b) => a.localeCompare(b, "en", {numeric:true}));
  }, [bundle, aliasDraft, correctionDraft]);

  const assign = (ids: string[], value: string) => {
    const next = {...correctionDraft};
    for (const id of ids) {
      if (value) next[id] = value;
      else delete next[id];
    }
    onCorrectionDraftChange(next);
    setMarked([]);
  };
  const addSpeaker = () => {
    let n = 1;
    while (rawSpeakers.includes("Speaker " + n)) n++;
    const id = "Speaker " + n;
    onAliasDraftChange({...aliasDraft, [id]: newName.trim() || "发言人 " + n});
    if (marked.length) assign(marked, id);
    setNewName("");
  };
  const knownSpeakers = speakers.filter(name => name !== "Unknown");

  const filteredSegments = useMemo(() => {
    if (!bundle) return [];
    const q = transcriptQuery.trim().toLowerCase();
    return bundle.segments.filter((segment) => {
      const speaker = segment.display_speaker || segment.speaker;
      const matchesSpeaker = speakerFilter === "全部" || speaker === speakerFilter;
      const matchesQuery = !q || segment.text.toLowerCase().includes(q);
      return matchesSpeaker && matchesQuery;
    });
  }, [bundle, speakerFilter, transcriptQuery]);

  const activeSegmentId = useMemo(() => {
    if (!filteredSegments.length || currentTime <= 0) return null;
    for (let i = filteredSegments.length - 1; i >= 0; i -= 1) {
      const seg = filteredSegments[i];
      if (currentTime >= seg.start && currentTime < seg.end) {
        return seg.id;
      }
    }
    return null;
  }, [filteredSegments, currentTime]);

  useEffect(() => {
    if (autoFollow && isPlaying && activeRowRef.current) {
      activeRowRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [activeSegmentId, autoFollow, isPlaying]);

  // Audio metadata, speaker status and ticks within a segment do not change the rows.
  const transcriptRows = useMemo(() => {
    if (tab !== "transcript") return null;
    return filteredSegments.map((segment) => {
      const id = String(segment.id);
      const inherited = segment.parent_id != null ? correctionDraft[String(segment.parent_id)] : "";
      const speaker = correctionDraft[id] || inherited || segment.speaker;
      const speakerName = aliasDraft[speaker] || speaker;
      const tone = speakerToneIndex(speaker);
      const isCurrent = activeSegmentId === segment.id;

      return (
        <article
          key={String(segment.id)}
          ref={isCurrent ? activeRowRef : undefined}
          className={cn(
            "group relative grid grid-cols-[54px_1fr_28px] items-start gap-3 rounded-[9px] px-3 py-2.5 transition-colors duration-150",
            isCurrent
              ? "bg-[var(--surface-selected)]"
              : "hover:bg-[var(--surface-hover)]",
          )}
        >
          <button
            type="button"
            onClick={() => onSeek(segment.start)}
            title="点击跳转播放"
            className={cn(
              "mt-[3px] inline-flex items-center gap-1.5 text-left font-mono text-[11.5px] tabular-nums transition-colors cursor-pointer",
              isCurrent
                ? "font-semibold text-[var(--accent)]"
                : "text-[var(--ink-tertiary)] hover:text-[var(--accent)]",
            )}
          >
            {isCurrent && (
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] shrink-0" />
            )}
            <span>{formatTime(segment.start)}</span>
          </button>

          <div className="min-w-0">
            {inspectorOpen && selected.kind === "job" && !analyzing ? (
              <div className="flex items-center gap-2 mb-1">
                <input type="checkbox" checked={marked.includes(id)} aria-label={"选中 " + formatTime(segment.start)}
                  onChange={e => setMarked(e.target.checked ? [...marked,id] : marked.filter(x => x !== id))} />
                <select value={correctionDraft[id] || ""} aria-label={"发言人 " + formatTime(segment.start)}
                  className="h-6 rounded-md border border-[var(--hairline)] bg-[var(--surface-elevated)] px-1.5 text-xs"
                  onChange={e => assign([id], e.target.value)}>
                  <option value="">默认 · {aliasDraft[inherited || segment.speaker] || (segment.speaker === "Unknown" ? "未标记" : segment.speaker)}</option>
                  {rawSpeakers.map(x => <option key={x} value={x}>{aliasDraft[x] || x}</option>)}
                  <option value="Unknown">未标记</option>
                </select>
              </div>
            ) : speaker !== "Unknown" ? (
              <div className="mb-1 text-[12px] font-semibold"
                style={{color: tone >= 0 ? SPEAKER_COLORS[tone] : "var(--ink-secondary)"}}>
                {speakerName}
              </div>
            ) : selected.kind === "job" && !analyzing && (
              <button type="button" className="mb-1 text-xs text-[var(--ink-secondary)] hover:text-[var(--accent)]"
                onClick={() => {setInspectorOpen(true); setMarked([id]);}}>＋ 标记发言人</button>
            )}
            <p className="selectable-text m-0 text-[14.5px] leading-[1.78] text-[var(--ink-primary)] whitespace-pre-wrap break-words">
              {highlightMatch(segment.text, transcriptQuery)}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onCopyText(segment.text, "已复制该段文字")}
            title="复制此段"
            aria-label="复制此段"
            className="mt-0.5 flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--ink-tertiary)] opacity-0 hover:bg-[var(--surface-active)] hover:text-[var(--ink-primary)] group-hover:opacity-100 focus:opacity-100 transition-opacity duration-120 cursor-pointer"
          >
            <Copy size={12} />
          </button>
        </article>
      );
    });
  }, [
    tab, filteredSegments, activeSegmentId, inspectorOpen, selected.kind, analyzing, marked,
    correctionDraft, aliasDraft, rawSpeakers, transcriptQuery, onSeek, onCopyText, onCorrectionDraftChange,
  ]);

  const displayTitle =
    job?.task_name ||
    job?.audio_filename ||
    String(metadata.source_file || selected.id).split("/").pop() ||
    "未命名文稿";

  const totalDuration = audioDuration || Number(metadata.duration_seconds || 0);

  const commitTitle = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) return;
    const ok = await onSaveTaskName(trimmed);
    if (ok) setEditingTitle(false);
  };

  const toggleMute = () => {
    if (!audioRef.current) return;
    const next = !muted;
    audioRef.current.muted = next;
    setMuted(next);
  };

  return (
    <main className="relative flex h-full flex-1 min-w-0 flex-col bg-[var(--surface-canvas)]">
      {/* Unified Sticky Translucent macOS Toolbar */}
      <header
        onMouseDown={startMainWindowDrag}
        onDoubleClick={toggleMainWindowMaximize}
        className={cn(
          "mac-vibrancy sticky top-0 z-20 flex h-[48px] shrink-0 items-center justify-between gap-3 border-b border-[var(--hairline)] px-4",
          sidebarCollapsed && isMacDesktop && "pl-[82px]",
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {sidebarCollapsed && (
            <MacTooltip content="展开侧栏" shortcut="⌘\">
              <Button variant="ghost" size="icon" onClick={onExpandSidebar} aria-label="展开侧栏">
                <PanelLeftOpen size={15} />
              </Button>
            </MacTooltip>
          )}

          <div className="min-w-0 flex-1">
            {editingTitle && selected.kind === "job" ? (
              <div className="flex items-center gap-1.5">
                <input
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void commitTitle();
                    if (e.key === "Escape") setEditingTitle(false);
                  }}
                  disabled={busy}
                  className="h-7 w-[min(360px,100%)] rounded-[6px] bg-[var(--surface-subtle)] border border-[var(--accent)] px-2 text-[14px] font-semibold text-[var(--ink-primary)] focus:outline-none"
                />
                <Button
                  variant="primary"
                  size="icon-sm"
                  onClick={() => void commitTitle()}
                  disabled={busy || !titleDraft.trim()}
                  aria-label="确认重命名"
                >
                  <Check size={13} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setEditingTitle(false)}
                  aria-label="取消重命名"
                >
                  <X size={13} />
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-1 min-w-0">
                <h1 className="truncate text-[13.5px] font-semibold leading-[1.25] tracking-[-0.015em] text-[var(--ink-primary)]">
                  {displayTitle}
                </h1>
                {selected.kind === "job" && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => {
                      setTitleDraft(job?.task_name || job?.audio_filename || "");
                      setEditingTitle(true);
                    }}
                    title="重命名"
                    aria-label="重命名"
                    className="h-5 w-5 opacity-50 hover:opacity-100"
                  >
                    <Edit3 size={11.5} />
                  </Button>
                )}
              </div>
            )}

            <div className="mt-[1px] flex flex-wrap items-center gap-x-1.5 gap-y-0 text-[11px] leading-[1.25] text-[var(--ink-tertiary)] tabular-nums">
              <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-secondary)]">
                <StatusDot status={status} />
                {statusText(status)}
              </span>
              <span>·</span>
              <span>{formatTime(totalDuration)}</span>
              <span>·</span>
              <span>{bundle?.segments.length || 0} 段</span>
              {knownSpeakers.length > 0 && (
                <>
                  <span>·</span>
                  <span>{knownSpeakers.length} 位发言人</span>
                </>
              )}
              {selected.kind === "job" && job && !job.collection_id && (
                <>
                  <span>·</span>
                  <select
                    value={job.project_id || ""}
                    onChange={(e) => onAssignProject(e.target.value)}
                    disabled={busy}
                    aria-label="所属文件夹"
                    className="h-[18px] rounded-[4px] bg-transparent pr-1 text-[11.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] focus:outline-none cursor-pointer"
                  >
                    <option value="">未归类</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right Toolbar Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {selected.kind === "job" && status !== "running" && (
            <div className="flex items-center gap-1.5 rounded-[7px] bg-[var(--surface-subtle)]/70 p-0.5 pl-2">
              <label
                className="flex items-center gap-1 text-[11.5px] text-[var(--ink-secondary)] cursor-pointer select-none"
                title="复用已完成阶段缓存"
              >
                <input
                  type="checkbox"
                  checked={resume}
                  onChange={(e) => onResumeChange(e.target.checked)}
                  className="h-3 w-3 rounded-[3px] accent-[var(--accent)]"
                />
                <span>缓存</span>
              </label>
              <Button
                variant={status === "completed" ? "secondary" : "primary"}
                size="xs"
                onClick={onStartJob}
                disabled={busy}
              >
                <RefreshCw size={11.5} />
                {status === "uploaded" ? "开始转写" : "重跑"}
              </Button>
            </div>
          )}

          <MacTooltip content="复制完整文稿" shortcut="⌘⇧C">
            <Button
              variant="secondary"
              size="sm"
              disabled={!bundle?.segments.length}
              onClick={() =>
                bundle &&
                onCopyText(
                  bundle.segments.map((s) => s.text).join("\n"),
                  "已复制完整文稿",
                )
              }
            >
              <Copy size={12.5} /> 复制
            </Button>
          </MacTooltip>

          {/* Radix Export Popover (Origin-aware, never clipped) */}
          <MacPopover open={exportOpen} onOpenChange={setExportOpen}>
            <MacPopoverTrigger asChild>
              <Button variant="secondary" size="sm" aria-expanded={exportOpen}>
                <Download size={12.5} /> 导出 <ChevronDown size={11} className="opacity-65" />
              </Button>
            </MacPopoverTrigger>
            <MacPopoverContent className="w-[216px]">
              <div className="px-2 py-1 text-[11px] font-semibold text-[var(--ink-tertiary)]">
                导出格式
              </div>
              <div className="grid grid-cols-2 gap-1 p-1">
                {downloadFormats.map((fmt) => (
                  <a
                    key={fmt}
                    href={downloadUrl(fmt)}
                    download
                    onClick={(event) => exportClick(event, fmt)}
                    className="flex h-7 items-center justify-center rounded-[6px] bg-[var(--surface-subtle)] text-[11.5px] font-semibold tracking-wide text-[var(--ink-primary)] hover:bg-[var(--accent)] hover:text-white transition-colors duration-120"
                  >
                    {fmt.toUpperCase()}
                  </a>
                ))}
              </div>
              {selected.kind === "job" && bundle?.summary && (
                <a
                  href={downloadUrl("summary")}
                  download
                  onClick={(event) => exportClick(event, "summary")}
                  className="mt-1 flex w-full items-center justify-between rounded-[6px] px-2 py-1.5 text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles size={12} /> AI 会议纪要
                  </span>
                  <span className="font-mono text-[10.5px] opacity-80">.MD</span>
                </a>
              )}
              <div className="my-1 h-px bg-[var(--hairline)]" />
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onOpenLocal("md");
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[12.5px] text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <FileText size={13} className="text-[var(--ink-secondary)]" />
                打开本地 Markdown
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportOpen(false);
                  onOpenLocal("folder");
                }}
                className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-[12.5px] text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <FolderOpen size={13} className="text-[var(--ink-secondary)]" />
                在访达中显示
              </button>
            </MacPopoverContent>
          </MacPopover>

          {selected.kind === "job" && !!bundle?.segments.length && (
            <MacTooltip content="区分发言人、命名与校对">
              <Button
                variant={inspectorOpen ? "primary" : "ghost"}
                size="icon"
                onClick={() => { setTab("transcript"); setInspectorOpen((v) => !v); }}
                aria-pressed={inspectorOpen}
                aria-label="发言人校对"
              >
                <Users size={14} />
              </Button>
            </MacTooltip>
          )}
        </div>
      </header>

      {/* Inline Job Error Banner */}
      {job?.error && (
        <div className="flex items-center justify-between gap-3 border-b border-[var(--danger)]/20 bg-[var(--danger-soft)] px-4 py-2 text-[12.5px] text-[var(--danger)]">
          <span className="truncate">{job.error}</span>
          {selected.kind === "job" && (
            <Button variant="secondary" size="xs" onClick={onStartJob}>
              <RotateCcw size={11.5} /> 重试
            </Button>
          )}
        </div>
      )}

      {/* Pipeline Stage Progress Strip */}
      {job && status === "running" && <PipelineRail stages={job.stages} />}

      {/* Reader Sub-Toolbar: Segmented Tabs + Speaker Filter + Find-in-Text */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--hairline)] px-4 py-2 bg-[var(--surface-canvas)]">
        <Segments value={tab} label="文稿视图"
          className="inline-flex rounded-[7px] bg-[var(--surface-subtle)] p-[2px]"
          role="tablist"
        >
          <TabPill active={tab === "transcript"} onClick={() => setTab("transcript")}>
            文稿
          </TabPill>
          {selected.kind === "job" && (
            <TabPill active={tab === "summary"} onClick={() => setTab("summary")}>
              <span className="inline-flex items-center gap-1">
                <Sparkles size={11.5} className="opacity-75" />
                <span>AI 纪要</span>
                {bundle?.summary && (
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--ok)]" aria-hidden="true" />
                )}
              </span>
            </TabPill>
          )}
          {reviewItems.length > 0 && (
            <TabPill active={tab === "review"} onClick={() => setTab("review")}>
              待复核{" "}
              <span className="ml-1 rounded-full bg-[var(--warn-soft)] px-1.5 text-[10.5px] text-[var(--warn)] tabular-nums">
                {reviewItems.length}
              </span>
            </TabPill>
          )}
          <TabPill active={tab === "json"} onClick={() => setTab("json")}>
            JSON
          </TabPill>
        </Segments>

        {tab === "transcript" && (
          <div className="flex flex-wrap items-center gap-2">
            {speakers.length > 1 && (
              <div className="flex items-center gap-1 overflow-x-auto max-w-[340px]">
                <button
                  type="button"
                  onClick={() => setSpeakerFilter("全部")}
                  className={cn(
                    "h-6 rounded-full px-2.5 text-[11.5px] font-medium transition-colors duration-120 cursor-pointer shrink-0",
                    speakerFilter === "全部"
                      ? "bg-[var(--ink-primary)] text-[var(--surface-canvas)]"
                      : "bg-[var(--surface-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                  )}
                >
                  全部
                </button>
                {speakers.map((spk) => {
                  const tone = speakerToneIndex(spk);
                  const active = speakerFilter === spk;
                  return (
                    <button
                      key={spk}
                      type="button"
                      onClick={() => setSpeakerFilter(active ? "全部" : spk)}
                      className={cn(
                        "inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium transition-colors duration-120 cursor-pointer shrink-0",
                        active
                          ? "bg-[var(--surface-selected)] text-[var(--accent)] ring-1 ring-[var(--accent)]/40"
                          : "bg-[var(--surface-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
                      )}
                    >
                      <span
                        className="h-1.5 w-1.5 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            tone >= 0 ? SPEAKER_COLORS[tone] : "var(--ink-tertiary)",
                        }}
                      />
                      <span>{spk === "Unknown" ? "未标记" : spk}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <MacTooltip content={autoFollow ? "已开启自动跟随播放" : "开启自动跟随播放"}>
              <Button
                variant={autoFollow ? "secondary" : "ghost"}
                size="icon-sm"
                onClick={() => setAutoFollow((v) => !v)}
                aria-pressed={autoFollow}
                aria-label="跟随播放"
                className={autoFollow ? "text-[var(--accent)]" : ""}
              >
                <LocateFixed size={12.5} />
              </Button>
            </MacTooltip>

            <label className="relative flex items-center">
              <Search
                size={12}
                className="pointer-events-none absolute left-2 text-[var(--ink-tertiary)]"
              />
              <input
                ref={searchInputRef}
                value={transcriptQuery}
                onChange={(e) => setTranscriptQuery(e.target.value)}
                placeholder="文中查找 (⌘F)"
                className="h-6 w-[156px] rounded-[6px] bg-[var(--surface-subtle)] pl-6 pr-6 text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:w-[200px] focus:bg-[var(--surface-canvas)] focus:ring-1 focus:ring-[var(--accent)] focus:outline-none transition-[width,background-color] duration-150"
              />
              {transcriptQuery && (
                <button
                  type="button"
                  onClick={() => setTranscriptQuery("")}
                  aria-label="清除搜索"
                  className="absolute right-1.5 text-[var(--ink-tertiary)] hover:text-[var(--ink-primary)] cursor-pointer"
                >
                  <X size={11} />
                </button>
              )}
            </label>
          </div>
        )}
      </div>

      {/* Main Content Split: Editorial Manuscript + Optional Slide-Over Speaker Inspector */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div ref={contentRef} className="flex-1 overflow-y-auto px-6 pt-5 pb-28">
          {tab === "transcript" && (
            <div className="mx-auto max-w-[68ch] space-y-1">
              {transcriptQuery.trim() && (
                <div className="mb-3 text-[11.5px] text-[var(--ink-tertiary)] tabular-nums">
                  找到 {filteredSegments.length} 条匹配段落
                </div>
              )}

              {transcriptRows}

              {filteredSegments.length === 0 && (
                <div className="flex flex-col items-center justify-center gap-2 py-20 text-center">
                  <p className="text-[13px] text-[var(--ink-tertiary)]">
                    {status === "uploaded"
                      ? "音频已就绪，点击右上角「开始转写」启动识别"
                      : status === "running"
                        ? "正在识别语音，完成后自动展示文稿…"
                        : "暂无匹配段落"}
                  </p>
                </div>
              )}

              {job?.logs && job.logs.length > 0 && (
                <details className="mt-8 rounded-[9px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/50 px-3.5 py-2.5">
                  <summary className="flex items-center gap-2 text-[12px] font-medium text-[var(--ink-secondary)] cursor-pointer select-none">
                    <Terminal size={12.5} />
                    <span>运行日志 ({job.logs.length})</span>
                  </summary>
                  <pre className="selectable-text mt-2.5 max-h-[240px] overflow-auto rounded-[6px] bg-[var(--surface-canvas)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--ink-secondary)]">
                    {job.logs.slice(-80).join("\n")}
                  </pre>
                </details>
              )}
            </div>
          )}

          {tab === "review" && (
            <div className="mx-auto max-w-[68ch] space-y-2">
              {reviewItems.map((item, idx) => (
                <button
                  key={`${item.timestamp[0]}-${idx}`}
                  type="button"
                  onClick={() => onSeek(item.timestamp[0])}
                  className="flex w-full items-start gap-3 rounded-[9px] border border-[var(--hairline)] bg-[var(--surface-canvas)] p-3.5 text-left hover:bg-[var(--surface-hover)] transition-colors duration-120 cursor-pointer"
                >
                  <span className="mt-0.5 font-mono text-[11.5px] text-[var(--accent)] tabular-nums shrink-0">
                    {formatTime(item.timestamp[0])}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[12px] font-semibold text-[var(--ink-primary)]">
                        {item.speaker}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--ink-tertiary)] tabular-nums">
                        置信度 {Number(item.confidence || 0).toFixed(2)}
                      </span>
                      {item.reasons.map((r) => (
                        <span
                          key={r}
                          className="rounded-full bg-[var(--warn-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--warn)]"
                        >
                          {r}
                        </span>
                      ))}
                    </div>
                    <p className="m-0 text-[13.5px] leading-relaxed text-[var(--ink-primary)]">
                      {item.text}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}

          {tab === "summary" && selected.kind === "job" && (
            <div className="mx-auto max-w-[740px] space-y-5">
              {/* Editable Pre-Meeting Agenda & Session Notes */}
              <section className="overflow-hidden rounded-[12px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/50">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--hairline)] px-4 py-2">
                  <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ink-secondary)]">
                    <FileText size={12.5} className="opacity-75" />
                    <span>会前议程 / 随手笔记</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[var(--ink-tertiary)]">
                      生成纪要时自动纳入上下文
                    </span>
                    {notesDraft.trim() !== (bundle?.notes ?? job?.notes ?? "").trim() && (
                      <Button
                        variant="secondary"
                        size="xs"
                        disabled={notesSaving}
                        onClick={() => {
                          setNotesSaving(true);
                          void onSaveJobNotes(notesDraft).finally(() => setNotesSaving(false));
                        }}
                      >
                        {notesSaving ? "保存中…" : "保存笔记"}
                      </Button>
                    )}
                  </div>
                </div>
                <textarea
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  rows={2}
                  placeholder="补充议题背景、人名或关注重点，生成 AI 纪要时将自动参考…"
                  className="w-full resize-y min-h-[64px] bg-transparent px-4 py-2.5 text-[12.5px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:outline-none"
                />
              </section>

              {gpt && <GPTControls key={gpt.chatgpt_client} client={gpt.chatgpt_client} model={gpt.model} effort={effort}
                setEffort={setEffort} disabled={summaryBusy}/>}
              {/* Summary Action Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={summaryTemplate}
                    onChange={(e) => setSummaryTemplate(e.target.value)}
                    disabled={summaryBusy}
                    aria-label="纪要模板"
                    className="h-8 rounded-[7px] bg-[var(--surface-elevated)] border border-[var(--hairline-strong)] px-2.5 text-[12.5px] text-[var(--ink-primary)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    {(
                      aiSummaryConfig?.templates || [
                        { id: "meeting", label: "标准会议纪要" },
                        { id: "interview", label: "访谈与交流总结" },
                        { id: "lecture", label: "课程与播客笔记" },
                        { id: "brief", label: "精简要点速览" },
                      ]
                    ).map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.label}
                      </option>
                    ))}
                  </select>
                  {isLocalOllama && <label className="flex items-center gap-1.5 text-xs text-[var(--ink-secondary)]"
                    title="仅适用于支持思考的 Ollama 模型。关闭可缩短等待时间。">
                    <input type="checkbox" role="switch" className="accent-[var(--accent)]" checked={think} disabled={summaryBusy}
                      onChange={e => {setThink(e.target.checked); localStorage.setItem("echonote.ollama.think", String(e.target.checked));}} />
                    深度思考
                  </label>}
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={summaryBusy || otherSummaryBusy || !bundle?.segments.length}
                    onClick={() => void onGenerateSummary(summaryTemplate, notesDraft, think, gpt ? effort : undefined)}
                  >
                    <Sparkles size={12.5} />
                    {summaryBusy
                      ? "正在提炼纪要…"
                      : bundle?.summary
                        ? "重新生成纪要"
                        : "生成 AI 纪要"}
                  </Button>
                </div>

                {bundle?.summary && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onCopyText(bundle.summary!.markdown, "已复制 Markdown 纪要")}
                    >
                      <Copy size={12.5} /> 复制纪要
                    </Button>
                    <a
                      href={downloadUrl("summary")}
                      download
                      onClick={(event) => exportClick(event, "summary")}
                      className="inline-flex h-7 items-center gap-1.5 rounded-[7px] bg-[var(--surface-elevated)] border border-[var(--hairline)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] shadow-[var(--shadow-xs)]"
                    >
                      <Download size={12.5} /> 导出 .md
                    </a>
                  </div>
                )}
              </div>

              {otherSummaryBusy && <p className="text-xs">另一篇纪要正在生成，请稍候。</p>}
              {progress && <div role="status" className="flex flex-wrap gap-2 text-xs tabular-nums text-[var(--ink-secondary)]">
                <span>{progress.stage} {progress.phase}</span>
                <span>{progress.elapsed.toFixed(1)} 秒</span>
                {!!progress.count && <span>{!progress.exact && "约 "}{progress.count} {progress.exact ? "tokens" : "输出块"}</span>}
                {!!progress.speed && <span className="font-medium text-[var(--accent)]">{!progress.exact && "约 "}{progress.speed.toFixed(1)} {progress.exact ? "token/s" : "块/s"}</span>}
              </div>}
              {!summaryBusy && bundle?.summary?.provider === "chatgpt" && "usage" in bundle.summary && (
                <GPTMeter label={"本篇纪要 · " + bundle.summary.model} usage={bundle.summary.usage}
                  effort={bundle.summary.reasoning_effort}/>
              )}
              {/* Summary Body */}
              {summaryBusy && progress?.preview ? (
                <div className="whitespace-pre-wrap break-words text-[14px] leading-relaxed rounded-xl bg-[var(--surface-sidebar)] p-4">
                  {progress.preview.slice(-1800).replace(/"(overview|key_points|decisions|action_items|topics|title|summary|timestamp|task|owner|deadline)"\s*:/g,
                    (_, key: string) => "\n" + (previewLabels[key] || key) + "　").replace(/[{}[\]"]/g, "").trim()}
                </div>
              ) : summaryBusy ? (
                <div className="rounded-[12px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/40 p-6 space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--ink-primary)]">
                    <RefreshCw size={13.5} className="animate-spin text-[var(--accent)]" />
                    <span>{progress?.phase === "正在思考" ? "模型正在思考，完成后将逐步显示正文…" : "正在分析逐字稿与笔记，提炼摘要、决策与待办事项…"}</span>
                  </div>
                  <div className="h-3 w-4/5 rounded bg-[var(--surface-subtle)] animate-pulse" />
                  <div className="h-3 w-3/5 rounded bg-[var(--surface-subtle)] animate-pulse" />
                </div>
              ) : bundle?.summary ? (
                <div className="space-y-5">
                  {/* Overview */}
                  {bundle.summary.overview && (
                    <section className="space-y-2 rounded-[12px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/45 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-[12px] font-semibold text-[var(--ink-secondary)]">
                          摘要概览
                        </h2>
                        <span className="font-mono text-[10.5px] text-[var(--ink-tertiary)]">
                          {bundle.summary.model}
                        </span>
                      </div>
                      <p className="selectable-text whitespace-pre-wrap text-[14px] leading-[1.75] text-[var(--ink-primary)]">
                        {bundle.summary.overview}
                      </p>
                    </section>
                  )}

                  {/* Interactive Action Items */}
                  {bundle.summary.action_items.length > 0 && (
                    <section className="space-y-2">
                      <div className="flex items-center justify-between px-0.5">
                        <h2 className="text-[12px] font-semibold text-[var(--ink-secondary)]">
                          会议行动项
                        </h2>
                        <span className="text-[11px] text-[var(--ink-tertiary)] tabular-nums">
                          已完成 {bundle.summary.action_items.filter((a) => a.done).length} /{" "}
                          {bundle.summary.action_items.length}
                        </span>
                      </div>
                      <div className="divide-y divide-[var(--hairline)] overflow-hidden rounded-[12px] border border-[var(--hairline)] bg-[var(--surface-canvas)]">
                        {bundle.summary.action_items.map((item) => (
                          <div key={item.id} id={"action-" + item.id} className="flex items-center gap-2 pr-3 hover:bg-[var(--surface-hover)]">
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={item.done}
                              aria-label={item.task}
                              disabled={savingTodo}
                              onClick={() => void onToggleAction(item)}
                              className="flex min-w-0 flex-1 items-start gap-2.5 pl-4 py-3 text-left break-words transition-colors cursor-pointer"
                            >
                              {item.done ? (
                                <CheckCircle2
                                  size={15}
                                  className="mt-[3px] shrink-0 text-[var(--ok)]"
                                />
                              ) : (
                                <Circle
                                  size={15}
                                  className="mt-[3px] shrink-0 text-[var(--ink-tertiary)]"
                                />
                              )}
                              <div className="min-w-0 flex-1 space-y-1">
                                <div
                                  className={cn(
                                    "text-[13.5px] leading-snug",
                                    item.done
                                      ? "line-through text-[var(--ink-tertiary)]"
                                      : "text-[var(--ink-primary)] font-medium",
                                  )}
                                >
                                  {item.task}
                                </div>
                                {(item.owner || item.deadline) && (
                                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                    {item.owner && (
                                      <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[var(--ink-secondary)]">
                                        负责人：{item.owner}
                                      </span>
                                    )}
                                    {item.deadline && (
                                      <span className="rounded bg-[var(--warn-soft)] px-1.5 py-0.5 text-[var(--warn)]">
                                        截止：{item.deadline}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            </button>
                            {(item.todo_state === "accepted" || !item.done) && (
                              <Button size="xs" variant={item.todo_state === "accepted" ? "ghost" : "secondary"}
                                disabled={savingTodo}
                                title={item.todo_state === "accepted" ? "移回待确认，保留原纪要" : "加入我的待办，保留原截止日期"}
                                onClick={() => void onToggleAction(item, item.todo_state !== "accepted")}>
                                {item.todo_state === "accepted" ? "移出待办" : "加入待办"}
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Decisions */}
                  {bundle.summary.decisions.length > 0 && (
                    <section className="space-y-2">
                      <h2 className="px-0.5 text-[12px] font-semibold text-[var(--ink-secondary)]">
                        关键决策与结论
                      </h2>
                      <ul className="space-y-1.5 rounded-[12px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/40 px-4 py-3.5 text-[13.5px] leading-[1.7] text-[var(--ink-primary)] list-disc pl-8 selectable-text">
                        {bundle.summary.decisions.map((d, idx) => (
                          <li key={idx}>{d}</li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* Key Points */}
                  {bundle.summary.key_points.length > 0 && (
                    <section className="space-y-2">
                      <h2 className="px-0.5 text-[12px] font-semibold text-[var(--ink-secondary)]">
                        核心要点
                      </h2>
                      <ul className="space-y-1.5 rounded-[12px] border border-[var(--hairline)] bg-[var(--surface-canvas)] px-4 py-3.5 text-[13.5px] leading-[1.7] text-[var(--ink-primary)] list-disc pl-8 selectable-text">
                        {bundle.summary.key_points.map((kp, idx) => (
                          <li key={idx}>{kp}</li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* Topics Timeline with Clickable Seek */}
                  {bundle.summary.topics.length > 0 && (
                    <section className="space-y-2">
                      <h2 className="px-0.5 text-[12px] font-semibold text-[var(--ink-secondary)]">
                        议题脉络
                      </h2>
                      <div className="divide-y divide-[var(--hairline)] overflow-hidden rounded-[12px] border border-[var(--hairline)] bg-[var(--surface-canvas)]">
                        {bundle.summary.topics.map((tp, idx) => {
                          const sec = tp.timestamp ? parseTimestampSeconds(tp.timestamp) : null;
                          return (
                            <div key={idx} className="px-4 py-3 space-y-1">
                              <div className="flex items-center gap-2">
                                {tp.timestamp &&
                                  (sec !== null ? (
                                    <button
                                      type="button"
                                      onClick={() => onSeek(sec)}
                                      title="点击跳转播放"
                                      className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--accent)] tabular-nums hover:underline cursor-pointer"
                                    >
                                      {tp.timestamp}
                                    </button>
                                  ) : (
                                    <span className="font-mono text-[11px] text-[var(--ink-tertiary)] tabular-nums">
                                      {tp.timestamp}
                                    </span>
                                  ))}
                                <h3 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                                  {tp.title}
                                </h3>
                              </div>
                              {tp.summary && (
                                <p className="selectable-text text-[13px] leading-[1.7] text-[var(--ink-secondary)]">
                                  {tp.summary}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-3 rounded-[14px] border border-dashed border-[var(--hairline-strong)] bg-[var(--surface-sidebar)]/35 px-6 py-12 text-center">
                  <Sparkles size={22} className="text-[var(--ink-tertiary)]" />
                  <div className="space-y-1">
                    <div className="text-[14px] font-semibold text-[var(--ink-primary)]">
                      {aiSummaryConfig && !aiSummaryConfig.configured
                        ? "先配置一个 AI 纪要模型"
                        : "一键提炼会议纪要与待办事项"}
                    </div>
                    <p className="max-w-[420px] text-[12.5px] text-[var(--ink-secondary)]">
                      {aiSummaryConfig && !aiSummaryConfig.configured
                        ? "支持 ChatGPT 登录、Ollama 本地模型、OpenAI API、DeepSeek、通义千问和自定义接口。"
                        : "结合转写文稿与上方会前笔记，自动生成结构化摘要、关键决策、可勾选待办清单与时间脉络。"}
                    </p>
                  </div>
                  {aiSummaryConfig && !aiSummaryConfig.configured ? (
                    <Button variant="primary" size="sm" onClick={onOpenEngines}>
                      前往配置 AI 模型
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={otherSummaryBusy || !bundle?.segments.length}
                      onClick={() => void onGenerateSummary(summaryTemplate, notesDraft, think, gpt ? effort : undefined)}
                    >
                      <Sparkles size={12.5} /> 立即生成 AI 纪要
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === "json" && (
            <pre className="selectable-text mx-auto max-w-[82ch] overflow-x-auto rounded-[10px] border border-[var(--hairline)] bg-[var(--surface-sidebar)]/60 p-4 font-mono text-[12px] leading-relaxed text-[var(--ink-secondary)]">
              {JSON.stringify(bundle?.meeting || {}, null, 2)}
            </pre>
          )}
        </div>

        {/* Slide-Over Speaker Inspector Drawer */}
        {selected.kind === "job" && bundle && inspectorOpen && (
          <aside
            className="mac-drawer-enter flex w-[288px] shrink-0 flex-col border-l border-[var(--hairline)] bg-[var(--surface-sidebar)]/70"
            aria-label="发言人校对"
          >
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--hairline)] px-3.5">
              <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--ink-primary)]">
                <SlidersHorizontal size={13} /> 发言人校对
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setInspectorOpen(false)}
                aria-label="关闭校对面板"
              >
                <X size={13} />
              </Button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-5">
              {canAnalyze && <SpeakerAnalysis key={selected.id} analysis={analysis} dirty={dirty}
                done={diarization.status === "completed"} />}
              <fieldset disabled={analyzing || busy} className="space-y-2.5 disabled:opacity-50">
                <div className="text-xs font-medium">手动标记 · 已选 {marked.length} 段</div>
                <div className="flex gap-2">
                  <input className="min-w-0 flex-1 h-7 rounded-md px-2 text-xs bg-[var(--surface-canvas)] border border-[var(--hairline)]"
                    placeholder="新发言人姓名" aria-label="新发言人姓名" value={newName}
                    onChange={e => setNewName(e.target.value)}
                    onKeyDown={e => {if(e.key === "Enter" && !e.nativeEvent.isComposing) addSpeaker();}} />
                  <Button variant="secondary" size="sm" onClick={addSpeaker}>{marked.length ? "添加并标记" : "添加"}</Button>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <button className="text-[var(--accent)]" onClick={() => setMarked(marked.length ? [] : filteredSegments.map(s => String(s.id)))}>
                    {marked.length ? "清空选择" : "全选当前结果"}
                  </button>
                  {marked.length > 0 && <select className="flex-1 h-7 min-w-0 rounded-md bg-[var(--surface-canvas)]"
                    aria-label="批量标记" value="" onChange={e => assign(marked, e.target.value === "auto" ? "" : e.target.value)}>
                    <option value="" disabled>批量标记为…</option>
                    {rawSpeakers.map(x => <option key={x} value={x}>{aliasDraft[x] || x}</option>)}
                    <option value="Unknown">未标记</option>
                    <option value="auto">恢复默认</option>
                  </select>}
                </div>
                <div className="space-y-2">
                  {rawSpeakers.map((spk) => (
                    <label key={spk} className="flex items-center gap-2">
                      <span className="w-[84px] truncate font-mono text-[11.5px] text-[var(--ink-secondary)] shrink-0">
                        {spk}
                      </span>
                      <input
                        value={aliasDraft[spk] || ""}
                        placeholder="输入姓名"
                        disabled={selected.kind !== "job"}
                        onChange={(e) =>
                          onAliasDraftChange({ ...aliasDraft, [spk]: e.target.value })
                        }
                        className="h-7 flex-1 min-w-0 rounded-[6px] bg-[var(--surface-canvas)] border border-[var(--hairline)] px-2 text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
            <div className="p-3 pb-20 border-t border-[var(--hairline)]">
              <Button variant="primary" size="sm" className="w-full" onClick={onSaveCorrections}
                disabled={!dirty || busy || analyzing}>保存发言人标记</Button>
            </div>
          </aside>
        )}
      </div>

      {/* Floating Translucent macOS Audio Transport Dock */}
      {!job?.source_deleted && (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-5">
          <footer className="mac-vibrancy-strong pointer-events-auto flex h-[50px] w-full max-w-[680px] items-center gap-3 rounded-full border border-[var(--hairline)] px-3.5 shadow-[var(--shadow-dock)]">
            <audio
              ref={audioRef}
              preload="metadata"
              src={audioUrl}
              onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => {
                e.currentTarget.playbackRate = playbackRate;
                onLoadedMetadata(e.currentTarget.duration || 0);
              }}
              onPlay={() => onPlayStateChange(true)}
              onPause={() => onPlayStateChange(false)}
              onEnded={() => onPlayStateChange(false)}
            />

            <div className="flex items-center gap-1 shrink-0">
              <MacTooltip content="后退 10 秒" side="top">
                <Button
                  variant="ghost"
                  size="icon"
                  className="rounded-full"
                  onClick={() => onSkip(-10)}
                  aria-label="后退 10 秒"
                >
                  <SkipBack size={13.5} />
                </Button>
              </MacTooltip>

              <MacTooltip content={isPlaying ? "暂停" : "播放"} shortcut="Space" side="top">
                <button
                  type="button"
                  onClick={onTogglePlay}
                  aria-label={isPlaying ? "暂停" : "播放"}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--ink-primary)] text-[var(--surface-canvas)] active:scale-[0.94] transition-transform duration-120 cursor-pointer"
                >
                  {isPlaying ? <Pause size={13.5} /> : <Play size={13.5} className="translate-x-[0.5px]" />}
                </button>
              </MacTooltip>

              <MacTooltip content="前进 10 秒" side="top">
                <Button
                  variant="ghost"
                  size="icon"
                  className="rounded-full"
                  onClick={() => onSkip(10)}
                  aria-label="前进 10 秒"
                >
                  <SkipForward size={13.5} />
                </Button>
              </MacTooltip>
            </div>

            <span className="w-[42px] text-right font-mono text-[11.5px] text-[var(--ink-secondary)] tabular-nums shrink-0">
              {formatTime(currentTime)}
            </span>

            <div className="flex-1 min-w-[80px]">
              <MacSlider
                value={currentTime}
                max={totalDuration || 100}
                step={0.1}
                onValueChange={onSeek}
                ariaLabel="播放进度"
              />
            </div>

            <span className="w-[42px] font-mono text-[11.5px] text-[var(--ink-tertiary)] tabular-nums shrink-0">
              {formatTime(totalDuration)}
            </span>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onCycleRate}
                title="切换播放倍速"
                className="h-6 min-w-[38px] rounded-full bg-[var(--surface-subtle)] px-2 font-mono text-[11px] font-semibold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] active:scale-[0.96] transition-[color,transform] duration-120 tabular-nums cursor-pointer"
              >
                {playbackRate}×
              </button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="rounded-full"
                onClick={toggleMute}
                aria-label={muted ? "取消静音" : "静音"}
              >
                {muted ? <VolumeX size={13.5} /> : <Volume2 size={13.5} />}
              </Button>
            </div>
          </footer>
        </div>
      )}
    </main>
  );
}

function TabPill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-6 items-center rounded-[5px] px-2.5 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-120 cursor-pointer",
        active
          ? "text-[var(--ink-primary)]"
          : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]",
      )}
    >
      {children}
    </button>
  );
}

function PipelineRail({ stages }: { stages: Record<string, Stage> }) {
  const values = Object.values(stages);
  return (
    <div
      className="grid grid-cols-2 gap-3 border-b border-[var(--hairline)] bg-[var(--surface-sidebar)]/50 px-4 py-2.5 sm:grid-cols-4"
      role="status"
      aria-label="转写处理进度"
    >
      {values.map((stage) => {
        const skipped = stage.message.includes("未启用");
        const pct = skipped
          ? 0
          : Math.round(
              Math.max(stage.progress * 100, stage.status === "completed" ? 100 : 0),
            );
        return (
          <div key={stage.name} className="space-y-1">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="font-medium text-[var(--ink-primary)]">{stage.label}</span>
              <span className="font-mono text-[11px] text-[var(--ink-tertiary)] tabular-nums">
                {skipped ? "—" : `${pct}%`}
              </span>
            </div>
            <div className="h-[4px] w-full overflow-hidden rounded-full bg-[var(--hairline)]">
              <div
                style={{ width: `${pct}%` }}
                className={cn(
                  "h-full rounded-full transition-[width] duration-200",
                  stage.status === "failed"
                    ? "bg-[var(--danger)]"
                    : stage.status === "completed"
                      ? "bg-[var(--ok)]"
                      : "bg-[var(--accent)]",
                )}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
