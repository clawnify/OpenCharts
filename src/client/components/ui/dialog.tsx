import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as AlertPrimitive from "@radix-ui/react-alert-dialog";
import { cn } from "../../lib/utils";

// The overlay is the scroll container, so a tall form starts at the top and
// scrolls to its footer instead of clipping both ends.
const overlay =
  "fixed inset-0 z-50 overflow-y-auto bg-foreground/30 motion-safe:transition-opacity";
const panel =
  "relative w-full rounded-xl bg-surface p-5 shadow-floating focus-visible:outline-none";

export const Dialog = DialogPrimitive.Root;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={overlay}>
        <div className="flex min-h-full items-center justify-center p-4">
          <DialogPrimitive.Content
            className={cn(panel, "max-w-lg", className)}
            {...props}
          >
            {children}
          </DialogPrimitive.Content>
        </div>
      </DialogPrimitive.Overlay>
    </DialogPrimitive.Portal>
  );
}

export function DialogBody({ children }: { children: React.ReactNode }) {
  return <div className="min-h-0 min-w-0">{children}</div>;
}

export function DialogHeader({ children }: { children: React.ReactNode }) {
  return <div className="mb-4 grid gap-1">{children}</div>;
}

export function DialogTitle(
  props: React.ComponentProps<typeof DialogPrimitive.Title>,
) {
  return (
    <DialogPrimitive.Title
      className="text-[1.0625rem] font-semibold"
      {...props}
    />
  );
}

export function DialogDescription(
  props: React.ComponentProps<typeof DialogPrimitive.Description>,
) {
  return (
    <DialogPrimitive.Description className="text-sm text-muted" {...props} />
  );
}

export function DialogFooter({ children }: { children: React.ReactNode }) {
  return <div className="mt-5 flex justify-end gap-2">{children}</div>;
}

export const AlertDialog = AlertPrimitive.Root;
export const AlertDialogTrigger = AlertPrimitive.Trigger;
export const AlertDialogCancel = AlertPrimitive.Cancel;
export const AlertDialogAction = AlertPrimitive.Action;

export function AlertDialogContent({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <AlertPrimitive.Portal>
      <AlertPrimitive.Overlay className={overlay}>
        <div className="flex min-h-full items-center justify-center p-4">
          <AlertPrimitive.Content className={cn(panel, "max-w-sm")}>
            <div className="grid gap-1">
              <AlertPrimitive.Title className="text-[1.0625rem] font-semibold">
                {title}
              </AlertPrimitive.Title>
              <AlertPrimitive.Description className="text-sm text-muted">
                {description}
              </AlertPrimitive.Description>
            </div>
            <div className="mt-5 flex justify-end gap-2">{children}</div>
          </AlertPrimitive.Content>
        </div>
      </AlertPrimitive.Overlay>
    </AlertPrimitive.Portal>
  );
}
