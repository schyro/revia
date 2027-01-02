import {
  createContext,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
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
import { MOTION, usePresence } from "../../lib/motion";
import { menuRows, onMenuKeyDown, onMenuPointerMove } from "./menu-keys";

/**
 * Entry animation variables for a floating panel at `placement`: it starts 4px towards its
 * anchor and grows from the corner nearest to it, so a flipped menu grows upward.
 */
export function enterFrom(placement: Placement, scale: number): CSSProperties {
  const [side, align] = placement.split("-") as [string, string | undefined];
  const vertical = side === "top" || side === "bottom";
  const along = align === "start" ? (vertical ? "left" : "top") : align === "end" ? (vertical ? "right" : "bottom") : "center";
  const across = { top: "bottom", bottom: "top", left: "right", right: "left" }[side] ?? "center";
  const shift = { top: [0, 4], bottom: [0, -4], left: [4, 0], right: [-4, 0] }[side] ?? [0, 0];
  return {
    "--m-x": `${shift[0]}px`,
    "--m-y": `${shift[1]}px`,
    "--m-scale": scale,
    transformOrigin: vertical ? `${along} ${across}` : `${across} ${along}`,
  } as CSSProperties;
}

/**
 * `autoUpdate` that leaves the panel where it is while its trigger is not rendered. A row's
 * "…" button shows only on hover, so it is gone while its menu still plays the exit; its empty
 * rectangle would send the menu to the window's corner.
 */
const followTrigger: typeof autoUpdate = (reference, floating, update, options) =>
  autoUpdate(
    reference,
    floating,
    () => {
      if (reference instanceof Element && reference.getClientRects().length === 0) return;
      update();
    },
    options,
  );

/** Which submenu of a popover is open, so one that closes because another opens skips its exit. */
const SubmenuGroup = createContext<{ active: string | null; setActive: (id: string | null) => void } | null>(null);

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
  const [activeSubmenu, setActiveSubmenu] = useState<string | null>(null);
  const state = usePresence(open, MOTION.fast);
  const close = () => setOpen(false);
  // While closing, the menu keeps showing what it showed when it was open.
  const content = useRef<ReactNode>(null);
  if (open) content.current = children(close);
  const { refs, floatingStyles, context, placement: resolved } = useFloating({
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
    whileElementsMounted: followTrigger,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useClick(context),
    useDismiss(context),
    useRole(context, { role: "dialog" }),
  ]);

  // A menu opened at a point (right-click, Shift+F10) gives focus back to what had it, since
  // its trigger may be hidden and unable to take focus. floating-ui would also take it from a
  // field the chosen action has just opened (a rename), so this runs after that field has it.
  const focusBefore = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open || !atPoint || returnFocus === false) return;
    return () => {
      const active = document.activeElement;
      if (active && active !== document.body && !refs.floating.current?.contains(active)) return;
      focusBefore.current?.focus({ preventScroll: true });
    };
  }, [open, atPoint, returnFocus, refs]);
  const openAt = (x: number, y: number) => {
    const active = document.activeElement;
    focusBefore.current = active instanceof HTMLElement && active !== document.body ? active : null;
    refs.setPositionReference({
      getBoundingClientRect: () => ({ x, y, left: x, top: y, right: x, bottom: y, width: 0, height: 0 }),
    });
    setAtPoint(true);
    setOpen(true);
  };
  useImperativeHandle(handleRef, () => ({ openAt }));

  const typeahead = useRef({ text: "", at: 0 });
  const pointer = useRef({});
  const menuProps = {
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (open) onMenuKeyDown(event, typeahead.current);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => onMenuPointerMove(event, pointer.current),
  };

  const contextProps = contextMenu ? { onContextMenu: openContextMenu({ current: { openAt } }) } : {};

  return (
    <>
      {trigger({ ref: refs.setReference, ...getReferenceProps(contextProps) }, open)}
      {state && (
        <FloatingPortal>
          <FloatingFocusManager
            context={context}
            modal={false}
            initialFocus={initialFocus}
            returnFocus={atPoint ? false : returnFocus}
          >
            {/* floating-ui positions the outer element with a transform; the inner one animates. */}
            <div ref={refs.setFloating} style={floatingStyles} {...getFloatingProps(menuProps)} className="z-50">
              <div
                data-menu
                data-state={state}
                style={enterFrom(resolved, 0.96)}
                className={`m-popover min-w-48 rounded-[12px] border border-line-strong bg-panel-2 text-fg shadow-[0_16px_40px_-12px_rgba(0,0,0,0.45)] ${className}`}
              >
                <SubmenuGroup.Provider value={{ active: activeSubmenu, setActive: setActiveSubmenu }}>{content.current}</SubmenuGroup.Provider>
              </div>
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}

/**
 * Shared look of menu rows. Keyboard focus looks like hover; while the keyboard moves through the
 * menu (`data-menu-keys`, see menu-keys.ts) the row under the resting pointer is not highlighted too.
 */
const rowClass =
  "flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] [&:not([data-menu-keys]_*)]:hover:bg-hover focus-visible:bg-hover";
/** A row that is highlighted anyway shows the focus with a ring. */
const focusRing = (highlighted: boolean) => (highlighted ? "bg-hover -outline-offset-2" : "outline-none");

/** A full-width row button for menus inside a Popover. */
export function MenuItem({
  onClick,
  children,
  danger,
  active,
  shortcut,
}: {
  onClick: () => void;
  children: ReactNode;
  danger?: boolean;
  active?: boolean;
  /** A key hint shown at the row's right edge, already formatted (see `actionHint`). */
  shortcut?: string;
}) {
  return (
    <button
      type="button"
      data-menu-row
      onClick={onClick}
      className={`${rowClass} ${danger ? "text-danger" : active ? "text-fg" : "text-fg/90"} ${focusRing(active === true)}`}
    >
      {children}
      {shortcut && (
        <kbd className="ml-auto shrink-0 pl-4 font-sans text-[11.5px] tracking-wide text-faint">{shortcut}</kbd>
      )}
    </button>
  );
}

/**
 * A menu row that opens a panel to its side on hover, click, Right or Enter. The panel is not portalled:
 * it stays a DOM child of the parent popover, so using it is not an outside press.
 */
export function Submenu({ label, children }: { label: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const group = useContext(SubmenuGroup);
  const state = usePresence(open, MOTION.fast);
  const groupRef = useRef(group);
  groupRef.current = group;
  useEffect(() => {
    if (open) groupRef.current?.setActive(id);
  }, [open, id]);
  const skipExit = state === "closing" && group?.active != null && group.active !== id;
  const { refs, floatingStyles, context, placement } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: "right-start",
    middleware: [offset({ mainAxis: 8, crossAxis: -5 }), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([useHover(context, { handleClose: safePolygon() })]);

  const focusFirst = useRef(false);
  useLayoutEffect(() => {
    const trigger = refs.domReference.current as HTMLElement | null;
    const panel = refs.floating.current;
    if (!open) {
      // The focus must not disappear with the panel.
      if (panel?.contains(document.activeElement)) trigger?.focus({ preventScroll: true });
      return;
    }
    if (focusFirst.current) focusFirstRow(panel);
    focusFirst.current = false;
    // Moving on to another row of the parent menu closes the submenu.
    const menu = trigger?.closest("[data-menu]");
    const onFocusIn = (event: Event) => {
      const target = event.target as Node;
      if (!trigger?.contains(target) && !refs.floating.current?.contains(target)) context.onOpenChange(false, event);
    };
    menu?.addEventListener("focusin", onFocusIn);
    return () => menu?.removeEventListener("focusin", onFocusIn);
    // `context` changes with every position; the listener only needs its latest setter.
  }, [open]);

  const onTriggerKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key !== "ArrowRight" && event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (open) return focusFirstRow(refs.floating.current);
    focusFirst.current = true;
    setOpen(true);
  };
  const onPanelKey = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (!open || event.defaultPrevented || event.nativeEvent.isComposing || !event.currentTarget.contains(target)) return;
    if (event.key !== "Escape" && !(event.key === "ArrowLeft" && target.matches("[data-menu-row]"))) return;
    event.preventDefault();
    // Escape would also close the whole menu.
    event.stopPropagation();
    context.onOpenChange(false, event.nativeEvent);
  };

  return (
    <>
      <button
        type="button"
        data-menu-row
        ref={refs.setReference}
        aria-haspopup="true"
        aria-expanded={open}
        {...getReferenceProps({ onClick: () => setOpen(true), onKeyDown: onTriggerKey })}
        className={`${rowClass} text-fg/90 ${open ? "bg-hover" : ""} outline-none`}
      >
        {label}
        <ChevronRight className="size-3.5 text-faint" />
      </button>
      {state && (
        <div ref={refs.setFloating} style={floatingStyles} {...getFloatingProps({ onKeyDown: onPanelKey })} className="z-50">
          <div
            data-menu
            data-state={state}
            data-skip-exit={skipExit || undefined}
            style={enterFrom(placement, 1)}
            className="m-popover w-48 rounded-[12px] border border-line-strong bg-panel-2 p-1 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.45)]"
          >
            {children}
          </div>
        </div>
      )}
    </>
  );
}

/** Focuses a submenu's first row; the panel is not in place yet, so nothing may scroll to it. */
function focusFirstRow(panel: HTMLElement | null) {
  const menu = panel?.querySelector("[data-menu]");
  if (menu) menuRows(menu)[0]?.focus({ preventScroll: true });
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pt-2 pb-1 text-[11px] font-semibold tracking-wider text-faint uppercase">{children}</div>;
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-line" />;
}
