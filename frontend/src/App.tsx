import { chatGPT, readSummaryStartup } from "./components/SummaryServices";
import { useWindowTransition } from "./useWindowTransition";
import { useContentChange } from "./components/ui/Motion";
import { Todos, type TodoTab } from "./components/Todos";
import { useTodos, type Todo } from "./lib/todos";
import { generateLive, type SummaryProgress } from "./lib/summaryStream";
import { UploadCloud } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Toaster, toast } from "sonner";
import { CaptureModal } from "./components/CaptureModal";
import { CommandPalette } from "./components/CommandPalette";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { EnginesView } from "./components/EnginesView";
import { SettingsView } from "./components/SettingsView";
import { CapsuleButton, Sidebar, SidebarRecorder } from "./components/Sidebar";
import { StudioHome } from "./components/StudioHome";
import { TranscriptReader } from "./components/TranscriptReader";
import { TooltipProvider } from "./components/ui/primitives";
import { invokeDesktop } from "./desktop";
import { isLive, readRecording, watchRunningJob } from "./lib/recording";
import { API, CLOUD_NAMES, isDesktopMode, request } from "./lib/api";
import type {
  AISummary,
  AISummaryActionItem,
  AISummaryConfig,
  GPTActivity,
  GPTUsage,
  AISummaryProviderId,
  AudioAppTarget,
  AudioInputDevice,
  Bundle,
  CaptureMode,
  CloudProvider,
  CloudStatus,
  FloatingState,
  Job,
  LegacyMeeting,
  ModelCatalog,
  NamedKey,
  NativeAudioCapabilities,
  Project,
  Selection,
  Surface,
  ThemePreference,
} from "./types";

const DEVICE_STORAGE_KEY = "meeting-asr-audio-device";
const DEVICE_LABEL_STORAGE_KEY = "meeting-asr-audio-device-label";
const CAPTURE_MODE_STORAGE_KEY = "meeting-asr-capture-mode";
const TARGET_APP_BUNDLE_KEY = "meeting-asr-target-app-bundle";
const TARGET_APP_NAME_KEY = "meeting-asr-target-app-name";
const NOTES_STORAGE_KEY = "meeting-asr-session-notes";

function readInitialThemePref(): ThemePreference {
  const saved = localStorage.getItem("meeting-asr-theme-pref");
  if (saved === "light" || saved === "dark" || saved === "system") return saved;
  const legacy = localStorage.getItem("meeting-asr-theme");
  if (legacy === "dark" || legacy === "light") return legacy;
  return "system";
}

function getSystemDark(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches
  );
}

export default function App() {
  useWindowTransition(false);
  const isDesktop = isDesktopMode();

  // Appearance
  const [themePref, setThemePref] = useState<ThemePreference>(readInitialThemePref);
  const [systemDark, setSystemDark] = useState<boolean>(getSystemDark);
  const darkMode = themePref === "system" ? systemDark : themePref === "dark";

  const [accentColor, setAccentColor] = useState(
    () => localStorage.getItem("meeting-asr-accent") || "#0a66c2",
  );
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = Number(localStorage.getItem("meeting-asr-sidebar-width"));
    return saved >= 230 && saved <= 350 ? saved : 256;
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem("meeting-asr-sidebar-collapsed") === "true",
  );
  const [collapsedFolders, setCollapsedFolders] = useState<string[]>([]);
  const [legacyExpanded, setLegacyExpanded] = useState(false);

  // Navigation & overlays
  const [surface, changeSurface] = useState<Surface>("library");
  const [reading, setReading] = useState(false);
  const pendingRead = useRef<{key: string; action: string; controller: AbortController} | null>(null);
  const cancelRead = () => {
    pendingRead.current?.controller.abort();
    pendingRead.current = null;
    setReading(false);
  };
  const setSurface = (next: Surface) => {
    cancelRead();
    changeSurface(next);
  };
  useEffect(() => () => pendingRead.current?.controller.abort(), []);
  const [filterMode, setFilterMode] = useState<"all" | "running">("all");
  const [listQuery, setListQuery] = useState("");
  const [selected, setSelected] = useState<Selection | null>(null);
  const surfaceRef = useContentChange(
    surface === "library" && selected ? "reader" : surface,
    ":scope > main > .flex-1",
    surface !== "library" || !selected,
  );
  const [captureModal, setCaptureModal] = useState<null | "url" | "collection">(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [globalFileDrag, setGlobalFileDrag] = useState(false);

  // Audio input devices & native macOS capture mode
  const [audioDevices, setAudioDevices] = useState<AudioInputDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState(
    () => localStorage.getItem(DEVICE_STORAGE_KEY) || "",
  );
  const [nativeCaps, setNativeCaps] = useState<NativeAudioCapabilities>({
    supported: false,
    platform: "web",
    modes: ["mic"],
  });
  const [captureMode, setCaptureMode] = useState<CaptureMode>(() => {
    const saved = localStorage.getItem(CAPTURE_MODE_STORAGE_KEY);
    return saved === "mic" || saved === "system" || saved === "dual" ? saved : "mic";
  });
  const [audioApps, setAudioApps] = useState<AudioAppTarget[]>([]);
  const [selectedAppBundleId, setSelectedAppBundleId] = useState(
    () => localStorage.getItem(TARGET_APP_BUNDLE_KEY) || "",
  );
  const [selectedAppName, setSelectedAppName] = useState(
    () => localStorage.getItem(TARGET_APP_NAME_KEY) || "",
  );

  // Library & document data
  const [jobs, setJobs] = useState<Job[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [meetings, setMeetings] = useState<LegacyMeeting[]>([]);
  const [existingResultsLoading, setExistingResultsLoading] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [todoTab, setTodoTab] = useState<TodoTab>("未完成");
  const [linkedAction, setLinkedAction] = useState("");
  const todos = useTodos(isDesktop, (id, summary) => {
    setBundle(prev => prev?.job?.id === id ? {...prev, summary} : prev);
  });

  // Models & Cloud ASR
  const [modelCatalog, setModelCatalog] = useState<ModelCatalog | null>(null);
  const [localModelBusy, setLocalModelBusy] = useState(false);
  const [localModelError, setLocalModelError] = useState("");
  const [modelError, setModelError] = useState("");
  const [cloudStatus, setCloudStatus] = useState<CloudStatus | null>(null);
  const [cloudProvider, setCloudProvider] = useState<CloudProvider>("deepgram");
  const cloudProviderRef = useRef<CloudProvider>("deepgram");
  cloudProviderRef.current = cloudProvider;
  const [cloudKeys, setCloudKeys] = useState<NamedKey[]>([]);
  const [cloudKeyName, setCloudKeyName] = useState("");
  const [cloudKey, setCloudKey] = useState("");
  const [qwenWorkspace, setQwenWorkspace] = useState("");
  const [cloudError, setCloudError] = useState("");
  const [cloudBusy, setCloudBusy] = useState(false);

  // Reader drafts & options
  const [aliasDraft, setAliasDraft] = useState<Record<string, string>>({});
  const [correctionDraft, setCorrectionDraft] = useState<Record<string, string>>({});
  const [resume, setResume] = useState(true);

  // Capture & bulk organizing
  const [newTaskName, setNewTaskName] = useState("");
  const [sessionNotes, setSessionNotes] = useState(
    () => localStorage.getItem(NOTES_STORAGE_KEY) || "",
  );
  const [urlInput, setUrlInput] = useState("");
  const [selectedJobIds, setSelectedJobIds] = useState<string[]>([]);
  const [bulkProjectId, setBulkProjectId] = useState("");
  const [busy, setBusy] = useState(false);

  // AI Meeting Summary
  const [gptActivity, setGptActivity] = useState<GPTActivity>();
  const [aiSummaryConfig, setAiSummaryConfig] = useState<AISummaryConfig | null>(null);
  const [aiSummaryBusy, setAiSummaryBusy] = useState(false);
  const [summaryJob, setSummaryJob] = useState("");
  const [progress, setProgress] = useState<SummaryProgress | null>(null);
  const activeSelection = useRef(selected);
  activeSelection.current = selected;

  // Audio playback
  const audioRef = useRef<HTMLAudioElement>(null);
  const transcriptSearchRef = useRef<HTMLInputElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  // Floating capsule & desktop recording channel
  const [recorderWidth, setRecorderWidth] = useState(270);
  const [minimizeRecorder, setMinimizeRecorder] = useState(
    () => localStorage.getItem("echonote-minimize-recorder") !== "false",
  );
  const [floatingState, setFloatingState] = useState<FloatingState | null>(null);
  const [liveLevels, setLiveLevels] = useState<number[]>([0, 0, 0, 0, 0, 0, 0]);
  const [startingRecording, setStartingRecording] = useState(false);

  // Confirmation modal
  const [confirmation, setConfirmation] = useState<{
    message: string;
    resolve: (answer: boolean) => void;
  } | null>(null);

  const floatingChannel = useRef<BroadcastChannel | null>(null);
  const startTimer = useRef<number | null>(null);
  const recordingActive = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sync system dark mode + mirror resolved theme to localStorage for FloatingRecorder
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useLayoutEffect(() => {
    const resolved = darkMode ? "dark" : "light";
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.setProperty("--user-accent", accentColor);
    localStorage.setItem("meeting-asr-theme", resolved);
    localStorage.setItem("meeting-asr-theme-pref", themePref);
  }, [darkMode, themePref, accentColor]);

  // Hidden WebViews may suspend animation frames. Signal the first commit directly.
  useEffect(() => {
    if (!isDesktop) return;
    void invokeDesktop("main_window_action", {
      action: "appearance", preference: themePref, dark: darkMode,
    }).catch(error => console.warn("主窗口外观同步失败", error));
  }, [isDesktop, themePref, darkMode]);

  // Enumerate real microphone / virtual input devices
  const refreshAudioDevices = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices
        .filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default")
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `音频输入设备 ${idx + 1}`,
        }));
      setAudioDevices(inputs);
    } catch {
      // Ignore device listing errors before permission grant
    }
  };

  useEffect(() => {
    void refreshAudioDevices();
    const handler = () => void refreshAudioDevices();
    navigator.mediaDevices?.addEventListener?.("devicechange", handler);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", handler);
  }, []);

  const refreshAudioApps = async () => {
    if (!isDesktop) return;
    try {
      const list = await invokeDesktop<AudioAppTarget[]>("native_list_audio_apps");
      if (Array.isArray(list)) setAudioApps(list);
    } catch {
      // Ignore when native audio listing is unavailable
    }
  };

  // Detect native macOS Core Audio Process Tap capabilities
  useEffect(() => {
    if (!isDesktop) return;
    void invokeDesktop<NativeAudioCapabilities>("native_audio_capabilities")
      .then((caps) => {
        if (!caps) return;
        setNativeCaps(caps);
        const saved = localStorage.getItem(CAPTURE_MODE_STORAGE_KEY);
        if (caps.supported) {
          void refreshAudioApps();
        } else if (saved === "system" || saved === "dual") {
          setCaptureMode("mic");
          localStorage.setItem(CAPTURE_MODE_STORAGE_KEY, "mic");
        }
      })
      .catch(() => undefined);
  }, [isDesktop]);

  const handleCaptureModeChange = (mode: CaptureMode) => {
    if (recordingActive.current || startingRecording) return;
    setCaptureMode(mode);
    localStorage.setItem(CAPTURE_MODE_STORAGE_KEY, mode);
    if (mode !== "mic" && nativeCaps.supported) {
      void refreshAudioApps();
    }
  };

  useEffect(() => {
    const channel = new BroadcastChannel("meeting-asr-floating-recorder");
    const publish = () => channel.postMessage({ type: "source", captureMode, supported: nativeCaps.supported });
    channel.onmessage = ({ data }) => {
      if (data?.type === "sync") publish();
      if (data?.type !== "choose-source") return;
      const mode = data.captureMode;
      if (mode === "mic" || (nativeCaps.supported && (mode === "system" || mode === "dual"))) {
        handleCaptureModeChange(mode);
      }
    };
    publish();
    return () => channel.close();
  }, [captureMode, nativeCaps.supported, startingRecording]);

  const handleSelectAudioApp = (app: AudioAppTarget | null) => {
    if (app) {
      setSelectedAppBundleId(app.bundle_id);
      setSelectedAppName(app.name);
      localStorage.setItem(TARGET_APP_BUNDLE_KEY, app.bundle_id);
      localStorage.setItem(TARGET_APP_NAME_KEY, app.name);
      toast.success(`已锁定「${app.name}」，其他软件声音不会串入`);
    } else {
      setSelectedAppBundleId("");
      setSelectedAppName("");
      localStorage.removeItem(TARGET_APP_BUNDLE_KEY);
      localStorage.removeItem(TARGET_APP_NAME_KEY);
      toast.success("已切回全部系统声音");
    }
  };

  const handleSessionNotesChange = (val: string) => {
    setSessionNotes(val);
    if (val) localStorage.setItem(NOTES_STORAGE_KEY, val);
    else localStorage.removeItem(NOTES_STORAGE_KEY);
  };

  const handleSelectAudioDevice = (id: string) => {
    setSelectedDeviceId(id);
    localStorage.setItem(DEVICE_STORAGE_KEY, id);
    const label = audioDevices.find((d) => d.deviceId === id)?.label || "";
    if (label) localStorage.setItem(DEVICE_LABEL_STORAGE_KEY, label);
    else localStorage.removeItem(DEVICE_LABEL_STORAGE_KEY);
    floatingChannel.current?.postMessage({ type: "device", deviceId: id });
    toast.success(id ? "已切换录音输入设备" : "已恢复系统默认麦克风");
  };

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem("meeting-asr-sidebar-collapsed", String(next));
      return next;
    });
  };

  const toggleFolder = (id: string) => {
    setCollapsedFolders((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const askConfirmation = (message: string) =>
    new Promise<boolean>((resolve) => setConfirmation({ message, resolve }));

  const resolveConfirmation = (answer: boolean) => {
    confirmation?.resolve(answer);
    setConfirmation(null);
  };

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();

      if (mod && key === "k") {
        event.preventDefault();
        setCommandOpen((prev) => !prev);
        return;
      }
      if (mod && event.key === "\\") {
        event.preventDefault();
        toggleSidebar();
        return;
      }
      if (mod && key === "n" && surface !== "todos" && !document.querySelector('[role="dialog"]')) {
        event.preventDefault();
        setSurface("library");
        setSelected(null);
        return;
      }
      if (mod && event.key === ",") {
        event.preventDefault();
        setSurface("settings");
        return;
      }
      if (mod && key === "f" && surface === "library" && selected) {
        event.preventDefault();
        transcriptSearchRef.current?.focus();
        transcriptSearchRef.current?.select();
        return;
      }
      if (mod && event.shiftKey && key === "c" && surface === "library" && bundle?.segments.length) {
        event.preventDefault();
        void copyText(
          bundle.segments.map((s) => s.text).join("\n"),
          "已复制完整文稿",
        );
        return;
      }

      if (event.key === "Escape" && !commandOpen && !captureModal && !confirmation) {
        const target = event.target as HTMLElement | null;
        const inDialogOrInput = Boolean(
          target?.closest("[role='dialog'], [role='alertdialog']") ||
            (target &&
              ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)),
        );
        if (!inDialogOrInput && surface !== "library") {
          event.preventDefault();
          setSurface("library");
          return;
        }
      }

      const target = event.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (!isInput && surface === "library" && selected && event.code === "Space") {
        if (audioRef.current && !job?.source_deleted) {
          event.preventDefault();
          toggleAudioPlay();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [surface, selected, job?.source_deleted, bundle, commandOpen, captureModal, confirmation]);

  // Global drag-and-drop file overlay
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) =>
      Boolean(e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files"));
    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth += 1;
      setGlobalFileDrag(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setGlobalFileDrag(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setGlobalFileDrag(false);
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      if (files.length > 1) {
        toast.error("请一次拖入一个音频或视频文件");
        return;
      }
      void uploadFile(files[0]);
    };
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [busy, newTaskName, sessionNotes]);

  // Desktop hooks & BroadcastChannel
  const openFloating = () => {
    void invokeDesktop("open_recorder").catch((reason: unknown) =>
      toast.error(`无法打开悬浮胶囊：${String(reason)}`),
    );
  };

  useEffect(() => {
    if (!isDesktop) return;
    void invokeDesktop("set_minimize_recorder", { enabled: minimizeRecorder }).catch(() =>
      toast.error("无法更新最小化设置"),
    );
  }, [minimizeRecorder, isDesktop]);

  const startSharedRecording = () => {
    if (startingRecording || recordingActive.current) return;
    setStartingRecording(true);
    try {
      let attempts = 0;
      const send = () => {
        if (++attempts > 40) {
          if (startTimer.current !== null) window.clearInterval(startTimer.current);
          startTimer.current = null;
          setStartingRecording(false);
          toast.error("录音组件未响应，请重试");
          return;
        }
        const matchedApp = selectedAppBundleId
          ? audioApps.find((item) => item.bundle_id === selectedAppBundleId)
          : undefined;
        floatingChannel.current?.postMessage({
          type: "start",
          taskName: newTaskName,
          notes: sessionNotes,
          captureMode,
          targetBundleId: selectedAppBundleId || "",
          targetName: matchedApp?.name || selectedAppName || "",
          targetPid: matchedApp?.pid || null,
        });
      };
      send();
      startTimer.current = window.setInterval(send, 250);
    } catch (reason) {
      setStartingRecording(false);
      toast.error(`无法启动录音：${String(reason)}`);
    }
  };

  useEffect(() => {
    const channel = new BroadcastChannel("meeting-asr-floating-recorder");
    floatingChannel.current = channel;
    channel.onmessage = (event) => {
      if (event.data?.type === "state") {
        const { status, elapsed, message } = event.data;
        setFloatingState({ status, elapsed, message: message || "" });
        recordingActive.current = ["requesting", "recording", "paused", "saving"].includes(status);
        if ((recordingActive.current || status === "error") && startTimer.current !== null) {
          window.clearInterval(startTimer.current);
          startTimer.current = null;
          setStartingRecording(false);
        }
        if (status === "recording") {
          void refreshAudioDevices();
        } else {
          setLiveLevels([0, 0, 0, 0, 0, 0, 0]);
        }
        if (status === "error" && message) {
          toast.error(message);
        }
      }
      if (event.data?.type === "levels" && Array.isArray(event.data.levels)) {
        setLiveLevels(event.data.levels as number[]);
      }
      if (event.data?.type === "saved") {
        void refreshLists().then(() => {
          if (event.data.jobId) {
            void loadSelection({ kind: "job", id: event.data.jobId });
          }
        });
        setNewTaskName("");
        setSessionNotes("");
        localStorage.removeItem(NOTES_STORAGE_KEY);
        toast.success(event.data.started ? "录音已保存并开始转写" : "录音已保存");
      }
    };
    channel.postMessage({ type: "sync" });
    return () => {
      if (startTimer.current !== null) window.clearInterval(startTimer.current);
      floatingChannel.current = null;
      channel.close();
    };
  }, []);

  useEffect(() => {
    void request<{ recorder_width: number }>("/api/ui-preferences")
      .then((s) => setRecorderWidth(s.recorder_width))
      .catch(() => undefined);
  }, []);

  const saveRecorderWidth = async (width: number) => {
    try {
      await request("/api/ui-preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recorder_width: width }),
      });
      localStorage.setItem("meeting-asr-recorder-width", String(width));
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "无法保存悬浮窗尺寸");
    }
  };

  useEffect(() => {
    const warnBeforeClose = (event: BeforeUnloadEvent) => {
      if (recordingActive.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warnBeforeClose);
    return () => window.removeEventListener("beforeunload", warnBeforeClose);
  }, []);

  // Backend data fetching
  const refreshModels = async () => {
    try {
      setModelCatalog(await request<ModelCatalog>("/api/models"));
      setModelError("");
    } catch (reason) {
      setModelError(reason instanceof Error ? reason.message : "无法读取模型状态");
    }
  };

  const refreshCloud = async () => {
    try {
      const status = await request<CloudStatus>("/api/cloud-asr");
      setCloudStatus(status);
      setQwenWorkspace(status.qwen_workspace || "");
    } catch {
      setCloudError("无法读取云端配置");
    }
  };

  const refreshCloudKeys = async (provider: CloudProvider) => {
    try {
      const result = await request<{ keys: NamedKey[] }>(
        `/api/cloud-asr/providers/${provider}/keys`,
      );
      if (cloudProviderRef.current === provider) setCloudKeys(result.keys);
    } catch {
      if (cloudProviderRef.current === provider) {
        setCloudKeys([]);
        setCloudError("无法读取密钥列表");
      }
    }
  };

  useEffect(() => {
    if (surface === "engines" && cloudStatus?.supported) void refreshCloudKeys(cloudProvider);
  }, [surface, cloudProvider, cloudStatus?.supported]);

  useEffect(() => {
    if (surface !== "engines") return;
    void refreshModels();
    void refreshCloud();
    const timer = window.setInterval(() => void refreshModels(), 3000);
    return () => window.clearInterval(timer);
  }, [surface]);

  const cloudAction = async (
    action: "save" | "local" | "select" | "workspace" | "selectKey" | "rename" | "delete",
    keyId?: string,
    renameVal?: string,
  ) => {
    setCloudBusy(true);
    setCloudError("");
    try {
      const base = `/api/cloud-asr/providers/${cloudProvider}/keys`;
      if (action === "workspace") {
        await request("/api/cloud-asr/qwen-workspace", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspace: qwenWorkspace }),
        });
        toast.success("Workspace ID 已保存");
      } else if (action === "save") {
        await request(base, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: cloudKeyName, api_key: cloudKey }),
        });
        setCloudKey("");
        setCloudKeyName("");
        toast.success("密钥已存入系统钥匙串");
      } else if (action === "delete" && keyId) {
        await request(`${base}/${encodeURIComponent(keyId)}`, { method: "DELETE" });
        toast.success("密钥已删除");
      } else if (action === "selectKey" && keyId) {
        await request(`${base}/${encodeURIComponent(keyId)}/select`, { method: "PUT" });
        toast.success("已切换活动密钥");
      } else if (action === "rename" && keyId) {
        await request(`${base}/${encodeURIComponent(keyId)}/name`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: renameVal || "" }),
        });
        toast.success("密钥已重命名");
      } else if (action === "select" || action === "local") {
        await request("/api/cloud-asr/provider", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: action === "select" ? cloudProvider : "local" }),
        });
        toast.success(
          action === "select" ? `已切换至 ${CLOUD_NAMES[cloudProvider]}` : "已切回本地 MLX 模型",
        );
      }
      await refreshCloud();
      await refreshCloudKeys(cloudProvider);
      return true;
    } catch (reason) {
      setCloudError(reason instanceof Error ? reason.message : "操作失败");
      return false;
    } finally {
      setCloudBusy(false);
    }
  };

  const modelAction = async (id: string, action: "select" | "download" | "verify") => {
    setModelError("");
    try {
      const method = action === "select" ? "PUT" : "POST";
      setModelCatalog(
        await request<ModelCatalog>(`/api/models/${encodeURIComponent(id)}/${action}`, { method }),
      );
      if (action === "select") {
        await refreshCloud();
        toast.success("已切换当前本地识别模型");
      } else if (action === "download") {
        toast.info("开始后台下载模型权重");
      } else {
        toast.info("开始校验模型文件");
      }
    } catch (reason) {
      setModelError(reason instanceof Error ? reason.message : "模型操作失败");
    }
  };

  const addLocalModel = async (
    name: string,
    source: "local" | "huggingface",
    location: string,
  ): Promise<boolean> => {
    setLocalModelBusy(true);
    setLocalModelError("");
    try {
      const added = await request<{ id: string; catalog: ModelCatalog }>("/api/models/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, source, location }),
      });
      setModelCatalog(added.catalog);
      if (source === "huggingface") {
        try {
          setModelCatalog(
            await request<ModelCatalog>(
              `/api/models/${encodeURIComponent(added.id)}/download`,
              { method: "POST" },
            ),
          );
          toast.success("模型已添加并开始下载");
        } catch (reason) {
          setModelError(
            `已添加，但下载未启动：${reason instanceof Error ? reason.message : "请重试"}`,
          );
        }
      } else {
        toast.success("本地模型已添加");
      }
      return true;
    } catch (reason) {
      setLocalModelError(reason instanceof Error ? reason.message : "添加模型失败");
      return false;
    } finally {
      setLocalModelBusy(false);
    }
  };

  const refreshLists = async () => {
    try {
      const [jobList, projectList] = await Promise.all([
        request<Job[]>("/api/jobs"),
        request<Project[]>("/api/projects"),
      ]);
      setJobs(jobList);
      setProjects(projectList);
      setSelectedJobIds((current) =>
        current.filter((id) => jobList.some((item) => item.id === id)),
      );
      return jobList;
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "无法连接本地识别服务");
      return [];
    }
  };

  const loadExistingResults = async () => {
    if (legacyExpanded) {
      setLegacyExpanded(false);
      return;
    }
    setExistingResultsLoading(true);
    try {
      const meetingList = await request<LegacyMeeting[]>("/api/meetings");
      setMeetings(meetingList);
      setLegacyExpanded(true);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "无法读取旧结果");
    } finally {
      setExistingResultsLoading(false);
    }
  };

  const openTodos = (tab: TodoTab = "未完成") => {
    setTodoTab(tab);
    setSurface("todos");
  };
  const openMeeting = (row: Todo) => {
    void loadSelection({kind:"job",id:row.job_id}, row.id);
  };
  const loadSelection = async (selection: Selection, action = "") => {
    const pending = pendingRead.current;
    if (pending?.key === selection.kind + ":" + selection.id && pending.action === action) return;
    cancelRead();

    const same = selected?.kind === selection.kind && selected.id === selection.id;
    if (same && (bundle || (job && !job.has_result))) {
      setLinkedAction(action);
      changeSurface("library");
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    pendingRead.current = { key: selection.kind + ":" + selection.id, action, controller };
    // Keep the previous view intact for short reads. Only show feedback for slow ones.
    const timer = window.setTimeout(() => { if (!signal.aborted) setReading(true); }, 160);
    try {
      const cached = jobs.find(item => item.id === selection.id);
      const result = selection.kind === "job"
        ? await readRecording(selection.id, signal,
            cached?.status === "completed" && cached.has_result ? cached : undefined)
        : {job: null, bundle: await request<Bundle>(
            "/api/meetings/" + encodeURIComponent(selection.id) + "/data", {signal})};
      if (signal.aborted) return;

      // Commit the title, transcript and audio source together.
      if (!same) {
        audioRef.current?.pause();
        setIsPlaying(false);
        setCurrentTime(0);
        setAudioDuration(0);
      }
      changeSurface("library");
      setSelected(selection);
      setLinkedAction(action);
      setJob(result.job);
      displayBundle(result.job, result.bundle);
    } catch (reason) {
      if (!signal.aborted) toast.error(reason instanceof Error ? reason.message : "无法加载记录");
    } finally {
      window.clearTimeout(timer);
      if (pendingRead.current?.controller === controller) {
        pendingRead.current = null;
        setReading(false);
      }
    }
  };

  function displayBundle(record: Job | null, data: Bundle | null) {
    setBundle(data);
    setAliasDraft(data?.aliases ?? {});
    setCorrectionDraft(data?.corrections ?? {});
    if (!data && record?.status === "completed" && record.has_result) {
      toast.error("结果读取超时，请重新点击该记录");
    }
  }

  // Initial load — populate workspace cleanly
  const configSequence = useRef(0);
  const refreshAISummaryConfig = async (startup = false) => {
    const id = ++configSequence.current;
    try {
      if (startup) {
        const initial = await readSummaryStartup().catch(() => null);
        if (configSequence.current !== id) return;
        if (initial?.config) {
          chatGPT.restore(initial.preview);
          setAiSummaryConfig(initial.config);
          return;
        }
      }
      const config = await request<AISummaryConfig>("/api/ai-summary/config");
      if (configSequence.current === id) setAiSummaryConfig(config);
    } catch {
      // Ignore if backend unavailable
    }
  };

  // Login may finish after the user has already left the settings screen.
  useEffect(() => {
    let client = chatGPT.snapshot().session?.active;
    return chatGPT.subscribe(() => {
      const next = chatGPT.snapshot().session?.active;
      if (next === undefined || next === client) return;
      if (client !== undefined) {
        setGptActivity(undefined);
        void refreshAISummaryConfig();
      }
      client = next;
    });
  }, []);

  // Recheck the restored display in the background, including after a cold start.
  useEffect(() => {
    const client = aiSummaryConfig?.chatgpt_client;
    if (aiSummaryConfig?.provider !== "chatgpt" || !aiSummaryConfig.configured || !client) return;
    void chatGPT.refresh().then(() => {
      if (chatGPT.snapshot().session?.active === client) void chatGPT.loadQuota();
    });
  }, [aiSummaryConfig?.provider, aiSummaryConfig?.chatgpt_client, aiSummaryConfig?.configured]);

  const saveAISummaryConfig = async (payload: {
    provider: AISummaryProviderId;
    base_url?: string;
    model?: string;
    api_key?: string;
    clear_api_key?: boolean;
    default_template?: string;
    reasoning_effort?: string;
  }): Promise<boolean> => {
    setAiSummaryBusy(true);
    try {
      const updated = await request<AISummaryConfig>("/api/ai-summary/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      configSequence.current++;
      setAiSummaryConfig(updated);
      toast.success("AI 纪要模型配置已保存");
      return true;
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "保存 AI 配置失败");
      return false;
    } finally {
      setAiSummaryBusy(false);
    }
  };

  const testAISummaryConnection = async (): Promise<boolean> => {
    setAiSummaryBusy(true);
    try {
      const res = await request<{ ok: boolean; model: string; usage?: GPTUsage | null }>("/api/ai-summary/test", {
        method: "POST",
      });
      if (aiSummaryConfig?.provider === "chatgpt" && aiSummaryConfig.chatgpt_client) {
        chatGPT.invalidateQuota();
        setGptActivity({client: aiSummaryConfig.chatgpt_client, model:res.model, label:"最近一次连接测试", usage:res.usage ?? null});
      }
      toast.success(`连接成功（${res.model}）`);
      return true;
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "连接测试失败");
      return false;
    } finally {
      setAiSummaryBusy(false);
    }
  };

  const generateSummary = async (template: string, notes: string, think = false, reasoning_effort?: string) => {
    if (!selected || selected.kind !== "job" || summaryJob) return;
    const id = selected.id;
    setSummaryJob(id);
    setProgress(null);
    try {
      const body = JSON.stringify({template, notes, think, reasoning_effort});
      const res = aiSummaryConfig?.provider === "ollama"
        ? await generateLive(id, body, setProgress)
        : await request<{ summary: AISummary; notes: string }>(
            "/api/jobs/" + id + "/summary/generate",
            {method: "POST", headers: {"Content-Type": "application/json"}, body},
          );
      setBundle(prev => prev?.job?.id === id ? {...prev, summary: res.summary, notes: res.notes} : prev);
      setJob(prev => prev?.id === id ? {...prev, notes: res.notes} : prev);
      await todos.refresh();
      if (res.summary.provider === "chatgpt" && aiSummaryConfig?.chatgpt_client) {
        chatGPT.invalidateQuota();
        setGptActivity({client:aiSummaryConfig.chatgpt_client, model:res.summary.model, label:"最近一次纪要", usage:res.summary.usage ?? null});
      }
      toast.success("AI 会议纪要已生成");
    } catch (reason) {
      setProgress(null);
      toast.error(reason instanceof Error ? reason.message : "生成 AI 纪要失败");
    } finally {
      setSummaryJob("");
    }
  };

  const toggleAction = async (item: AISummaryActionItem, accept?: boolean) => {
    const row = [...todos.items, ...todos.meeting_actions].find(t => t.job_id === selected?.id && t.id === item.id);
    if (!row) {
      await todos.refresh();
      toast.error("待办已更新，请重新打开纪要");
      return;
    }
    if (accept === undefined) {
      await todos.change(row, {done: !item.done});
    } else if (await todos.change(row, {todo_state: accept ? "accepted" : "pending"})) {
      toast.success(accept ? "已加入我的待办" : "已移回待确认，纪要已保留");
    }
  };

  const saveJobNotes = async (notes: string) => {
    if (!selected || selected.kind !== "job") return;
    try {
      const res = await request<{ ok: boolean; notes: string }>(`/api/jobs/${selected.id}/notes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes }),
      });
      setBundle(prev => prev?.job?.id === selected.id ? { ...prev, notes: res.notes } : prev);
      setJob(prev => prev?.id === selected.id ? { ...prev, notes: res.notes } : prev);
      toast.success("会前笔记已保存");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "保存笔记失败");
    }
  };

  useEffect(() => {
    void Promise.all([
      refreshLists(),
      refreshCloud(),
      refreshModels(),
      refreshAISummaryConfig(true),
    ]);
  }, []);

  const jobNames = useMemo(() => JSON.stringify(jobs.map(item => [item.id, item.task_name])), [jobs]);
  useEffect(() => { void todos.refresh(); }, [jobNames, todos.refresh]);

  // Never subscribe to a completed job: its event stream contains historical logs.
  const liveId = selected?.kind === "job" && job?.id === selected.id && isLive(job) ? job.id : null;
  useEffect(() => {
    if (!liveId) return;
    return watchRunningJob(liveId, next => {
      setJob(prev => prev?.id === liveId ? next : prev);
    }, (next, data) => {
      if (activeSelection.current?.kind !== "job" || activeSelection.current.id !== liveId) return;
      setJob(next);
      displayBundle(next, data);
      void refreshLists();
    });
  }, [liveId]);

  // Poll running jobs
  useEffect(() => {
    if (!jobs.some((item) => item.status === "running" || item.status === "queued")) return;
    const timer = window.setInterval(() => void refreshLists(), 3000);
    return () => window.clearInterval(timer);
  }, [jobs]);

  // Derived lists
  const collectionJobs = useMemo(
    () => jobs.filter((item) => item.job_type === "collection"),
    [jobs],
  );
  const nonCollectionJobs = useMemo(
    () => jobs.filter((item) => item.job_type !== "collection"),
    [jobs],
  );
  const runningCount = useMemo(
    () =>
      nonCollectionJobs.filter((item) => item.status === "running" || item.status === "queued")
        .length,
    [nonCollectionJobs],
  );

  const standaloneJobs = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    return nonCollectionJobs.filter((item) => {
      if (item.collection_id || item.project_id) return false;
      if (
        filterMode === "running" &&
        item.status !== "running" &&
        item.status !== "queued" &&
        item.status !== "uploaded"
      ) {
        return false;
      }
      if (!q) return true;
      return `${item.task_name || ""} ${item.audio_filename}`.toLowerCase().includes(q);
    });
  }, [nonCollectionJobs, filterMode, listQuery]);

  // Audio helpers
  const audioUrl = selected
    ? selected.kind === "job"
      ? API + "/api/jobs/" + selected.id + "/audio"
      : API + "/api/meetings/" + encodeURIComponent(selected.id) + "/audio"
    : "";

  const downloadUrl = (format: string) =>
    selected
      ? selected.kind === "job"
        ? API + "/api/jobs/" + selected.id + "/download/" + format
        : API + "/api/meetings/" + encodeURIComponent(selected.id) + "/download/" + format
      : "#";

  const transcriptDuration = Number(bundle?.meeting.metadata?.duration_seconds || 0);
  const seek = useCallback((time: number) => {
    if (!audioRef.current) return;
    const dur = audioRef.current.duration || transcriptDuration || time;
    const clamped = Math.max(0, Math.min(time, dur));
    audioRef.current.currentTime = clamped;
    setCurrentTime(clamped);
    void audioRef.current.play().catch(() => undefined);
  }, [transcriptDuration]);

  const toggleAudioPlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => undefined);
    else el.pause();
  };

  const skipAudio = (delta: number) => {
    if (!audioRef.current) return;
    seek((audioRef.current.currentTime || 0) + delta);
  };

  const cyclePlaybackRate = () => {
    const rates = [1, 1.25, 1.5, 2, 0.75];
    const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
    setPlaybackRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  // Document & capture actions
  const copyText = useCallback(async (text: string, label = "已复制到剪贴板") => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success(label);
    } catch {
      toast.error("复制失败");
    }
  }, []);

  const exportFile = async (format: string) => {
    if (selected?.kind !== "job") return;
    try {
      const result = await request<{filename: string}>("/api/jobs/" + selected.id + "/export/" + format, {
        method: "POST", headers: {"X-EchoNote": "export"},
      });
      toast.success("已保存到下载文件夹 · " + result.filename);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "导出失败，请检查下载文件夹权限");
    }
  };

  const openLocal = async (format: "folder" | "md") => {
    if (!selected) return;
    try {
      const path =
        selected.kind === "job"
          ? "/api/jobs/" + selected.id + "/open-local?fmt=" + format
          : "/api/meetings/" + encodeURIComponent(selected.id) + "/open-local?fmt=" + format;
      await request<{ ok: boolean }>(path, { method: "POST" });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "无法打开本地路径");
    }
  };

  const uploadFile = async (file?: File, autoStart = false): Promise<boolean> => {
    if (!file || busy) return false;
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file);
      if (newTaskName.trim()) body.append("task_name", newTaskName.trim());
      if (sessionNotes.trim()) body.append("notes", sessionNotes.trim());
      if (autoStart) body.append("capture_mode", captureMode);
      const created = await request<Job>("/api/jobs", { method: "POST", body });
      if (autoStart) recordingActive.current = false;
      setNewTaskName("");
      setSessionNotes("");
      localStorage.removeItem(NOTES_STORAGE_KEY);
      await refreshLists();
      await loadSelection({ kind: "job", id: created.id });
      if (autoStart) {
        try {
          const started = await request<Job>(`/api/jobs/${created.id}/start?resume=false`, {
            method: "POST",
          });
          setJob(prev => prev?.id === started.id ? started : prev);
          toast.success("录音已保存并开始转写");
        } catch (reason) {
          toast.error("启动转写失败：" + (reason instanceof Error ? reason.message : "请重试"));
        }
      } else {
        toast.success("文件已导入");
      }
      return true;
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "上传失败");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    void uploadFile(file);
  };

  const submitUrlCapture = async () => {
    const url = urlInput.trim();
    if (!url || !captureModal) return;
    setBusy(true);
    try {
      if (captureModal === "url") {
        const created = await request<Job>("/api/jobs/from-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url, task_name: newTaskName.trim() || undefined }),
        });
        setNewTaskName("");
        setUrlInput("");
        setCaptureModal(null);
        await refreshLists();
        await loadSelection({ kind: "job", id: created.id });
        toast.success("已开始获取链接音轨");
      } else {
        await request<Job>("/api/collections/from-bilibili", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url, task_name: newTaskName.trim() || undefined }),
        });
        setNewTaskName("");
        setUrlInput("");
        setCaptureModal(null);
        await refreshLists();
        setSurface("library");
        toast.success("已创建 B 站合集任务");
      }
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "解析链接失败");
    } finally {
      setBusy(false);
    }
  };

  const createProject = async (name: string) => {
    setBusy(true);
    try {
      const project = await request<Project>("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      setProjects((current) => [project, ...current]);
      setSurface("library");
      toast.success(`已创建文件夹“${project.name}”`);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "创建失败");
    } finally {
      setBusy(false);
    }
  };

  const assignProject = async (projectId: string) => {
    if (!job || selected?.kind !== "job" || job.collection_id) return;
    setBusy(true);
    try {
      const updated = await request<Job>(`/api/jobs/${job.id}/project`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId || null }),
      });
      setJob(prev => prev?.id === updated.id ? updated : prev);
      setJobs((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(projectId ? "已移入文件夹" : "已移出文件夹");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "更新失败");
    } finally {
      setBusy(false);
    }
  };

  const removeProject = async (project: Project) => {
    if (!(await askConfirmation(`删除文件夹“${project.name}”？（其中的文稿记录将被保留）`))) return;
    setBusy(true);
    try {
      await request(`/api/projects/${encodeURIComponent(project.id)}`, { method: "DELETE" });
      setProjects((current) => current.filter((item) => item.id !== project.id));
      await refreshLists();
      toast.success("文件夹已删除");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "删除失败");
    } finally {
      setBusy(false);
    }
  };

  const toggleJobSelection = (item: Job) => {
    if (item.job_type === "collection" || item.collection_id) return;
    setSelectedJobIds((current) =>
      current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id],
    );
  };

  const applyBulkProject = async (projectId: string | null) => {
    const ids = selectedJobIds.filter((id) =>
      jobs.some((item) => item.id === id && item.job_type !== "collection" && !item.collection_id),
    );
    if (!ids.length) return;
    setBusy(true);
    try {
      const response = await request<{ jobs: Job[] }>("/api/jobs/project", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_ids: ids, project_id: projectId }),
      });
      const updatedById = new Map(response.jobs.map((item) => [item.id, item]));
      setJobs((current) => current.map((item) => updatedById.get(item.id) || item));
      setJob(prev => prev ? updatedById.get(prev.id) ?? prev : prev);
      setSelectedJobIds([]);
      setBulkProjectId("");
      toast.success(`已移动 ${ids.length} 条记录`);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "批量移动失败");
    } finally {
      setBusy(false);
    }
  };

  const moveJob = async (item: Job, projectId: string | null) => {
    if (
      busy ||
      item.collection_id ||
      item.job_type === "collection" ||
      (item.project_id || null) === projectId
    )
      return;
    setBusy(true);
    try {
      const updated = await request<Job>(`/api/jobs/${item.id}/project`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: projectId }),
      });
      setJobs((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
      setJob((current) => (current?.id === updated.id ? updated : current));
      toast.success(projectId ? "已移入文件夹" : "已移出文件夹");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "移动失败");
    } finally {
      setBusy(false);
    }
  };

  const saveTaskName = async (name: string): Promise<boolean> => {
    if (!selected || selected.kind !== "job") return false;
    setBusy(true);
    try {
      const updated = await request<Job>("/api/jobs/" + selected.id + "/name", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      setJob(prev => prev?.id === updated.id ? updated : prev);
      await refreshLists();
      toast.success("已重命名");
      return true;
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "重命名失败");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const deleteJob = async (item: Job) => {
    const label = item.task_name || item.audio_filename || item.id;
    if (!(await askConfirmation(`删除“${label}”及其本地转写结果、纪要和关联待办？`))) return;
    setBusy(true);
    try {
      await request(`/api/jobs/${item.id}`, { method: "DELETE" });
      if (pendingRead.current?.key === "job:" + item.id) cancelRead();
      if (activeSelection.current?.kind === "job" && activeSelection.current.id === item.id) {
        setSelected(null);
        setJob(null);
        setBundle(null);
      }
      await refreshLists();
      if (legacyExpanded) {
        void request<LegacyMeeting[]>("/api/meetings")
          .then(setMeetings)
          .catch(() => undefined);
      }
      toast.success("已删除");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "删除失败");
    } finally {
      setBusy(false);
    }
  };

  const deleteMeeting = async (item: LegacyMeeting) => {
    if (!(await askConfirmation(`删除本地旧结果“${item.name || item.id}”？`))) return;
    if (pendingRead.current?.key === "meeting:" + item.id) cancelRead();
    setBusy(true);
    try {
      await request(`/api/meetings/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      if (activeSelection.current?.kind === "meeting" && activeSelection.current.id === item.id) {
        setSelected(null);
        setJob(null);
        setBundle(null);
      }
      setMeetings((current) => current.filter((m) => m.id !== item.id));
      toast.success("已删除旧结果");
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : "删除失败";
      if (msg.includes("不存在")) {
        if (activeSelection.current?.kind === "meeting" && activeSelection.current.id === item.id) {
          setSelected(null);
          setJob(null);
          setBundle(null);
        }
        setMeetings((current) => current.filter((m) => m.id !== item.id));
        toast.info("该记录已从本地移除，列表已同步清理");
      } else {
        toast.error(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const startJob = async () => {
    if (!selected || selected.kind !== "job") return;
    setBusy(true);
    try {
      const updated = await request<Job>("/api/jobs/" + selected.id + "/start?resume=" + resume, {
        method: "POST",
      });
      if (activeSelection.current === selected) {
        setLinkedAction("");
        setJob(updated);
        if (updated.status === "completed") await refreshTranscript();
      }
      await refreshLists();
      toast.info("已启动转写任务");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "启动失败");
    } finally {
      setBusy(false);
    }
  };

  const refreshTranscript = async () => {
    if (selected?.kind !== "job") return;
    const latest = await request<Bundle>("/api/jobs/" + selected.id + "/data");
    if (activeSelection.current !== selected) return;
    setBundle(latest);
    setAliasDraft(latest.aliases);
    setCorrectionDraft(latest.corrections);
  };

  const saveCorrections = async () => {
    if (!selected || selected.kind !== "job") return;
    setBusy(true);
    try {
      await request("/api/jobs/" + selected.id + "/corrections", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ corrections: correctionDraft, aliases: aliasDraft }),
      });
      await refreshTranscript();
      toast.success("已保存发言人和段落归属");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const shutdown = async () => {
    if (!(await askConfirmation("退出 EchoNote 并停止本地识别服务？"))) return;
    try {
      await request<{ ok: boolean }>("/api/shutdown", { method: "POST" });
      toast.info("服务已停止");
    } catch {
      // Service exited
    }
  };

  const selectAccent = (hex: string) => {
    setAccentColor(hex);
    localStorage.setItem("meeting-asr-accent", hex);
  };

  const activeEngineLabel =
    cloudStatus && cloudStatus.provider !== "local"
      ? CLOUD_NAMES[cloudStatus.provider]
      : modelCatalog?.models.find((m) => m.selected)?.name || "本地 MLX 模型";

  const activeEngineIsCloud = Boolean(cloudStatus && cloudStatus.provider !== "local");

  const isRecordingOrPaused = Boolean(
    floatingState && (floatingState.status === "recording" || floatingState.status === "paused"),
  );

  const cancelDesktopRecording = () => {
    void askConfirmation("确定丢弃当前录音？").then((ok) => {
      if (ok) floatingChannel.current?.postMessage({ type: "cancel" });
    });
  };

  const sidebarRecorder = isDesktop && (
    <SidebarRecorder
      compact={sidebarCollapsed}
      onExpand={toggleSidebar}
      startingRecording={startingRecording}
      onStartRecording={startSharedRecording}
      isRecordingOrPaused={isRecordingOrPaused}
      floatingState={floatingState}
      liveLevels={liveLevels}
      busy={busy}
      onTogglePauseRecording={() =>
        floatingChannel.current?.postMessage({ type: "toggle" })
      }
      onFinishRecording={() => floatingChannel.current?.postMessage({ type: "finish" })}
      onCancelRecording={cancelDesktopRecording}
    />
  );

  return (
    <TooltipProvider delayDuration={350} skipDelayDuration={300}>
      <div
        ref={surfaceRef}
        data-theme={darkMode ? "dark" : "light"}
        style={{ "--user-accent": accentColor } as React.CSSProperties}
        className="flex h-dvh w-screen overflow-hidden bg-[var(--surface-canvas)] text-[var(--ink-primary)]"
      >
        {/* Hidden global file input */}
        <input
          ref={fileInputRef}
          type="file"
          className="sr-only"
          accept=".m4a,.mp3,.wav,.flac,.aac,.ogg,.opus,.wma,.aiff,.aif,.alac,.amr,.caf,.mov,.mp4,.mkv,.avi,.webm,.flv,.m4v,.wmv,.mpeg,.mpg,.3gp,.ts,.mts,.m2ts,audio/*,video/*"
          onChange={handleUpload}
          disabled={busy}
        />

        {/* Sonner Toast Stack */}
        <Toaster
          position="bottom-right"
          theme={darkMode ? "dark" : "light"}
          toastOptions={{
            className:
              "!rounded-[10px] !border !border-[var(--hairline)] !bg-[var(--surface-elevated)] !text-[var(--ink-primary)] !text-[12.5px] !shadow-[var(--shadow-popover)]",
          }}
        />

        {/* Global File Drop Overlay */}
        {globalFileDrag && (
          <div
            className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-black/25 backdrop-blur-[4px] p-6"
            role="status"
          >
            <div className="mac-vibrancy-strong flex flex-col items-center gap-2.5 rounded-[16px] border-2 border-dashed border-[var(--accent)] px-12 py-10 text-center shadow-[var(--shadow-sheet)]">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                <UploadCloud size={24} />
              </span>
              <strong className="text-[15px] font-semibold text-[var(--ink-primary)]">
                松开即可导入音视频
              </strong>
              <span className="font-mono text-[11.5px] text-[var(--ink-tertiary)]">
                MP3 · M4A · WAV · FLAC · MP4 · MOV · MKV
              </span>
            </div>
          </div>
        )}

        {/* Collapsible Native Sidebar */}
        {sidebarCollapsed && isDesktop && (
          <>
            {sidebarRecorder}
            <CapsuleButton compact onClick={openFloating} />
          </>
        )}
        {!sidebarCollapsed && (
          <Sidebar
            width={sidebarWidth}
            onWidthChange={setSidebarWidth}
            onWidthCommit={(w) => localStorage.setItem("meeting-asr-sidebar-width", String(w))}
            onCollapse={toggleSidebar}
            isDesktop={isDesktop}
            surface={surface}
            dueCount={todos.items.filter(t => !t.done && t.due && t.due <= todos.today).length}
            onSurfaceChange={next => next === "todos" ? openTodos() : setSurface(next)}
            selected={selected}
            onSelectJob={(id) => void loadSelection({ kind: "job", id })}
            onSelectMeeting={(id) => void loadSelection({ kind: "meeting", id })}
            onOpenStudio={() => {
              setSurface("library");
              setSelected(null);
            }}
            filterMode={filterMode}
            onFilterModeChange={setFilterMode}
            listQuery={listQuery}
            onListQueryChange={setListQuery}
            collectionJobs={collectionJobs}
            nonCollectionJobs={nonCollectionJobs}
            standaloneJobs={standaloneJobs}
            runningCount={runningCount}
            projects={projects}
            meetings={meetings}
            legacyExpanded={legacyExpanded}
            existingResultsLoading={existingResultsLoading}
            onLoadLegacyResults={() => void loadExistingResults()}
            collapsedFolders={collapsedFolders}
            onToggleFolder={toggleFolder}
            selectedJobIds={selectedJobIds}
            onToggleJobSelection={toggleJobSelection}
            onClearSelection={() => {
              setSelectedJobIds([]);
              setBulkProjectId("");
            }}
            bulkProjectId={bulkProjectId}
            onBulkProjectIdChange={setBulkProjectId}
            onApplyBulkProject={(pid) => void applyBulkProject(pid)}
            onCreateProject={createProject}
            onRemoveProject={(p) => void removeProject(p)}
            onDeleteJob={(item) => void deleteJob(item)}
            onDeleteMeeting={(item) => void deleteMeeting(item)}
            onMoveJob={(item, pid) => void moveJob(item, pid)}
            recorder={sidebarRecorder}
            busy={busy}
            onOpenCommandPalette={() => setCommandOpen(true)}
            activeEngineLabel={activeEngineLabel}
            activeEngineIsCloud={activeEngineIsCloud}
            onOpenFloating={openFloating}
            onShutdown={() => void shutdown()}
          />
        )}

        {reading && (
          <div role="status" className="pointer-events-none fixed top-14 left-1/2 z-30 -translate-x-1/2 rounded-full border border-[var(--hairline)] bg-[var(--surface-elevated)] px-3 py-1 text-xs text-[var(--ink-secondary)] shadow-[var(--shadow-xs)]">
            正在读取记录…
          </div>
        )}
        {/* Primary Right Surface */}
        {surface === "todos" && <Todos model={todos} openMeeting={openMeeting}
          initialTab={todoTab} collapsed={sidebarCollapsed} expand={toggleSidebar}/>}
        {surface === "library" &&
          (!selected ? (
            <StudioHome
              todoPreview={<Todos model={todos} openMeeting={openMeeting} openAll={openTodos}/>}
              sidebarCollapsed={sidebarCollapsed}
              onExpandSidebar={toggleSidebar}
              isDesktop={isDesktop}
              activeEngineLabel={activeEngineLabel}
              activeEngineIsCloud={activeEngineIsCloud}
              onOpenEngines={() => setSurface("engines")}
              newTaskName={newTaskName}
              onNewTaskNameChange={setNewTaskName}
              sessionNotes={sessionNotes}
              onSessionNotesChange={handleSessionNotesChange}
              captureMode={captureMode}
              onCaptureModeChange={handleCaptureModeChange}
              nativeCaps={nativeCaps}
              audioDevices={audioDevices}
              selectedDeviceId={selectedDeviceId}
              onSelectDevice={handleSelectAudioDevice}
              onRefreshDevices={() => void refreshAudioDevices()}
              audioApps={audioApps}
              selectedAppBundleId={selectedAppBundleId}
              selectedAppName={selectedAppName}
              onSelectAudioApp={handleSelectAudioApp}
              onRefreshAudioApps={() => void refreshAudioApps()}
              isRecordingOrPaused={isRecordingOrPaused}
              floatingState={floatingState}
              liveLevels={liveLevels}
              startingRecording={startingRecording}
              busy={busy}
              onStartRecording={startSharedRecording}
              onTogglePauseRecording={() =>
                floatingChannel.current?.postMessage({ type: "toggle" })
              }
              onFinishRecording={() => floatingChannel.current?.postMessage({ type: "finish" })}
              onCancelRecording={cancelDesktopRecording}
              onWebSaveRecording={(file) => uploadFile(file, true)}
              onWebActiveChange={(active) => {
                recordingActive.current = active;
              }}
              onTriggerUpload={() => fileInputRef.current?.click()}
              onOpenCaptureModal={(mode) => {
                setUrlInput("");
                setCaptureModal(mode);
              }}
              recentJobs={nonCollectionJobs}
              onSelectJob={(id) => void loadSelection({ kind: "job", id })}
              onLoadLegacyResults={() => {
                setSidebarCollapsed(false);
                void loadExistingResults();
              }}
            />
          ) : (
            <TranscriptReader
              key={selected.kind + ":" + selected.id}
              sidebarCollapsed={sidebarCollapsed}
              onExpandSidebar={toggleSidebar}
              isDesktop={isDesktop}
              selected={selected}
              job={job}
              bundle={bundle}
              projects={projects}
              busy={busy}
              resume={resume}
              onResumeChange={setResume}
              onStartJob={() => void startJob()}
              onAssignProject={(pid) => void assignProject(pid)}
              onSaveTaskName={saveTaskName}
              onCopyText={copyText}
              downloadUrl={downloadUrl}
              onExport={exportFile}
              onOpenLocal={(fmt) => void openLocal(fmt)}
              aliasDraft={aliasDraft}
              onAliasDraftChange={setAliasDraft}
              onRefreshTranscript={refreshTranscript}
              correctionDraft={correctionDraft}
              onCorrectionDraftChange={setCorrectionDraft}
              onSaveCorrections={() => void saveCorrections()}
              audioUrl={audioUrl}
              audioRef={audioRef}
              currentTime={currentTime}
              audioDuration={audioDuration}
              isPlaying={isPlaying}
              playbackRate={playbackRate}
              onSeek={seek}
              onTogglePlay={toggleAudioPlay}
              onSkip={skipAudio}
              onCycleRate={cyclePlaybackRate}
              onTimeUpdate={setCurrentTime}
              onLoadedMetadata={setAudioDuration}
              onPlayStateChange={setIsPlaying}
              searchInputRef={transcriptSearchRef}
              aiSummaryConfig={aiSummaryConfig}
              summaryBusy={summaryJob === selected.id}
              otherSummaryBusy={!!summaryJob && summaryJob !== selected.id}
              progress={progress?.jobId === selected.id ? progress : null}
              onGenerateSummary={generateSummary}
              linkedAction={linkedAction}
              savingTodo={todos.busy}
              onToggleAction={toggleAction}
              onSaveJobNotes={saveJobNotes}
              onOpenEngines={() => setSurface("engines")}
            />
          ))}

        {surface === "engines" && (
          <EnginesView
            sidebarCollapsed={sidebarCollapsed}
            onExpandSidebar={toggleSidebar}
            onBack={() => setSurface("library")}
            isDesktop={isDesktop}
            activeEngineLabel={activeEngineLabel}
            activeEngineIsCloud={activeEngineIsCloud}
            modelCatalog={modelCatalog}
            modelError={modelError}
            onModelAction={(id, action) => void modelAction(id, action)}
            onAddLocalModel={addLocalModel}
            localModelBusy={localModelBusy}
            localModelError={localModelError}
            onClearLocalModelError={() => setLocalModelError("")}
            cloudStatus={cloudStatus}
            cloudProvider={cloudProvider}
            onSelectCloudProviderTab={(prov) => {
              setCloudProvider(prov);
              setCloudKey("");
              setCloudKeyName("");
              setCloudKeys([]);
              setCloudError("");
            }}
            cloudKeys={cloudKeys}
            cloudKeyName={cloudKeyName}
            onCloudKeyNameChange={setCloudKeyName}
            cloudKey={cloudKey}
            onCloudKeyChange={setCloudKey}
            qwenWorkspace={qwenWorkspace}
            onQwenWorkspaceChange={setQwenWorkspace}
            cloudError={cloudError}
            onClearCloudError={() => setCloudError("")}
            cloudBusy={cloudBusy}
            onCloudAction={cloudAction}
            aiSummaryConfig={aiSummaryConfig}
            aiSummaryBusy={aiSummaryBusy}
            gptActivity={gptActivity}
            onSaveAISummaryConfig={saveAISummaryConfig}
            onTestAISummaryConnection={testAISummaryConnection}
            onAskConfirm={askConfirmation}
          />
        )}

        {surface === "settings" && (
          <SettingsView
            sidebarCollapsed={sidebarCollapsed}
            onExpandSidebar={toggleSidebar}
            onBack={() => setSurface("library")}
            isDesktop={isDesktop}
            themePref={themePref}
            onThemePrefChange={setThemePref}
            accentColor={accentColor}
            onAccentChange={selectAccent}
            audioDevices={audioDevices}
            selectedDeviceId={selectedDeviceId}
            onSelectDevice={handleSelectAudioDevice}
            onRefreshDevices={() => void refreshAudioDevices()}
            recorderWidth={recorderWidth}
            onRecorderWidthChange={setRecorderWidth}
            onRecorderWidthCommit={(w) => void saveRecorderWidth(w)}
            minimizeRecorder={minimizeRecorder}
            onMinimizeRecorderChange={(enabled) => {
              localStorage.setItem("echonote-minimize-recorder", String(enabled));
              setMinimizeRecorder(enabled);
            }}
          />
        )}

        {/* Modals & Command Palette */}
        <CaptureModal
          mode={captureModal}
          urlInput={urlInput}
          taskName={newTaskName}
          busy={busy}
          onUrlChange={setUrlInput}
          onTaskNameChange={setNewTaskName}
          onClose={() => setCaptureModal(null)}
          onSubmit={() => void submitUrlCapture()}
        />

        <ConfirmDialog
          message={confirmation?.message || null}
          onResolve={resolveConfirmation}
        />

        <CommandPalette
          open={commandOpen}
          onOpenChange={setCommandOpen}
          jobs={nonCollectionJobs}
          isDesktop={isDesktop}
          isRecordingOrPaused={isRecordingOrPaused}
          activeEngineLabel={activeEngineLabel}
          darkMode={darkMode}
          onStartOrFinishRecord={() => {
            if (isDesktop) {
              if (isRecordingOrPaused) floatingChannel.current?.postMessage({ type: "finish" });
              else startSharedRecording();
            } else {
              setSurface("library");
              setSelected(null);
            }
          }}
          onOpenStudio={() => {
            setSurface("library");
            setSelected(null);
          }}
          onOpenFloating={openFloating}
          onUploadFile={() => fileInputRef.current?.click()}
          onOpenUrl={() => {
            setUrlInput("");
            setCaptureModal("url");
          }}
          onOpenCollection={() => {
            setUrlInput("");
            setCaptureModal("collection");
          }}
          onOpenEngines={() => setSurface("engines")}
          onOpenTodos={() => openTodos()}
          onOpenSettings={() => setSurface("settings")}
          onToggleTheme={() => setThemePref(darkMode ? "light" : "dark")}
          onSelectJob={(id) => void loadSelection({ kind: "job", id })}
        />
      </div>
    </TooltipProvider>
  );
}
