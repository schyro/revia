import { useState, type ReactNode } from "react";
import {
  autoUpdate,
  flip,
  FloatingFocusManager,
  FloatingPortal,
  offset,
  shift,
  useClick,
  useDismiss,
  useFloating,
  useInteractions,
  useRole,
  type Placement,
} from "@floating-ui/react";

type TriggerProps = Record<string, unknown> & { ref: (node: HTMLElement | null) => void };

/**
 * Click-to-open popover rendered in a portal. `trigger` receives props to spread
 * on the anchor element; `children` receives a `close` callback.
 */
export function Popover({
  trigger,
  children,
  placement = "bottom-start",
  className = "p-1",
  initialFocus,
  returnFocus,
}: {
  trigger: (props: TriggerProps, open: boolean) => ReactNode;
  children: (close: () => void) => ReactNode;
  placement?: Placement;
  className?: string;
  initialFocus?: number;
  /** False when a menu action moves focus elsewhere, for example into an inline input. */
  returnFocus?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useClick(context),
    useDismiss(context),
    useRole(context, { role: "dialog" }),
  ]);

  return (
    <>
      {trigger({ ref: refs.setReference, ...getReferenceProps() }, open)}
      {open && (
        <FloatingPortal>
          <FloatingFocusManager context={context} modal={false} initialFocus={initialFocus} returnFocus={returnFocus}>
            <div
              ref={refs.setFloating}
              style={floatingStyles}
              {...getFloatingProps()}
              className={`z-50 min-w-48 rounded-[12px] border border-line-strong bg-panel-2 text-fg shadow-[0_16px_40px_-12px_rgba(0,0,0,0.45)] ${className}`}
            >
              {children(() => setOpen(false))}
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}

/** A full-width row button for menus inside a Popover. */
export function MenuItem({
  onClick,
  children,
  danger,
  active,
}: {
  onClick: () => void;
  children: ReactNode;
  danger?: boolean;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] hover:bg-hover ${
        danger ? "text-danger" : active ? "text-fg" : "text-fg/90"
      } ${active ? "bg-hover" : ""}`}
    >
      {children}
    </button>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-faint uppercase">{children}</div>;
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-line" />;
}
