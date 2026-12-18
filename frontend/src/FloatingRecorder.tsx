import { useWindowTransition } from "./useWindowTransition";
import Island from "./Island";
import { isMacPlatform } from "./lib/api";
import { useEffect, useRef, useState } from "react";
import { GripVertical, Maximize2, Mic, Pause, Play, RotateCcw, Square, X } from "lucide-react";
import type { CaptureMode } from "./types";
import { ChevronDown } from "lucide-react";
import { invokeDesktop } from "./desktop";

type RecorderState = { status: string; elapsed: number; message: string };

export default function FloatingRecorder() {
  useWindowTransition(true);
  const [island, setIsland] = useState(() => isMacPlatform() && localStorage.getItem("echo-island") !== "off");
  const [width, setWidth] = useState(270);
  const [state, setState] = useState<RecorderState>({ status: "idle", elapsed: 0, message: "" });
  const [mode, setMode] = useState<CaptureMode>("mic");
  const [supported, setSupported] = useState(false);
  const [synced, setSynced] = useState(false);
  const [levels, setLevels] = useState<number[]>([0, 0, 0, 0, 0]);
  const [error, setError] = useState("");
  const channel = useRef<BroadcastChannel | null>(null);
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem("meeting-asr-theme");
    if (saved === "dark" || saved === "light") return saved;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });
  const [dismissedMessage, setDismissedMessage] = useState("");
  const [accent, setAccent] = useState(() => localStorage.getItem("meeting-asr-accent") || "#0a66c2");

  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === "echo-island") setIsland(isMacPlatform() && event.newValue !== "off");
      if (event.key === "meeting-asr-theme")
        setTheme(event.newValue === "dark" ? "dark" : "light");
      if (event.key === "meeting-asr-accent" && event.newValue) setAccent(event.newValue);
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);

  useEffect(() => {
    if (state.status !== "success") return;
    const timer = window.setTimeout(() => setDismissedMessage(state.message), 3500);
    return () => window.clearTimeout(timer);
  }, [state.status, state.message]);

  const send = (type: string) => channel.current?.postMessage({ type });
  const native = (action: string, width?: number, height?: number) =>
    invokeDesktop<void>("recorder_window_action", { action, width, height });

  useEffect(() => {
    const c = new BroadcastChannel("meeting-asr-floating-recorder");
    channel.current = c;
    c.onmessage = (event) => {
      if (event.data?.type === "source") {
        setMode(event.data.captureMode);
        setSupported(event.data.supported);
        setSynced(true);
      }
      if (event.data?.type === "state") {
        setState(event.data);
        if (event.data.status !== "recording") setLevels([0, 0, 0, 0, 0]);
      }
      if (event.data?.type === "levels" && Array.isArray(event.data.levels)) {
        const arr = event.data.levels as number[];
        setLevels([arr[0] || 0, arr[1] || 0, arr[3] || 0, arr[4] || 0, arr[6] || 0]);
      }
    };
    c.postMessage({ type: "sync" });
    const timer = window.setTimeout(() => c.postMessage({ type: "sync" }), 350);
    return () => {
      window.clearTimeout(timer);
      channel.current = null;
      c.close();
    };
  }, []);

  useEffect(() => {
    const resize = (value: number) => {
      if (!Number.isFinite(value) || value < 250 || value > 360) return;
      setWidth(value);
    };
    const saved = Number(localStorage.getItem("meeting-asr-recorder-width"));
    if (saved) resize(saved);
    void fetch("/api/ui-preferences")
      .then((response) => (response.ok ? response.json() : null))
      .then((value: { recorder_width: number } | null) => {
        if (value) resize(value.recorder_width);
      })
      .catch(() => undefined);
    const onStorage = (event: StorageEvent) => {
      if (event.key === "meeting-asr-recorder-width" && event.newValue)
        resize(Number(event.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    if (!island) void native(isMacPlatform() ? "classic" : "resize", width).catch(() => setError("窗口调整失败"));
  }, [island,width]);
  const action = (value: string) =>
    void native(value).catch(() => setError("窗口操作失败，请重试"));

  const recording = state.status === "recording" || state.status === "paused";
  const canSelect = ["idle", "success", "error"].includes(state.status);
  const label = { mic: "麦克风", system: "系统内录", dual: "双录" }[mode];
  const time = `${Math.floor(state.elapsed / 60).toString().padStart(2, "0")}:${(state.elapsed % 60).toString().padStart(2, "0")}`;
  const statusTitle =
    state.status === "transcribing"
      ? "转写中"
      : recording
        ? time
        : state.status === "requesting"
          ? "请求权限"
          : state.status === "saving"
            ? "保存中"
            : state.status === "success"
              ? dismissedMessage === state.message
                ? "EchoNote"
                : "已完成"
              : state.status === "error"
                ? "异常"
                : "EchoNote";

  const statusSub = recording
    ? state.status === "paused"
      ? "已暂停"
      : state.message || "录音中"
    : state.status === "transcribing"
      ? "语音识别"
      : state.status === "idle"
        ? "就绪"
        : "";

  if (island) return <Island {...{accent,width,levels,label,mode,supported,synced,recording,canSelect,time,statusTitle,state,send,action}}
    start={() => channel.current?.postMessage({type:"start",captureMode:mode})}
    select={captureMode => {setMode(captureMode);channel.current?.postMessage({type:"choose-source",captureMode});}}
    fallback={() => setIsland(false)} />;

  return (
    <main
      className="float-stage"
      data-theme={theme}
      data-status={state.status}
      style={{ "--user-float-accent": accent } as React.CSSProperties}
    >
      <section className="float-surface" aria-label="EchoNote 录音胶囊">
        <div className="float-pill">
          <button
            className="float-drag"
            aria-label="拖动"
            title="拖动"
            onMouseDown={(event) => {
              if (event.button === 0) action("drag");
            }}
          >
            <GripVertical size={13} />
          </button>

          <span
            className={`float-signal ${state.status === "transcribing" ? "is-processing" : ""}`}
            aria-hidden="true"
          >
            {[0, 1, 2, 3, 4].map((idx) => {
              const base = idx === 2 ? 12 : idx === 1 || idx === 3 ? 8 : 5;
              const liveHeight =
                state.status === "recording"
                  ? Math.round(4 + levels[idx] * 16)
                  : base;
              return <i key={idx} style={{ height: `${liveHeight}px` }} />;
            })}
          </span>

          <div className="float-copy" role="status">
            {canSelect ? (
              <label className="float-source" title="选择录音来源">
                {synced ? label : "连接中"} <ChevronDown size={11} />
                <select aria-label="录音来源" value={mode} disabled={!synced}
                  onChange={(e) => {
                    const captureMode = e.target.value as CaptureMode;
                    setMode(captureMode);
                    channel.current?.postMessage({ type: "choose-source", captureMode });
                  }}>
                  <option value="mic">麦克风</option>
                  <option value="system" disabled={!supported}>系统内录</option>
                  <option value="dual" disabled={!supported}>双录 · 麦克风 + 系统</option>
                </select>
              </label>
            ) : <strong>{statusTitle}</strong>}
            {recording ? <span title={statusSub}>{state.status === "paused" ? "已暂停" : label}</span>
              : canSelect && state.status !== "idle" ? <span>{statusTitle}</span>
              : !canSelect && statusSub && <span>{statusSub}</span>}
          </div>

          <button
            className="float-expand"
            aria-label="打开主窗口"
            title="打开主窗口"
            onClick={() => action("open_main")}
          >
            <Maximize2 size={13} />
          </button>

          {recording ? (
            <div className="float-controls">
              <button
                className="float-button"
                onClick={() => send("toggle")}
                aria-label={state.status === "paused" ? "继续" : "暂停"}
              >
                {state.status === "paused" ? <Play size={14} /> : <Pause size={14} />}
              </button>
              <button
                className="float-finish"
                onClick={() => send("finish")}
                aria-label="完成并转写"
              >
                <Square size={12} fill="currentColor" />
              </button>
            </div>
          ) : (
            <div className="float-controls">
              <button
                className="float-button"
                onClick={() => action("hide")}
                aria-label="隐藏"
              >
                <X size={15} />
              </button>
              {state.status === "error" ? (
                <button
                  className="float-finish"
                  onClick={() =>
                    state.message.includes("保存失败") ? send("retry") : action("open_main")
                  }
                  aria-label="重试"
                >
                  <RotateCcw size={14} />
                </button>
              ) : (
                canSelect && synced && (
                  <button
                    className="float-finish"
                    onClick={() => channel.current?.postMessage({ type: "start", captureMode: mode })}
                    disabled={state.status === "requesting" || state.status === "saving"}
                    aria-label="开始录音"
                  >
                    <Mic size={15} />
                  </button>
                )
              )}
            </div>
          )}
        </div>

        {(error ||
          (state.status === "error" &&
            state.message &&
            dismissedMessage !== state.message)) && (
          <div className="float-notice" role="status">
            <span>{error || state.message}</span>
            <button
              aria-label="关闭"
              onClick={() => {
                setError("");
                setDismissedMessage(state.message);
              }}
            >
              <X size={12} />
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
