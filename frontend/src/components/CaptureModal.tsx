import { Link2, ListMusic, X } from "lucide-react";
import { useMemo } from "react";
import {
  Button,
  MacDialog,
  MacDialogContent,
  MacDialogDescription,
  MacDialogTitle,
} from "./ui/primitives";

type Props = {
  mode: null | "url" | "collection";
  urlInput: string;
  taskName: string;
  busy: boolean;
  onUrlChange: (value: string) => void;
  onTaskNameChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
};

const SHARE_URL_RE = /https?:\/\/[^\s<>"'「」【】（）《》，。！？；：\u4e00-\u9fff]+/g;

function stripTrailingUrlPunctuation(raw: string): string {
  let value = raw.trim();
  while (value) {
    const last = value[value.length - 1];
    if (".;,!?\"'`".includes(last)) {
      value = value.slice(0, -1);
    } else if (last === ")" && (value.match(/\)/g)?.length || 0) > (value.match(/\(/g)?.length || 0)) {
      value = value.slice(0, -1);
    } else if (last === "]" && (value.match(/\]/g)?.length || 0) > (value.match(/\[/g)?.length || 0)) {
      value = value.slice(0, -1);
    } else if (last === "}" && (value.match(/\}/g)?.length || 0) > (value.match(/\{/g)?.length || 0)) {
      value = value.slice(0, -1);
    } else {
      break;
    }
  }
  return value;
}

function isMediaPreferredHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      isXhsHost(url) ||
      host === "bilibili.com" ||
      host.endsWith(".bilibili.com") ||
      host === "b23.tv" ||
      host.endsWith(".b23.tv") ||
      host.includes("youtube.com") ||
      host === "youtu.be"
    );
  } catch {
    return false;
  }
}

function extractPreviewUrl(raw: string): string {
  const matches = raw.match(SHARE_URL_RE);
  if (!matches || matches.length === 0) return "";
  const cleaned = matches
    .map(stripTrailingUrlPunctuation)
    .filter((candidate) => {
      try {
        const parsed = new URL(candidate);
        return (parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password;
      } catch {
        return false;
      }
    });
  if (cleaned.length === 0) return "";
  return cleaned.find(isMediaPreferredHost) || cleaned[0];
}

function isXhsHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "xiaohongshu.com" ||
      host.endsWith(".xiaohongshu.com") ||
      host === "xhslink.com" ||
      host.endsWith(".xhslink.com") ||
      host === "rednote.com" ||
      host.endsWith(".rednote.com")
    );
  } catch {
    return false;
  }
}

export function CaptureModal({
  mode,
  urlInput,
  taskName,
  busy,
  onUrlChange,
  onTaskNameChange,
  onClose,
  onSubmit,
}: Props) {
  const isCollection = mode === "collection";
  const previewUrl = useMemo(() => extractPreviewUrl(urlInput), [urlInput]);
  const hasShareBoilerplate =
    Boolean(previewUrl) && urlInput.trim().length > previewUrl.length + 2;
  const xhsDetected = Boolean(previewUrl) && isXhsHost(previewUrl);

  return (
    <MacDialog
      open={Boolean(mode)}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <MacDialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
          className="flex flex-col gap-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[var(--accent-soft)] text-[var(--accent)]">
                {isCollection ? <ListMusic size={14} /> : <Link2 size={14} />}
              </span>
              <div>
                <MacDialogTitle className="text-[14.5px] font-semibold tracking-[-0.01em]">
                  {isCollection ? "导入 B 站合集" : "从视频 / 音频链接导入"}
                </MacDialogTitle>
                <MacDialogDescription className="text-[11.5px] text-[var(--ink-tertiary)]">
                  {isCollection
                    ? "自动拉取合集或多 P 列表并按分集排队转写"
                    : "支持小红书分享文案/链接、Bilibili、YouTube、播客及直链音视频"}
                </MacDialogDescription>
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              disabled={busy}
              aria-label="关闭"
            >
              <X size={15} />
            </Button>
          </div>

          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
                {isCollection ? "合集 / 多 P 链接" : "媒体链接或分享文案"}
              </span>
              {isCollection ? (
                <input
                  autoFocus
                  value={urlInput}
                  onChange={(e) => onUrlChange(e.target.value)}
                  placeholder="https://space.bilibili.com/.../lists/..."
                  disabled={busy}
                  className="h-8 rounded-[7px] bg-[var(--surface-subtle)] border border-[var(--hairline)] px-2.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:border-[var(--accent)] focus:outline-none"
                />
              ) : (
                <textarea
                  autoFocus
                  rows={3}
                  value={urlInput}
                  onChange={(e) => onUrlChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      if (!busy && urlInput.trim()) onSubmit();
                    }
                  }}
                  placeholder="粘贴视频链接，或直接粘贴整段小红书分享文案"
                  disabled={busy}
                  className="min-h-[68px] resize-none rounded-[7px] bg-[var(--surface-subtle)] border border-[var(--hairline)] px-2.5 py-2 text-[13px] leading-relaxed text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:border-[var(--accent)] focus:outline-none"
                />
              )}

              {!isCollection && hasShareBoilerplate && (
                <div className="truncate rounded-[6px] bg-[var(--surface-subtle)] px-2.5 py-1 text-[11px] text-[var(--ink-secondary)]">
                  已识别链接：<span className="font-mono text-[var(--ink-primary)]">{previewUrl}</span>
                </div>
              )}

              {!isCollection && xhsDetected && (
                <p className="text-[11px] leading-relaxed text-[var(--ink-tertiary)]">
                  小红书链接极易被平台拦截（不读取账号 Cookie）；若提取失败，请切到首页「系统声音」→ 来源锁定你的浏览器直接内录（互不串音）。
                </p>
              )}
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
                自定义名称（可选）
              </span>
              <input
                value={taskName}
                onChange={(e) => onTaskNameChange(e.target.value)}
                placeholder={isCollection ? "留空自动使用合集标题" : "留空将自动从分享文案提取或使用默认命名"}
                disabled={busy}
                className="h-8 rounded-[7px] bg-[var(--surface-subtle)] border border-[var(--hairline)] px-2.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !urlInput.trim()}>
              {busy ? "解析中…" : isCollection ? "批量导入" : "提取并转写"}
            </Button>
          </div>
        </form>
      </MacDialogContent>
    </MacDialog>
  );
}
