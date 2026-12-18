import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as SliderPrimitive from "@radix-ui/react-slider";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/utils";

const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-medium select-none",
    "transition-[background-color,color,border-color,opacity,scale] duration-150 ease-[var(--ease-out)]",
    "active:scale-[0.97] disabled:opacity-45 disabled:pointer-events-none cursor-pointer",
    "focus-visible:outline-2 focus-visible:outline-[var(--accent-ring)] focus-visible:outline-offset-1",
  ],
  {
    variants: {
      variant: {
        primary:
          "bg-[var(--accent)] text-white shadow-[0_1px_2px_rgba(0,0,0,0.12)] hover:brightness-105",
        secondary:
          "bg-[var(--surface-subtle)] text-[var(--ink-primary)] border border-[var(--hairline)] hover:bg-[var(--surface-active)]",
        ghost:
          "bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]",
        danger:
          "bg-[var(--danger)] text-white shadow-[0_1px_2px_rgba(0,0,0,0.12)] hover:brightness-105",
        "danger-ghost":
          "bg-transparent text-[var(--danger)] hover:bg-[var(--danger-soft)]",
        record:
          "bg-[var(--ink-primary)] text-[var(--surface-canvas)] shadow-[0_1px_2px_rgba(0,0,0,0.14)] hover:opacity-90",
        "recording-stop":
          "bg-[var(--rec-soft)] text-[var(--rec)] border border-[var(--rec)]/30 hover:bg-[var(--rec)] hover:text-white",
      },
      size: {
        xs: "h-6 px-2 text-[11.5px] rounded-[6px]",
        sm: "h-7 px-2.5 text-[12.5px] rounded-[6px]",
        md: "h-8 px-3 text-[13px] rounded-[7px]",
        lg: "h-9 px-4 text-[13.5px] rounded-[8px]",
        icon: "h-7 w-7 p-0 rounded-[6px]",
        "icon-sm": "h-6 w-6 p-0 rounded-[5px]",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "md",
    },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex items-center justify-center px-1.5 h-[18px] text-[10.5px] font-medium font-sans",
        "rounded-[4px] bg-[var(--surface-subtle)] text-[var(--ink-tertiary)] border border-[var(--hairline)]",
        "leading-none tracking-tight shrink-0",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

export function StatusDot({
  status,
  className,
}: {
  status: string;
  className?: string;
}) {
  const color =
    status === "completed" || status === "local" || status === "ready"
      ? "bg-[var(--ok)]"
      : status === "running" || status === "queued"
        ? "bg-[var(--warn)] mac-pulse-dot"
        : status === "failed" || status === "error" || status === "recording"
          ? "bg-[var(--rec)]"
          : status === "cloud"
            ? "bg-[var(--accent)]"
            : "bg-[var(--ink-tertiary)]";

  return (
    <span
      aria-hidden="true"
      className={cn("inline-block w-[7px] h-[7px] rounded-full shrink-0", color, className)}
    />
  );
}

export function BrandGlyph({ className }: { className?: string }) {
  return (
    <img
      src="/echonote-icon.svg"
      className={cn("size-[22px] shrink-0", className)}
      alt=""
      draggable={false}
    />
  );
}

export const TooltipProvider = TooltipPrimitive.Provider;

export function MacTooltip({
  content,
  shortcut,
  children,
  side = "bottom",
}: {
  content: string;
  shortcut?: string;
  children: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
}) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className={cn(
            "z-50 inline-flex items-center gap-1.5 px-2 py-1 text-[11.5px] font-medium rounded-[6px]",
            "bg-[var(--ink-primary)] text-[var(--surface-canvas)] shadow-md select-none",
            "data-[state=delayed-open]:animate-[macPopoverIn_120ms_var(--ease-out)_both]",
          )}
        >
          <span>{content}</span>
          {shortcut && (
            <span className="opacity-65 text-[10.5px] font-mono">{shortcut}</span>
          )}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export function MacSwitch({
  checked,
  onCheckedChange,
  disabled,
  ariaLabel,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <SwitchPrimitive.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn(
        "relative inline-flex h-[20px] w-[34px] shrink-0 items-center rounded-full p-[2px]",
        "transition-colors duration-150 ease-[var(--ease-out)] cursor-pointer disabled:opacity-45",
        checked ? "bg-[var(--accent)]" : "bg-[var(--hairline-strong)]",
      )}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          "block h-[16px] w-[16px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.28)]",
          "transition-transform duration-150 ease-[var(--ease-out)]",
          checked ? "translate-x-[14px]" : "translate-x-0",
        )}
      />
    </SwitchPrimitive.Root>
  );
}

export function MacSlider({
  value,
  max,
  min = 0,
  step = 0.1,
  onValueChange,
  onValueCommit,
  ariaLabel,
  className,
}: {
  value: number;
  max: number;
  min?: number;
  step?: number;
  onValueChange: (val: number) => void;
  onValueCommit?: (val: number) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <SliderPrimitive.Root
      value={[Math.min(max, Math.max(min, value))]}
      min={min}
      max={max || 100}
      step={step}
      onValueChange={([v]) => onValueChange(v)}
      onValueCommit={onValueCommit ? ([v]) => onValueCommit(v) : undefined}
      aria-label={ariaLabel}
      className={cn(
        "group relative flex w-full touch-none select-none items-center h-5 cursor-pointer",
        className,
      )}
    >
      <SliderPrimitive.Track className="relative h-[4px] w-full grow overflow-hidden rounded-full bg-[var(--hairline-strong)]">
        <SliderPrimitive.Range className="absolute h-full rounded-full bg-[var(--accent)]" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        className={cn(
          "block h-3 w-3 rounded-full bg-white border border-black/15 shadow-[0_1px_3px_rgba(0,0,0,0.25)]",
          "transition-transform duration-120 ease-[var(--ease-out)]",
          "group-hover:scale-110 active:scale-95 focus-visible:outline-2 focus-visible:outline-[var(--accent-ring)]",
        )}
      />
    </SliderPrimitive.Root>
  );
}

export const MacPopover = PopoverPrimitive.Root;
export const MacPopoverTrigger = PopoverPrimitive.Trigger;

export function MacPopoverContent({
  children,
  className,
  align = "end",
  sideOffset = 6,
}: {
  children: ReactNode;
  className?: string;
  align?: "start" | "center" | "end";
  sideOffset?: number;
}) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "mac-popover-content mac-vibrancy-strong z-50 rounded-[10px] p-1.5",
          "border border-[var(--hairline)] text-[var(--ink-primary)]",
          className,
        )}
      >
        {children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  );
}

export const MacDialog = DialogPrimitive.Root;
export const MacDialogTitle = DialogPrimitive.Title;
export const MacDialogDescription = DialogPrimitive.Description;

export function MacDialogContent({
  children,
  className,
  onInteractOutside,
}: {
  children: ReactNode;
  className?: string;
  onInteractOutside?: (event: Event) => void;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="mac-dialog-overlay fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px]" />
      <DialogPrimitive.Content
        onInteractOutside={onInteractOutside}
        className={cn(
          "mac-dialog-content fixed left-1/2 top-1/2 z-50 w-[min(460px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2",
          "rounded-[12px] bg-[var(--surface-elevated)] border border-[var(--hairline)] p-5",
          "text-[var(--ink-primary)] focus:outline-none",
          className,
        )}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
