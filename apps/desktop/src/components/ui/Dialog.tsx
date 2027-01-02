import { useRef, type ReactNode } from "react";
import { FloatingFocusManager, FloatingOverlay, FloatingPortal, useDismiss, useFloating, useInteractions, useRole } from "@floating-ui/react";
import { X } from "lucide-react";
import { MOTION, usePresence } from "../../lib/motion";
import { useTranslation } from "../../lib/i18n";
import { matchesAction } from "../../lib/actions";
import { useClosablePanel } from "../../lib/panel-stack";

/**
 * Centered modal frame with a close button and no layout of its own. Escape, Mod+W and a
 * click outside call `onClose`. With `submitOnModEnter`, Mod+Enter presses the last enabled
 * primary button.
 */
export function Modal({
  open,
  onClose,
  label,
  children,
  width = 440,
  className = "",
  submitOnModEnter = false,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
  width?: number;
  className?: string;
  submitOnModEnter?: boolean;
}) {
  const t = useTranslation();
  useClosablePanel(open, onClose);
  const { refs, context } = useFloating({ open, onOpenChange: (next) => !next && onClose() });
  const { getFloatingProps } = useInteractions([
    useDismiss(context, {
      outsidePressEvent: "mousedown",
      // Toasts sit above the modal; pressing one of their buttons leaves it open.
      outsidePress: (event) => !(event.target instanceof Element && event.target.closest("[data-toaster]")),
    }),
    useRole(context, { role: "dialog" }),
  ]);
  const state = usePresence(open, MOTION.fast);
  // While closing, the dialog keeps showing what it showed when it was open: callers often
  // clear the data behind it at the same time.
  const content = useRef<ReactNode>(null);
  if (open) content.current = children;
  if (!state) return null;

  return (
    <FloatingPortal>
      {/* The blur stays fixed; only a tinted layer under the panel fades. */}
      <FloatingOverlay lockScroll className={`z-50 grid place-items-center p-6 backdrop-blur-[2px] ${state === "closing" ? "pointer-events-none" : ""}`}>
        <div aria-hidden data-state={state} className="m-backdrop absolute inset-0 bg-black/45" />
        <FloatingFocusManager context={context}>
          <div
            ref={refs.setFloating}
            {...getFloatingProps({
              onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
                if (!submitOnModEnter || !matchesAction(event.nativeEvent, "dialog.submit")) return;
                const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-dialog-submit]:not(:disabled)");
                const submit = buttons[buttons.length - 1];
                if (!submit) return;
                event.preventDefault();
                event.stopPropagation();
                submit.click();
              },
            })}
            aria-label={label}
            data-state={state}
            style={{ width: `min(${width}px, calc(100vw - 48px))` }}
            className={`m-dialog relative overflow-hidden rounded-[18px] border border-line-strong bg-panel text-fg shadow-[0_30px_80px_-30px_rgba(0,0,0,0.7)] ${className}`}
          >
            <button
              type="button"
              onClick={onClose}
              aria-label={t("common.close")}
              className="absolute top-3 right-3 z-10 grid size-7 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
            >
              <X className="size-4" />
            </button>
            {content.current}
          </div>
        </FloatingFocusManager>
      </FloatingOverlay>
    </FloatingPortal>
  );
}

/** Centered modal dialog with a title. Escape and a click outside call `onClose`; Mod+Enter presses its primary button. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  width = 440,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  width?: number;
}) {
  return (
    <Modal open={open} onClose={onClose} label={title} width={width} submitOnModEnter className="p-6 [background-image:var(--hero)]">
      <h2 className="pr-8 text-lg font-semibold tracking-tight">{title}</h2>
      <div className="mt-3">{children}</div>
    </Modal>
  );
}

export function PrimaryButton({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      data-dialog-submit
      onClick={onClick}
      disabled={disabled}
      className="bg-accent-gradient m-press inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3.5 py-2 text-[13px] font-semibold text-on-accent disabled:opacity-50"
    >
      {children}
    </button>
  );
}

/** Confirms something that cannot be undone, such as a permanent delete. Mod+Enter presses it like the primary button. */
export function DangerButton({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      data-dialog-submit
      onClick={onClick}
      disabled={disabled}
      className="m-press inline-flex items-center justify-center gap-1.5 rounded-[10px] bg-danger px-3.5 py-2 text-[13px] font-semibold text-on-danger disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function SecondaryButton({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-line-strong px-3.5 py-2 text-[13px] text-fg hover:bg-hover disabled:opacity-50 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}
