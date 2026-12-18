import { useEffect, useRef, useState } from "react";
import { Mic, RotateCcw, Square, X } from "lucide-react";
import { Button } from "./ui/primitives";

type RecordingStatus = "idle" | "requesting" | "recording" | "saving" | "error";

type Props = {
  busy: boolean;
  deviceId?: string;
  onSave: (file: File) => Promise<boolean>;
  onActiveChange: (active: boolean) => void;
  onLevelsChange?: (levels: number[]) => void;
};

export function Recorder({ busy, deviceId, onSave, onActiveChange, onLevelsChange }: Props) {
  const [status, setStatus] = useState<RecordingStatus>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const audioCtx = useRef<AudioContext | null>(null);
  const raf = useRef<number | null>(null);
  const chunks = useRef<Blob[]>([]);
  const retained = useRef<File | null>(null);
  const cancelled = useRef(false);
  const mounted = useRef(true);
  const started = useRef(0);

  const stopMeter = () => {
    if (raf.current !== null) {
      window.cancelAnimationFrame(raf.current);
      raf.current = null;
    }
    onLevelsChange?.([0, 0, 0, 0, 0, 0, 0]);
  };

  const startMeter = (source: MediaStream) => {
    stopMeter();
    try {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      if (!audioCtx.current || audioCtx.current.state === "closed") {
        audioCtx.current = new Ctor();
      }
      if (audioCtx.current.state === "suspended") {
        void audioCtx.current.resume().catch(() => undefined);
      }
      const node = audioCtx.current.createAnalyser();
      node.fftSize = 64;
      node.smoothingTimeConstant = 0.65;
      audioCtx.current.createMediaStreamSource(source).connect(node);
      const data = new Uint8Array(node.frequencyBinCount);
      let last = 0;
      const tick = (now: number) => {
        if (!mounted.current || recorder.current?.state !== "recording") return;
        if (now - last >= 55) {
          last = now;
          node.getByteFrequencyData(data);
          const bins = [1, 2, 3, 5, 7, 10, 14];
          onLevelsChange?.(
            bins.map((idx) => Math.min(1, Math.pow((data[idx] || 0) / 255, 0.72))),
          );
        }
        raf.current = window.requestAnimationFrame(tick);
      };
      raf.current = window.requestAnimationFrame(tick);
    } catch {
      // Progressive enhancement
    }
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelled.current = true;
      stopMeter();
      onActiveChange(false);
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
      if (audioCtx.current && audioCtx.current.state !== "closed") {
        void audioCtx.current.close().catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    if (status !== "recording") return;
    const timer = window.setInterval(
      () => setElapsed(Math.floor((Date.now() - started.current) / 1000)),
      250,
    );
    return () => window.clearInterval(timer);
  }, [status]);

  const save = async (file: File) => {
    setStatus("saving");
    setError("");
    try {
      if (await onSave(file)) {
        retained.current = null;
        onActiveChange(false);
        if (mounted.current) setStatus("idle");
      } else if (mounted.current) {
        setError("保存失败，请重试");
        setStatus("error");
      }
    } catch {
      if (mounted.current) {
        setError("保存失败，请重试");
        setStatus("error");
      }
    }
  };

  const start = async () => {
    setError("");
    setStatus("requesting");
    cancelled.current = false;
    chunks.current = [];
    retained.current = null;
    onActiveChange(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        throw new Error("当前环境不支持麦克风录音");
      }
      const constraints: MediaStreamConstraints = deviceId
        ? { audio: { deviceId: { ideal: deviceId } } }
        : { audio: true };
      const currentStream = await navigator.mediaDevices.getUserMedia(constraints);
      if (!mounted.current || cancelled.current) {
        currentStream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = currentStream;
      const mimeType = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      const current = new MediaRecorder(currentStream, mimeType ? { mimeType } : undefined);
      recorder.current = current;
      current.ondataavailable = (event) => {
        if (event.data.size) chunks.current.push(event.data);
      };
      current.onerror = () => {
        cancelled.current = true;
        stopMeter();
        onActiveChange(false);
        currentStream.getTracks().forEach((track) => track.stop());
        if (mounted.current) {
          setError("录音中断，请检查麦克风");
          setStatus("error");
        }
      };
      current.onstop = () => {
        stopMeter();
        currentStream.getTracks().forEach((track) => track.stop());
        stream.current = null;
        recorder.current = null;
        if (cancelled.current || !mounted.current) {
          onActiveChange(false);
          chunks.current = [];
          return;
        }
        const mime = current.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunks.current, { type: mime });
        chunks.current = [];
        if (!blob.size) {
          onActiveChange(false);
          setError("未录制到声音");
          setStatus("error");
          return;
        }
        const extension = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
        const file = new File(
          [blob],
          `recording-${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`,
          { type: mime },
        );
        retained.current = file;
        void save(file);
      };
      current.start(1000);
      started.current = Date.now();
      setElapsed(0);
      setStatus("recording");
      startMeter(currentStream);
    } catch (reason) {
      onActiveChange(false);
      stopMeter();
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
      if (!mounted.current) return;
      const name = reason instanceof DOMException ? reason.name : "";
      setError(
        name === "NotAllowedError"
          ? "请在系统设置中允许麦克风权限"
          : name === "NotFoundError"
            ? "未检测到麦克风"
            : reason instanceof Error
              ? reason.message
              : "无法启动录音",
      );
      setStatus("error");
    }
  };

  const stop = (discard: boolean) => {
    cancelled.current = discard;
    stopMeter();
    if (recorder.current?.state === "recording") recorder.current.stop();
    if (discard) {
      onActiveChange(false);
      chunks.current = [];
      retained.current = null;
      setStatus("idle");
      setError("");
    } else {
      setStatus("saving");
    }
  };

  const time = `${Math.floor(elapsed / 60).toString().padStart(2, "0")}:${(elapsed % 60).toString().padStart(2, "0")}`;

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="text-[28px] font-semibold tracking-tight tabular-nums text-[var(--ink-primary)]" role="status">
        {status === "recording"
          ? time
          : status === "requesting"
            ? "请求权限…"
            : status === "saving"
              ? "保存中…"
              : "00:00"}
      </div>
      {error && (
        <p className="text-[12px] text-[var(--danger)]" role="alert">
          {error}
        </p>
      )}
      {status === "recording" ? (
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="md" onClick={() => stop(true)}>
            <X size={14} /> 取消
          </Button>
          <Button variant="recording-stop" size="md" onClick={() => stop(false)}>
            <Square size={12} fill="currentColor" /> 完成并转写
          </Button>
        </div>
      ) : status === "error" && retained.current ? (
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            disabled={busy}
            onClick={() => {
              retained.current = null;
              onActiveChange(false);
              setStatus("idle");
              setError("");
            }}
          >
            放弃
          </Button>
          <Button
            variant="primary"
            size="md"
            disabled={busy}
            onClick={() => retained.current && void save(retained.current)}
          >
            <RotateCcw size={13} /> 重试保存
          </Button>
        </div>
      ) : (
        <Button
          variant="record"
          size="lg"
          className="px-6 rounded-full"
          disabled={busy || status === "requesting" || status === "saving"}
          onClick={() => void start()}
        >
          <span className="h-2 w-2 rounded-full bg-[var(--rec)]" />
          <Mic size={14} /> 开始录音
        </Button>
      )}
    </div>
  );
}
