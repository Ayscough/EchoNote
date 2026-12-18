import { useEffect, useRef, useState } from "react";
import { invokeDesktop } from "./desktop";
import type { CaptureMode } from "./types";

type Status =
  | "idle"
  | "requesting"
  | "recording"
  | "paused"
  | "saving"
  | "transcribing"
  | "error"
  | "success";

type NativeRecorderEvent = {
  type: "ready" | "target_state" | "levels" | "paused" | "resumed" | "stopped" | "cancelled" | "error";
  mode?: CaptureMode;
  levels?: number[];
  elapsed?: number;
  filename?: string;
  duration?: number;
  active?: boolean;
  process_count?: number;
  waiting?: boolean;
  code?: string;
  message?: string;
};

const DEVICE_STORAGE_KEY = "meeting-asr-audio-device";
const DEVICE_LABEL_STORAGE_KEY = "meeting-asr-audio-device-label";
const CAPTURE_MODE_STORAGE_KEY = "meeting-asr-capture-mode";
const TARGET_APP_BUNDLE_KEY = "meeting-asr-target-app-bundle";
const TARGET_APP_NAME_KEY = "meeting-asr-target-app-name";
const NOTES_STORAGE_KEY = "meeting-asr-session-notes";

function readCaptureMode(): CaptureMode {
  const saved = localStorage.getItem(CAPTURE_MODE_STORAGE_KEY);
  return saved === "system" || saved === "dual" || saved === "mic" ? saved : "mic";
}

export default function QuickRecorder({ owner = false }: { owner?: boolean }) {
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState("点击开始录音");
  const [elapsed, setElapsed] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const streamDeviceId = useRef<string>("");
  const audioCtx = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const levelRaf = useRef<number | null>(null);
  const levelChannel = useRef<BroadcastChannel | null>(null);
  const chunks = useRef<Blob[]>([]);
  const retained = useRef<File | null>(null);
  const retainedNativeFilename = useRef<string>("");
  const taskName = useRef("");
  const sessionNotes = useRef("");
  const activeCaptureMode = useRef<CaptureMode>("mic");
  const targetAppBundle = useRef("");
  const targetAppName = useRef("");
  const targetAppPid = useRef<number | null>(null);
  const targetStreamActive = useRef(true);
  const nativeActive = useRef(false);
  const nativePaused = useRef(false);
  const transcriptionJob = useRef("");
  const cancelled = useRef(false);
  const mounted = useRef(true);
  const started = useRef(0);
  const accumulated = useRef(0);
  const active = useRef(false);

  const pushLevels = (levels: number[]) => {
    try {
      levelChannel.current?.postMessage({ type: "levels", levels });
    } catch {
      // Ignore closed channel
    }
  };

  const stopMeter = () => {
    if (levelRaf.current !== null) {
      window.cancelAnimationFrame(levelRaf.current);
      levelRaf.current = null;
    }
    pushLevels([0, 0, 0, 0, 0, 0, 0]);
  };

  const startMeter = (source: MediaStream) => {
    stopMeter();
    try {
      const AudioContextCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextCtor) return;
      if (!audioCtx.current || audioCtx.current.state === "closed") {
        audioCtx.current = new AudioContextCtor();
      }
      if (audioCtx.current.state === "suspended") {
        void audioCtx.current.resume().catch(() => undefined);
      }
      const node = audioCtx.current.createAnalyser();
      node.fftSize = 64;
      node.smoothingTimeConstant = 0.65;
      const src = audioCtx.current.createMediaStreamSource(source);
      src.connect(node);
      analyser.current = node;
      const data = new Uint8Array(node.frequencyBinCount);
      let lastPush = 0;
      const tick = (now: number) => {
        if (!mounted.current || !analyser.current || !active.current || nativeActive.current) return;
        if (now - lastPush >= 55) {
          lastPush = now;
          analyser.current.getByteFrequencyData(data);
          const bins = [1, 2, 3, 5, 7, 10, 14];
          const levels = bins.map((idx) => {
            const raw = (data[idx] || 0) / 255;
            return Math.min(1, Math.pow(raw, 0.72));
          });
          pushLevels(levels);
        }
        levelRaf.current = window.requestAnimationFrame(tick);
      };
      levelRaf.current = window.requestAnimationFrame(tick);
    } catch {
      // Progressive enhancement
    }
  };

  const releaseStream = () => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    streamDeviceId.current = "";
  };

  useEffect(() => {
    const ch = new BroadcastChannel("meeting-asr-floating-recorder");
    levelChannel.current = ch;
    return () => {
      stopMeter();
      levelChannel.current = null;
      ch.close();
    };
  }, []);

  useEffect(() => {
    const resize = (value: number) => {
      if (Number.isFinite(value) && value >= 250 && value <= 360)
        void invokeDesktop("recorder_window_action", { action: "resize", width: value }).catch(
          () => undefined,
        );
    };
    void fetch("/api/ui-preferences")
      .then((response) => (response.ok ? response.json() : null))
      .then((value: { recorder_width: number } | null) => {
        if (value) resize(value.recorder_width);
      })
      .catch(() => undefined);
    const onStorage = (event: StorageEvent) => {
      if (event.key === "meeting-asr-recorder-width" && event.newValue)
        resize(Number(event.newValue));
      if (event.key === DEVICE_STORAGE_KEY && !active.current) {
        releaseStream();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const finalizeSavedJob = async (jobId: string) => {
    let startedJob = false;
    try {
      startedJob = (
        await fetch(`/api/jobs/${encodeURIComponent(jobId)}/start?resume=false`, {
          method: "POST",
        })
      ).ok;
    } catch {
      // Recording saved even if start fails
    }
    if (startedJob) transcriptionJob.current = jobId;
    const channel = new BroadcastChannel("meeting-asr-floating-recorder");
    channel.postMessage({ type: "saved", jobId, started: startedJob });
    channel.close();
    if (mounted.current) {
      setStatus(startedJob ? "transcribing" : "success");
      setMessage(startedJob ? "正在转写" : "已保存");
    }
  };

  const save = async (file: File) => {
    setStatus("saving");
    setMessage("正在保存录音…");
    try {
      const body = new FormData();
      body.append("file", file);
      if (taskName.current.trim()) body.append("task_name", taskName.current.trim());
      if (sessionNotes.current.trim()) body.append("notes", sessionNotes.current.trim());
      body.append("capture_mode", activeCaptureMode.current);
      const response = await fetch("/api/jobs", { method: "POST", body });
      if (!response.ok) throw new Error("保存失败");
      const job: { id: string } = await response.json();
      retained.current = null;
      active.current = false;
      await finalizeSavedJob(job.id);
    } catch {
      if (mounted.current) {
        setStatus("error");
        setMessage("保存失败，请重试");
      }
    }
  };

  const saveNativeRecording = async (filename: string) => {
    setStatus("saving");
    setMessage("正在导入原生录音…");
    try {
      let resolvedTaskName = taskName.current.trim();
      if (!resolvedTaskName && targetAppName.current && activeCaptureMode.current !== "mic") {
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, "0");
        const mm = String(now.getMinutes()).padStart(2, "0");
        resolvedTaskName = `${targetAppName.current} ${activeCaptureMode.current === "dual" ? "双轨" : "内录"} ${hh}:${mm}`;
      }
      const response = await fetch("/api/jobs/from-local-recording", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename,
          task_name: resolvedTaskName || null,
          notes: sessionNotes.current.trim() || null,
          capture_mode: activeCaptureMode.current,
        }),
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error((detail as { detail?: string }).detail || "保存原生录音失败");
      }
      const job: { id: string } = await response.json();
      retainedNativeFilename.current = "";
      active.current = false;
      nativeActive.current = false;
      await finalizeSavedJob(job.id);
    } catch (err) {
      retainedNativeFilename.current = filename;
      active.current = false;
      nativeActive.current = false;
      if (mounted.current) {
        setStatus("error");
        setMessage(err instanceof Error ? err.message : "保存原生录音失败，请重试");
      }
    }
  };

  // Listen to native macOS Core Audio Process Tap events dispatched by Tauri
  useEffect(() => {
    if (!owner) return;
    const onNativeEvent = (rawEvent: Event) => {
      const detail = (rawEvent as CustomEvent<NativeRecorderEvent>).detail;
      if (!detail || !mounted.current) return;

      switch (detail.type) {
        case "ready": {
          nativePaused.current = false;
          targetStreamActive.current = !detail.waiting;
          setStatus("recording");
          if (detail.waiting && targetAppName.current) {
            setMessage(`等待 ${targetAppName.current} 播放`);
          } else if (targetAppName.current && detail.mode !== "mic") {
            setMessage(
              detail.mode === "dual"
                ? `双轨·${targetAppName.current}`
                : `内录 ${targetAppName.current}`,
            );
          } else {
            setMessage(
              detail.mode === "dual"
                ? "双轨录音中"
                : detail.mode === "system"
                  ? "系统内录中"
                  : "录音中",
            );
          }
          break;
        }
        case "target_state": {
          if (!nativeActive.current) break;
          targetStreamActive.current = Boolean(detail.active);
          if (nativePaused.current || !targetAppName.current || activeCaptureMode.current === "mic") {
            break;
          }
          setMessage(
            detail.active
              ? activeCaptureMode.current === "dual"
                ? `双轨·${targetAppName.current}`
                : `内录 ${targetAppName.current}`
              : `等待 ${targetAppName.current} 播放`,
          );
          break;
        }
        case "levels": {
          if (!nativeActive.current || nativePaused.current) break;
          if (typeof detail.elapsed === "number") setElapsed(detail.elapsed);
          if (Array.isArray(detail.levels)) pushLevels(detail.levels);
          break;
        }
        case "paused": {
          nativePaused.current = true;
          stopMeter();
          if (typeof detail.elapsed === "number") setElapsed(detail.elapsed);
          setStatus("paused");
          setMessage("已暂停");
          break;
        }
        case "resumed": {
          nativePaused.current = false;
          setStatus("recording");
          if (targetAppName.current && activeCaptureMode.current !== "mic") {
            setMessage(
              targetStreamActive.current
                ? activeCaptureMode.current === "dual"
                  ? `双轨·${targetAppName.current}`
                  : `内录 ${targetAppName.current}`
                : `等待 ${targetAppName.current} 播放`,
            );
          } else {
            setMessage(
              activeCaptureMode.current === "dual"
                ? "双轨录音中"
                : activeCaptureMode.current === "system"
                  ? "系统内录中"
                  : "录音中",
            );
          }
          break;
        }
        case "stopped": {
          stopMeter();
          nativePaused.current = false;
          if (detail.filename) {
            void saveNativeRecording(detail.filename);
          } else {
            active.current = false;
            nativeActive.current = false;
            setStatus("error");
            setMessage("未生成录音文件");
          }
          break;
        }
        case "cancelled": {
          stopMeter();
          active.current = false;
          nativeActive.current = false;
          nativePaused.current = false;
          setStatus("idle");
          setMessage("已取消");
          break;
        }
        case "error": {
          stopMeter();
          active.current = false;
          nativeActive.current = false;
          nativePaused.current = false;
          setStatus("error");
          setMessage(detail.message || "原生系统录音失败");
          break;
        }
      }
    };

    window.addEventListener("echonote-native-recorder", onNativeEvent);
    return () => window.removeEventListener("echonote-native-recorder", onNativeEvent);
  }, [owner]);

  useEffect(() => {
    mounted.current = true;
    const warn = (event: BeforeUnloadEvent) => {
      if (active.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      mounted.current = false;
      cancelled.current = true;
      stopMeter();
      if (nativeActive.current) {
        void invokeDesktop("native_recorder_control", { action: "cancel" }).catch(() => undefined);
      }
      if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
      releaseStream();
      if (audioCtx.current && audioCtx.current.state !== "closed") {
        void audioCtx.current.close().catch(() => undefined);
      }
      window.removeEventListener("beforeunload", warn);
    };
  }, []);

  useEffect(() => {
    if (status !== "recording" || nativeActive.current) return;
    const timer = window.setInterval(
      () => setElapsed(Math.floor((accumulated.current + Date.now() - started.current) / 1000)),
      200,
    );
    return () => window.clearInterval(timer);
  }, [status]);

  useEffect(() => {
    if (status !== "transcribing" || !transcriptionJob.current) return;
    const timer = window.setInterval(() => {
      void fetch(`/api/jobs/${encodeURIComponent(transcriptionJob.current)}`)
        .then((response) => (response.ok ? response.json() : null))
        .then((job: { status: string; error?: string } | null) => {
          if (!job || !mounted.current) return;
          if (job.status === "completed") {
            transcriptionJob.current = "";
            setStatus("success");
            setMessage("转写完成");
          } else if (["failed", "interrupted"].includes(job.status)) {
            transcriptionJob.current = "";
            setStatus("error");
            setMessage(job.error || "转写失败");
          }
        })
        .catch(() => undefined);
    }, 1200);
    return () => window.clearInterval(timer);
  }, [status]);

  const acquireAudioStream = async (): Promise<MediaStream> => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      throw new Error("当前环境不支持录音");
    }
    const desiredDeviceId = localStorage.getItem(DEVICE_STORAGE_KEY) || "";
    if (stream.current && streamDeviceId.current === desiredDeviceId) {
      const tracks = stream.current.getAudioTracks();
      if (tracks.length > 0 && tracks.every((t) => t.readyState === "live")) {
        tracks.forEach((t) => {
          t.enabled = true;
        });
        return stream.current;
      }
    }
    releaseStream();

    let timedOut = false;
    let permissionTimer = 0;
    const constraints: MediaStreamConstraints = desiredDeviceId
      ? { audio: { deviceId: { ideal: desiredDeviceId } } }
      : { audio: true };

    const req = navigator.mediaDevices.getUserMedia(constraints).catch((err) => {
      if (desiredDeviceId) {
        return navigator.mediaDevices.getUserMedia({ audio: true });
      }
      throw err;
    });

    void req
      .then((lateStream) => {
        if (timedOut) lateStream.getTracks().forEach((track) => track.stop());
      })
      .catch(() => undefined);

    const source = await Promise.race([
      req,
      new Promise<never>((_, reject) => {
        permissionTimer = window.setTimeout(() => {
          timedOut = true;
          reject(new Error("麦克风权限请求超时，请检查系统设置"));
        }, 30000);
      }),
    ]).finally(() => window.clearTimeout(permissionTimer));

    source.getAudioTracks().forEach((track) => {
      track.onended = () => {
        if (stream.current === source) {
          stream.current = null;
          streamDeviceId.current = "";
        }
      };
    });
    stream.current = source;
    streamDeviceId.current = desiredDeviceId;
    return source;
  };

  const startNative = async (mode: CaptureMode) => {
    active.current = true;
    nativeActive.current = true;
    nativePaused.current = false;
    cancelled.current = false;
    setElapsed(0);
    setStatus("requesting");
    setMessage(mode === "mic" ? "正在检查麦克风权限…" : mode === "dual" ? "正在检查麦克风和系统音频权限…" : "正在检查系统音频权限…");

    const micLabel = localStorage.getItem(DEVICE_LABEL_STORAGE_KEY) || "";
    try {
      await invokeDesktop("native_recorder_start", {
        mode,
        micLabel: mode === "system" ? null : micLabel || null,
        targetBundleId: mode === "mic" ? null : targetAppBundle.current || null,
        targetPid: mode === "mic" ? null : targetAppPid.current,
      });
    } catch (err) {
      active.current = false;
      nativeActive.current = false;
      if (mounted.current) {
        setStatus("error");
        setMessage(err instanceof Error ? err.message : String(err || "无法启动原生录音"));
      }
    }
  };

  const start = async (requestedMode?: CaptureMode) => {
    if (active.current || retained.current || retainedNativeFilename.current) return;
    const mode = requestedMode || readCaptureMode();
    activeCaptureMode.current = mode;
    if (mode !== "mic" && !targetAppBundle.current) {
      targetAppBundle.current = localStorage.getItem(TARGET_APP_BUNDLE_KEY) || "";
      targetAppName.current = localStorage.getItem(TARGET_APP_NAME_KEY) || "";
    }

    // All macOS sources use the same native helper, independent of WebView visibility.
    if (mode !== "mic" || (new URLSearchParams(location.search).has("desktop") && /Mac/.test(navigator.platform))) {
      await startNative(mode);
      return;
    }

    const desiredDeviceId = localStorage.getItem(DEVICE_STORAGE_KEY) || "";
    const hasWarmStream = Boolean(
      stream.current &&
        streamDeviceId.current === desiredDeviceId &&
        stream.current.getAudioTracks().some((t) => t.readyState === "live"),
    );
    if (!hasWarmStream) {
      setStatus("requesting");
      setMessage("正在请求麦克风权限…");
    }
    setElapsed(0);
    accumulated.current = 0;
    active.current = true;
    nativeActive.current = false;
    cancelled.current = false;
    chunks.current = [];
    try {
      const source = await acquireAudioStream();
      if (!mounted.current || cancelled.current) {
        source.getAudioTracks().forEach((t) => {
          t.enabled = false;
        });
        return;
      }
      const mime = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      const current = new MediaRecorder(source, mime ? { mimeType: mime } : undefined);
      recorder.current = current;
      current.ondataavailable = (event) => {
        if (event.data.size) chunks.current.push(event.data);
      };
      current.onerror = () => {
        cancelled.current = true;
        active.current = false;
        stopMeter();
        releaseStream();
        if (mounted.current) {
          setStatus("error");
          setMessage("录音中断，请检查麦克风");
        }
      };
      current.onstop = () => {
        stopMeter();
        source.getAudioTracks().forEach((t) => {
          t.enabled = false;
        });
        recorder.current = null;
        if (cancelled.current || !mounted.current) {
          chunks.current = [];
          active.current = false;
          if (mounted.current) {
            setStatus("idle");
            setMessage("已取消");
          }
          return;
        }
        const type = current.mimeType || mime || "audio/webm";
        const blob = new Blob(chunks.current, { type });
        chunks.current = [];
        if (!blob.size) {
          active.current = false;
          setStatus("error");
          setMessage("未录制到声音");
          return;
        }
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const file = new File(
          [blob],
          `recording-${new Date().toISOString().replace(/[:.]/g, "-")}.${ext}`,
          { type },
        );
        retained.current = file;
        void save(file);
      };
      current.start(1000);
      started.current = Date.now();
      startMeter(source);
      setStatus("recording");
      setMessage("录音中");
    } catch (error) {
      active.current = false;
      stopMeter();
      releaseStream();
      if (!mounted.current) return;
      const name = error instanceof DOMException ? error.name : "";
      setStatus("error");
      setMessage(
        name === "NotAllowedError"
          ? "请在系统设置中允许麦克风权限"
          : name === "NotFoundError"
            ? "未检测到麦克风"
            : error instanceof Error
              ? error.message
              : "无法启动录音",
      );
    }
  };

  const togglePause = () => {
    if (nativeActive.current) {
      const action = nativePaused.current ? "resume" : "pause";
      void invokeDesktop("native_recorder_control", { action }).catch(() => undefined);
      return;
    }
    const current = recorder.current;
    if (!current) return;
    if (current.state === "recording") {
      current.pause();
      stopMeter();
      accumulated.current += Date.now() - started.current;
      setElapsed(Math.floor(accumulated.current / 1000));
      setStatus("paused");
      setMessage("已暂停");
    } else if (current.state === "paused") {
      current.resume();
      started.current = Date.now();
      if (stream.current) startMeter(stream.current);
      setStatus("recording");
      setMessage("录音中");
    }
  };

  const stop = (discard: boolean) => {
    if (nativeActive.current) {
      stopMeter();
      setStatus("saving");
      setMessage(discard ? "正在取消…" : "正在完成原生录音…");
      void invokeDesktop("native_recorder_control", {
        action: discard ? "cancel" : "stop",
      }).catch((err) => {
        active.current = false;
        nativeActive.current = false;
        if (mounted.current) {
          setStatus("error");
          setMessage(err instanceof Error ? err.message : "停止录音失败");
        }
      });
      return;
    }
    const current = recorder.current;
    if (!current || current.state === "inactive") return;
    cancelled.current = discard;
    stopMeter();
    setStatus("saving");
    setMessage(discard ? "正在取消…" : "正在保存…");
    current.stop();
  };

  useEffect(() => {
    const channel = new BroadcastChannel("meeting-asr-floating-recorder");
    channel.postMessage({ type: "state", status, elapsed, message });
    channel.onmessage = (event) => {
      if (event.data?.type === "sync")
        channel.postMessage({ type: "state", status, elapsed, message });
      if (event.data?.type === "device" && !active.current) {
        releaseStream();
      }
      if (
        event.data?.type === "start" &&
        (status === "idle" || status === "success" || status === "error") &&
        !active.current &&
        !retained.current &&
        !retainedNativeFilename.current
      ) {
        taskName.current = typeof event.data.taskName === "string" ? event.data.taskName : "";
        sessionNotes.current =
          typeof event.data.notes === "string"
            ? event.data.notes
            : localStorage.getItem(NOTES_STORAGE_KEY) || "";
        targetAppBundle.current =
          typeof event.data.targetBundleId === "string"
            ? event.data.targetBundleId
            : localStorage.getItem(TARGET_APP_BUNDLE_KEY) || "";
        targetAppName.current =
          typeof event.data.targetName === "string"
            ? event.data.targetName
            : localStorage.getItem(TARGET_APP_NAME_KEY) || "";
        targetAppPid.current =
          typeof event.data.targetPid === "number" && event.data.targetPid > 0
            ? event.data.targetPid
            : null;
        const reqMode =
          event.data.captureMode === "mic" ||
          event.data.captureMode === "system" ||
          event.data.captureMode === "dual"
            ? (event.data.captureMode as CaptureMode)
            : undefined;
        void start(reqMode);
      }
      if (event.data?.type === "retry" && status === "error") {
        if (retained.current) void save(retained.current);
        else if (retainedNativeFilename.current)
          void saveNativeRecording(retainedNativeFilename.current);
      }
      if (event.data?.type === "toggle" && (status === "recording" || status === "paused"))
        togglePause();
      if (event.data?.type === "finish" && (status === "recording" || status === "paused"))
        stop(false);
      if (event.data?.type === "cancel" && (status === "recording" || status === "paused"))
        stop(true);
    };
    return () => channel.close();
  }, [status, elapsed, message]);

  if (owner) return null;
  return null;
}
