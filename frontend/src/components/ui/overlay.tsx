import type { LucideIcon } from "lucide-react";
import { Info, X } from "lucide-react";
import { Dialog as RadixDialog, DropdownMenu, Popover, Tooltip as RadixTooltip } from "radix-ui";
import { type ReactNode, useRef } from "react";
import { cn } from "@/utils/format";
import { Button } from "./button";

export const floating = "z-50 rounded-lg border bg-surface shadow-float animate-fade";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  size?: "md" | "xl" | "drawer";
  children: ReactNode;
}
export function Dialog({ open, onOpenChange, title, description, size = "md", children }: DialogProps) {
  // Controlled dialogs can be opened from several places without a Radix Trigger.
  const opener = useRef<HTMLElement | null>(null);
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 animate-fade bg-midnight/50" />
        <RadixDialog.Content
          onOpenAutoFocus={() => {
            opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          }}
          onCloseAutoFocus={(event) => {
            const target = opener.current;
            if (target?.isConnected && target !== document.body) {
              event.preventDefault();
              target.focus({ preventScroll: true });
            }
          }}
          {...(description ? {} : { "aria-describedby": undefined })}
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[92dvh] w-full animate-rise flex-col rounded-t-lg border bg-surface shadow-modal sm:inset-0 sm:m-auto sm:h-fit sm:max-h-[90dvh] sm:w-[calc(100vw-2rem)] sm:rounded-lg",
            size === "xl" ? "sm:max-w-6xl" : "sm:max-w-xl",
            size === "drawer" && "left-auto! m-0! h-dvh! max-h-dvh! max-w-md rounded-none!",
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b px-5 py-3.5">
            <div className="min-w-0">
              <RadixDialog.Title className="text-lg font-semibold">{title}</RadixDialog.Title>
              {description && <RadixDialog.Description className="mt-0.5 text-sm text-muted">{description}</RadixDialog.Description>}
            </div>
            <RadixDialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close" className="-mt-1 -mr-2">
                <X />
              </Button>
            </RadixDialog.Close>
          </div>
          <div className="min-h-0 overflow-y-auto">{children}</div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

interface ConfirmProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  action: string;
  danger?: boolean;
  pending?: boolean;
  onConfirm: () => void;
}
export function ConfirmDialog({ open, onOpenChange, title, description, action, danger, pending, onConfirm }: ConfirmProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} description={description}>
      <div className="flex justify-end gap-2 px-5 py-4">
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button variant={danger ? "danger" : "primary"} loading={pending} onClick={onConfirm}>
          {action}
        </Button>
      </div>
    </Dialog>
  );
}

/** Names an icon-only control on hover and focus. The control still needs its own accessible name. */
export function Tooltip({ label, side = "right", children }: { label: string; side?: "right" | "bottom" | "top"; children: ReactNode }) {
  return (
    <RadixTooltip.Provider delayDuration={250}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content side={side} sideOffset={8} className="z-50 animate-fade rounded-md bg-midnight px-2.5 py-1.5 text-xs font-medium text-white shadow-float">
            {label}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}

/** Opens a short definition on click, so it also works by touch and keyboard. */
export function Explain({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={`About ${label}`} className="-my-1 -ml-1 rounded-full p-1.5 text-muted transition-colors hover:text-teal data-[state=open]:text-teal">
        <Info className="size-3.5" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content sideOffset={4} collisionPadding={12} className={cn(floating, "max-w-72 px-3.5 py-3 text-sm font-normal text-ink")}>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export interface MenuItem {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}
export function Menu({ trigger, header, items }: { trigger: ReactNode; header?: ReactNode; items: MenuItem[] }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} collisionPadding={8} className={cn(floating, "min-w-52 p-1 text-sm")}>
          {header && (
            <>
              <div className="px-2.5 py-2">{header}</div>
              <DropdownMenu.Separator className="-mx-1 my-1 h-px bg-line" />
            </>
          )}
          {items.map(({ label, icon: Icon, onSelect }) => (
            <DropdownMenu.Item key={label} onSelect={onSelect} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 outline-none data-highlighted:bg-sunken">
              <Icon className="size-4 text-muted" aria-hidden />
              {label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
