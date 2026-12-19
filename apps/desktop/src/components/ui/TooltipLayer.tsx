import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { autoUpdate, flip, FloatingPortal, offset, shift, useFloating } from "@floating-ui/react";
import { enterFrom } from "./Popover";

/** How long the pointer rests on an element before its tooltip appears. */
const OPEN_DELAY = 500;
/** Moving to another element this soon after a tooltip shows the next one at once. */
const GROUP_WINDOW = 300;

type Tip = { anchor: HTMLElement; text: string; keys: string | undefined; instant: boolean };

function tooltipAnchor(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>("[data-tooltip]") : null;
}

/** True when the element already shows `text` in full, so a tooltip would only repeat it. */
function alreadyShows(anchor: HTMLElement, text: string): boolean {
  if (anchor.textContent?.trim() !== text) return false;
  return ![anchor, ...anchor.querySelectorAll("*")].some((element) => element.scrollWidth > element.clientWidth && getComputedStyle(element).overflowX !== "visible");
}

/**
 * The app's tooltips. Mounted once; any element gets one with `data-tooltip="text"` and,
 * for a key hint, `data-tooltip-keys="Ctrl+K"` (see `actionHint`). One delegated listener
 * instead of a component per button keeps boards with hundreds of cards light.
 *
 * A tooltip is not an accessible name: icon buttons still need an `aria-label`.
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  const id = useId();
  const { refs, floatingStyles, placement } = useFloating({
    open: tip !== null,
    placement: "bottom",
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const shown = useRef(false);
  shown.current = tip !== null;

  useLayoutEffect(() => refs.setReference(tip?.anchor ?? null), [refs, tip?.anchor]);

  useEffect(() => {
    let timer: number | undefined;
    // The element under the pointer or focus; after a click it stays set without a tooltip,
    // so the tooltip does not come back until the pointer has left.
    let current: HTMLElement | null = null;
    let lastClosed = -Infinity;
    let lastKey = "";

    const close = () => {
      window.clearTimeout(timer);
      if (shown.current) lastClosed = performance.now();
      shown.current = false;
      setTip(null);
    };
    const enter = (anchor: HTMLElement | null) => {
      if (anchor === current) return;
      close();
      current = anchor;
      if (!anchor) return;
      const instant = performance.now() - lastClosed < GROUP_WINDOW;
      const open = () => {
        const text = anchor.dataset.tooltip;
        if (!text || !anchor.isConnected || alreadyShows(anchor, text)) return;
        shown.current = true;
        setTip({ anchor, text, keys: anchor.dataset.tooltipKeys, instant });
      };
      if (instant) open();
      else timer = window.setTimeout(open, OPEN_DELAY);
    };

    const onOver = (event: PointerEvent) => {
      // Touch has no hover, and a pressed button means a drag.
      if (event.pointerType !== "touch" && event.buttons === 0) enter(tooltipAnchor(event.target));
    };
    const onLeaveWindow = (event: PointerEvent) => {
      if (event.relatedTarget === null) enter(null);
    };
    const onKey = (event: KeyboardEvent) => {
      lastKey = event.key;
      close();
    };
    // Only when tabbing: focus that returns to a menu's button should not open its tooltip.
    const onFocus = (event: FocusEvent) => {
      if (lastKey === "Tab") enter(tooltipAnchor(event.target));
    };
    const onBlur = () => {
      if (lastKey === "Tab") enter(null);
    };
    const onPress = () => {
      lastKey = "";
      close();
    };

    // Capture: the app stops some of these events from bubbling.
    document.addEventListener("pointerover", onOver, true);
    document.addEventListener("pointerout", onLeaveWindow, true);
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocus, true);
    document.addEventListener("focusout", onBlur, true);
    document.addEventListener("scroll", close, true);
    window.addEventListener("blur", close);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", onOver, true);
      document.removeEventListener("pointerout", onLeaveWindow, true);
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocus, true);
      document.removeEventListener("focusout", onBlur, true);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
    };
  }, []);

  // While open: follow a changed text, and close when the element is removed or loses its tooltip.
  const anchor = tip?.anchor;
  useEffect(() => {
    if (!anchor) return;
    const observer = new MutationObserver(() => {
      const text = anchor.isConnected ? anchor.dataset.tooltip : undefined;
      setTip((now) => {
        if (now?.anchor !== anchor) return now;
        if (!text) return null;
        const keys = anchor.dataset.tooltipKeys;
        return text === now.text && keys === now.keys ? now : { ...now, text, keys };
      });
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-tooltip", "data-tooltip-keys"] });
    return () => observer.disconnect();
  }, [anchor]);

  // Screen readers get a text that says more than the element's own label.
  const describes = tip !== null && tip.text !== tip.anchor.getAttribute("aria-label");
  useEffect(() => {
    if (!anchor || !describes || anchor.hasAttribute("aria-describedby")) return;
    anchor.setAttribute("aria-describedby", id);
    return () => anchor.removeAttribute("aria-describedby");
  }, [anchor, describes, id]);

  if (!tip) return null;
  return (
    <FloatingPortal>
      {/* Above dialogs (z-50) and toasts (z-60). */}
      <div ref={refs.setFloating} style={floatingStyles} className="pointer-events-none z-[70]">
        <div
          key={tip.instant ? "instant" : "delayed"}
          id={id}
          role="tooltip"
          data-state={tip.instant ? undefined : "open"}
          style={enterFrom(placement, 0.98)}
          className="m-popover flex max-w-72 items-center gap-2 rounded-[8px] border border-line-strong bg-panel-2 px-2 py-1 text-[12px] leading-snug text-fg shadow-[0_8px_24px_-8px_rgba(0,0,0,0.45)]"
        >
          <span className="min-w-0 break-words whitespace-pre-line">{tip.text}</span>
          {tip.keys && <kbd className="shrink-0 font-sans text-[11.5px] tracking-wide text-faint">{tip.keys}</kbd>}
        </div>
      </div>
    </FloatingPortal>
  );
}
