import { AlertTriangle } from "lucide-react";
import {
  Button,
  MacDialog,
  MacDialogContent,
  MacDialogDescription,
  MacDialogTitle,
} from "./ui/primitives";

type Props = {
  message: string | null;
  onResolve: (answer: boolean) => void;
};

export function ConfirmDialog({ message, onResolve }: Props) {
  return (
    <MacDialog
      open={Boolean(message)}
      onOpenChange={(next) => {
        if (!next) onResolve(false);
      }}
    >
      <MacDialogContent className="w-[min(380px,calc(100vw-32px))]">
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
              <AlertTriangle size={15} />
            </span>
            <div className="min-w-0">
              <MacDialogTitle className="text-[14px] font-semibold text-[var(--ink-primary)]">
                确认操作
              </MacDialogTitle>
              <MacDialogDescription className="mt-1 text-[13px] leading-relaxed text-[var(--ink-secondary)]">
                {message}
              </MacDialogDescription>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" autoFocus onClick={() => onResolve(false)}>
              取消
            </Button>
            <Button variant="danger" onClick={() => onResolve(true)}>
              确定
            </Button>
          </div>
        </div>
      </MacDialogContent>
    </MacDialog>
  );
}
