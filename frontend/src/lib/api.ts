import { invokeDesktop } from "../desktop";
import type { CloudProvider } from "../types";

export const API = import.meta.env.VITE_API_BASE || "";

export const CLOUD_NAMES: Record<CloudProvider, string> = {
  deepgram: "Deepgram Nova-3",
  openai: "OpenAI GPT-Transcribe",
  groq: "Groq Whisper V3 Turbo",
  qwen: "阿里云百炼 Qwen-Audio",
};

export const CLOUD_TAGS: Record<CloudProvider, string> = {
  deepgram: "多语言 · 高速流式",
  openai: "高精度 · ≤ 25 MB",
  groq: "极速 Whisper · ≤ 25 MB",
  qwen: "中文专优 · ≤ 5 分钟",
};

export const ACCENT_PRESETS = [
  { name: "经典蓝", hex: "#0A66C2" },
  { name: "湖水青", hex: "#2B6E8C" },
  { name: "松针绿", hex: "#2F7A5F" },
  { name: "暖琥珀", hex: "#B4691E" },
  { name: "靛紫檀", hex: "#6B529E" },
  { name: "纯石墨", hex: "#4B5563" },
];

export const SPEAKER_COLORS = [
  "#0A66C2",
  "#2F7A5F",
  "#B4691E",
  "#7C4DFF",
  "#C04851",
  "#0E7C7B",
];

export function speakerToneIndex(speaker: string): number {
  if (!speaker || speaker === "Unknown") return -1;
  let hash = 0;
  for (let i = 0; i < speaker.length; i += 1) {
    hash = (hash * 31 + speaker.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % SPEAKER_COLORS.length;
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(API + path, init);
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = await response.json();
      detail = body.detail || detail;
    } catch {
      // Keep HTTP status text
    }
    throw new Error(detail);
  }
  return response.json() as Promise<T>;
}

export function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function formatTime(value: number): string {
  const total = Math.max(0, Math.round(value));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatShortDate(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isToday) {
    return date.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function statusText(status: string): string {
  const labels: Record<string, string> = {
    uploaded: "待转写",
    queued: "排队中",
    running: "识别中",
    completed: "已完成",
    failed: "失败",
    interrupted: "已中断",
  };
  return labels[status] || status;
}

export function isMacPlatform(): boolean {
  return typeof navigator !== "undefined" && navigator.platform.toLowerCase().includes("mac");
}

export function isDesktopMode(): boolean {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).has("desktop");
}

export function startMainWindowDrag(event: React.MouseEvent): void {
  if (!isDesktopMode() || event.button !== 0) return;
  const target = event.target as HTMLElement | null;
  if (
    target?.closest("button, input, select, textarea, a, [role='button'], [data-no-drag]")
  ) {
    return;
  }
  void invokeDesktop("main_window_action", { action: "drag" }).catch(() => undefined);
}

export function toggleMainWindowMaximize(event: React.MouseEvent): void {
  if (!isDesktopMode()) return;
  const target = event.target as HTMLElement | null;
  if (
    target?.closest("button, input, select, textarea, a, [role='button'], [data-no-drag]")
  ) {
    return;
  }
  void invokeDesktop("main_window_action", { action: "toggle_maximize" }).catch(() => undefined);
}
