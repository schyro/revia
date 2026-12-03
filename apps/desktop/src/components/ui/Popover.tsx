import { useImperativeHandle, useState, type MouseEvent, type ReactNode, type Ref, type RefObject } from "react";
import {
  autoUpdate,
  flip,
  FloatingFocusManager,
  FloatingPortal,
  offset,
  safePolygon,
  shift,
  useClick,
  useDismiss,
  useFloating,
  useHover,
  useInteractions,
  useRole,
  type Placement,
} from "@floating-ui/react";
import { ChevronRight } from "lucide-react";

type TriggerProps = Record<string, unknown> & { ref: (node: HTMLElement | null) => void };

/** Imperative handle of a Popover: opens (or moves) the same menu at a screen point. */
export type PopoverHandle = { openAt: (x: number, y: number) => void };

/**
 * An `onContextMenu` handler that opens the Popover behind `handle` at the cursor. Put it on a
 * row that holds the popover's trigger. It ignores events bubbling out of portalled popovers
 * and leaves the native menu alone while no popover is mounted (for example during a rename).
 */
export function openContextMenu(handle: RefObject<PopoverHandle | null>) {
  return (event: MouseEvent) => {
    if (!event.currentTarget.contains(event.target as Node) || !handle.current) return;
    event.preventDefault();
    event.stopPropagation();
    handle.current.openAt(event.clientX, event.clientY);
  };
}

/**
 * Click-to-open popover rendered in a portal. `trigger` receives props to spread
 * on the anchor element; `children` receives a `close` callback. A right-click opens the
 * same menu at the cursor: with `contextMenu` on the trigger itself, or on any other element
 * through `handleRef` and `openContextMenu`.
 */
export function Popover({
  trigger,
  children,
  placement = "bottom-start",
  className = "p-1",
  initialFocus,
  returnFocus,
  contextMenu,
  handleRef,
}: {
  trigger: (props: TriggerProps, open: boolean) => ReactNode;
  children: (close: () => void) => ReactNode;
  placement?: Placement;
  className?: string;
  initialFocus?: number;
  /** False when a menu action moves focus elsewhere, for example into an inline input. */
  returnFocus?: boolean;
  /** Also open on a right-click on the trigger. */
  contextMenu?: boolean;
  handleRef?: Ref<PopoverHandle>;
}) {
  const [open, setOpen] = useState(false);
  const [atPoint, setAtPoint] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: (next) => {
      // A click on the trigger anchors the menu to the trigger again.
      // setPositionReference(null) would drop the anchor entirely, so point it back at the trigger.
      if (next && atPoint) {
        setAtPoint(false);
        refs.setPositionReference(refs.domReference.current);
      }
      setOpen(next);
    },
    placement: atPoint ? "bottom-start" : placement,
    middleware: [offset(atPoint ? 2 : 6), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useClick(context),
    useDismiss(context),
    useRole(context, { role: "dialog" }),
  ]);

  const openAt = (x: number, y: number) => {
    refs.setPositionReference({
      getBoundingClientRect: () => ({ x, y, left: x, top: y, right: x, bottom: y, width: 0, height: 0 }),
    });
    setAtPoint(true);
    setOpen(true);
  };
  useImperativeHandle(handleRef, () => ({ openAt }));

  const contextProps = contextMenu ? { onContextMenu: openContextMenu({ current: { openAt } }) } : {};

  return (
    <>
      {trigger({ ref: refs.setReference, ...getReferenceProps(contextProps) }, open)}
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

/**
 * A menu row that opens a panel to its side on hover or click. The panel is not portalled:
 * it stays a DOM child of the parent popover, so using it is not an outside press.
 */
export function Submenu({ label, children }: { label: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: "right-start",
    middleware: [offset({ mainAxis: 8, crossAxis: -5 }), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([useHover(context, { handleClose: safePolygon() })]);

  return (
    <>
      <button
        type="button"
        ref={refs.setReference}
        aria-haspopup="true"
        aria-expanded={open}
        {...getReferenceProps({ onClick: () => setOpen(true) })}
        className={`flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] text-fg/90 hover:bg-hover ${
          open ? "bg-hover" : ""
        }`}
      >
        {label}
        <ChevronRight className="size-3.5 text-faint" />
      </button>
      {open && (
        <div
          ref={refs.setFloating}
          style={floatingStyles}
          {...getFloatingProps()}
          className="z-50 w-48 rounded-[12px] border border-line-strong bg-panel-2 p-1 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.45)]"
        >
          {children}
        </div>
      )}
    </>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-faint uppercase">{children}</div>;
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-line" />;
}
