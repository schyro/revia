import type { ReactNode } from "react";
import { FloatingFocusManager, FloatingOverlay, FloatingPortal, useDismiss, useFloating, useInteractions, useRole } from "@floating-ui/react";
import { X } from "lucide-react";

/** Centered modal dialog. Escape and a click outside call `onClose`. */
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
  const { refs, context } = useFloating({ open, onOpenChange: (next) => !next && onClose() });
  const { getFloatingProps } = useInteractions([useDismiss(context, { outsidePressEvent: "mousedown" }), useRole(context, { role: "dialog" })]);
  if (!open) return null;

  return (
    <FloatingPortal>
      <FloatingOverlay lockScroll className="z-50 grid place-items-center bg-black/45 p-6 backdrop-blur-[2px]">
        <FloatingFocusManager context={context}>
          <div
            ref={refs.setFloating}
            {...getFloatingProps()}
            aria-label={title}
            style={{ width }}
            className="relative max-w-full overflow-hidden rounded-[18px] border border-line-strong bg-panel p-6 text-fg shadow-[0_30px_80px_-30px_rgba(0,0,0,0.7)] [background-image:var(--hero)]"
          >
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="absolute top-3 right-3 grid size-7 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
            >
              <X className="size-4" />
            </button>
            <h2 className="pr-8 text-lg font-semibold tracking-tight">{title}</h2>
            <div className="mt-3">{children}</div>
          </div>
        </FloatingFocusManager>
      </FloatingOverlay>
    </FloatingPortal>
  );
}

export function PrimaryButton({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="bg-accent-gradient inline-flex items-center justify-center gap-1.5 rounded-[10px] px-3.5 py-2 text-[13px] font-semibold text-white shadow-[0_8px_20px_-10px_var(--accent)] disabled:opacity-50"
    >
      {children}
    </button>
  );
}

export function SecondaryButton({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-line-strong px-3.5 py-2 text-[13px] text-fg hover:bg-hover"
    >
      {children}
    </button>
  );
}
