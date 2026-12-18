import { useState } from "react";
import { Cpu, FolderOpen, X } from "lucide-react";
import { invokeDesktop } from "../desktop";
import {
  Button,
  MacDialog,
  MacDialogContent,
  MacDialogDescription,
  MacDialogTitle,
} from "./ui/primitives";

type Props = {
  open: boolean;
  busy: boolean;
  error: string;
  onClose: () => void;
  onAdd: (name: string, source: "local" | "huggingface", location: string) => Promise<boolean>;
};

export function LocalModelDialog({ open, busy, error, onClose, onAdd }: Props) {
  const [source, setSource] = useState<"local" | "huggingface">("huggingface");
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [pickerError, setPickerError] = useState("");

  const pick = async () => {
    setPickerError("");
    try {
      const result = await invokeDesktop<string | null>("pick_model_folder");
      if (result) setLocation(result);
    } catch {
      setPickerError("无法打开系统选择器，可手动粘贴目录路径");
    }
  };

  return (
    <MacDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <MacDialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void onAdd(name.trim(), source, location.trim()).then((ok) => {
              if (ok) onClose();
            });
          }}
          className="flex flex-col gap-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[var(--accent-soft)] text-[var(--accent)]">
                <Cpu size={14} />
              </span>
              <div>
                <MacDialogTitle className="text-[14.5px] font-semibold tracking-[-0.01em]">
                  添加本地 MLX 模型
                </MacDialogTitle>
                <MacDialogDescription className="text-[11.5px] text-[var(--ink-tertiary)]">
                  支持 Hugging Face 仓库或本地权重文件夹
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

          <div
            className="grid grid-cols-2 rounded-[8px] bg-[var(--surface-subtle)] p-[3px] border border-[var(--hairline)]"
            role="group"
            aria-label="模型来源"
          >
            {(
              [
                ["huggingface", "Hugging Face"],
                ["local", "本地目录"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={source === key}
                onClick={() => {
                  setSource(key);
                  setLocation("");
                }}
                className={
                  "h-7 rounded-[6px] text-[12.5px] font-medium transition-[background-color,color,box-shadow] duration-150 cursor-pointer " +
                  (source === key
                    ? "bg-[var(--surface-elevated)] text-[var(--ink-primary)] shadow-[var(--shadow-xs)]"
                    : "text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]")
                }
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[var(--ink-secondary)]">显示名称</span>
              <input
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如：Qwen3-ASR 1.7B"
                maxLength={80}
                disabled={busy}
                className="h-8 rounded-[7px] bg-[var(--surface-subtle)] border border-[var(--hairline)] px-2.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
                {source === "local" ? "模型目录路径" : "Hugging Face Repo ID"}
              </span>
              <div className="flex items-center gap-2">
                <input
                  value={location}
                  onChange={(event) => setLocation(event.target.value)}
                  placeholder={
                    source === "local" ? "/path/to/model" : "mlx-community/Qwen3-ASR-1.7B-bf16"
                  }
                  disabled={busy}
                  className="h-8 flex-1 min-w-0 rounded-[7px] bg-[var(--surface-subtle)] border border-[var(--hairline)] px-2.5 text-[12.5px] font-mono text-[var(--ink-primary)] placeholder:font-sans placeholder:text-[var(--ink-tertiary)] focus:border-[var(--accent)] focus:outline-none"
                />
                {source === "local" && (
                  <Button variant="secondary" size="md" onClick={() => void pick()} disabled={busy}>
                    <FolderOpen size={13} /> 浏览
                  </Button>
                )}
              </div>
            </label>
          </div>

          {(error || pickerError) && (
            <p
              className="rounded-[7px] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]"
              role="alert"
            >
              {error || pickerError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={busy || !name.trim() || !location.trim()}
            >
              {busy ? "添加中…" : source === "huggingface" ? "添加并下载" : "添加模型"}
            </Button>
          </div>
        </form>
      </MacDialogContent>
    </MacDialog>
  );
}
