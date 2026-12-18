import { KeyRound, X } from "lucide-react";
import {
  Button,
  MacDialog,
  MacDialogContent,
  MacDialogDescription,
  MacDialogTitle,
} from "./ui/primitives";

type Props = {
  open: boolean;
  provider: string;
  name: string;
  apiKey: string;
  busy: boolean;
  error: string;
  onNameChange: (value: string) => void;
  onKeyChange: (value: string) => void;
  onClose: () => void;
  onSave: () => Promise<boolean>;
};

export function CloudKeyDialog({
  open,
  provider,
  name,
  apiKey,
  busy,
  error,
  onNameChange,
  onKeyChange,
  onClose,
  onSave,
}: Props) {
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
            void onSave().then((saved) => {
              if (saved) onClose();
            });
          }}
          className="flex flex-col gap-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[var(--accent-soft)] text-[var(--accent)]">
                <KeyRound size={14} />
              </span>
              <div>
                <MacDialogTitle className="text-[14.5px] font-semibold tracking-[-0.01em]">
                  添加密钥 · {provider}
                </MacDialogTitle>
                <MacDialogDescription className="text-[11.5px] text-[var(--ink-tertiary)]">
                  密钥加密保存于本机 macOS 钥匙串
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
              <span className="text-[12px] font-medium text-[var(--ink-secondary)]">名称</span>
              <input
                autoFocus
                value={name}
                onChange={(event) => onNameChange(event.target.value)}
                placeholder="例如：个人主账户"
                maxLength={60}
                disabled={busy}
                className="h-8 rounded-[7px] bg-[var(--surface-subtle)] border border-[var(--hairline)] px-2.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-tertiary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[var(--ink-secondary)]">API Key</span>
              <input
                type="password"
                autoComplete="off"
                value={apiKey}
                onChange={(event) => onKeyChange(event.target.value)}
                placeholder="粘贴服务商 API Key"
                disabled={busy}
                className="h-8 rounded-[7px] bg-[var(--surface-subtle)] border border-[var(--hairline)] px-2.5 text-[13px] font-mono text-[var(--ink-primary)] placeholder:font-sans placeholder:text-[var(--ink-tertiary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </label>
          </div>

          {error && (
            <p
              className="rounded-[7px] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]"
              role="alert"
            >
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !name.trim() || !apiKey}>
              {busy ? "保存中…" : "保存密钥"}
            </Button>
          </div>
        </form>
      </MacDialogContent>
    </MacDialog>
  );
}
