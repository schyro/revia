import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useTranslation } from "../../lib/i18n";
import { dismissToast, pauseToasts, resumeToasts, useToasts } from "../../lib/toast";

/**
 * The toast stack, bottom center. The live region stays mounted while empty, so screen
 * readers announce what appears in it. A plain portal rather than a FloatingPortal:
 * open floating layers switch off the undo shortcuts and Escape of side panels.
 */
export function Toaster() {
  const t = useTranslation();
  const toasts = useToasts((s) => s.toasts);
  const region = useRef<HTMLDivElement>(null);

  // A focused button that leaves with its toast sends no blur.
  useEffect(() => {
    if (!region.current?.contains(document.activeElement)) resumeToasts("focus");
  }, [toasts]);

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-0 bottom-5 z-[60] flex justify-center px-4"
    >
      <div
        ref={region}
        // Pressing a toast button keeps an open row peek open (useSidePanelDismiss).
        data-toaster
        onPointerEnter={() => pauseToasts("hover")}
        onPointerLeave={() => resumeToasts("hover")}
        onFocus={() => pauseToasts("focus")}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) resumeToasts("focus");
        }}
        className="flex w-[min(440px,100%)] flex-col items-center gap-2"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`m-toast pointer-events-auto flex max-w-full items-center gap-2 rounded-[12px] border bg-panel py-2 pr-2 pl-3.5 text-[13px] shadow-[var(--shadow)] ${
              toast.tone === "error" ? "border-danger text-danger" : "border-line-strong text-fg"
            }`}
          >
            <span className="line-clamp-3 min-w-0 flex-1 break-words">{toast.message}</span>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  dismissToast(toast.id);
                  toast.action?.run();
                }}
                className="shrink-0 rounded-control px-2 py-1 font-semibold text-accent hover:bg-hover"
              >
                {toast.action.label}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label={t("common.dismiss")}
              className="grid size-6 shrink-0 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
            >
              <X className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>,
    document.body,
  );
}
