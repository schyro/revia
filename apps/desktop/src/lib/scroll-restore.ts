import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useRouterState } from "@tanstack/react-router";

/*
 * Going back or forward returns to where the page was scrolled; a newly opened page starts at
 * the top. Positions are kept per history entry for as long as the window lives, like a
 * browser's. Each route marks its scroll container with `data-page-scroll`.
 */

/** How long a page that is still loading may take to grow to its old position. */
const RESTORE_TIMEOUT_MS = 5000;

const SCROLLER = "[data-page-scroll]";

/** Scroll positions by the history entry's key. */
const positions = new Map<string, number>();

/** What the user does to scroll or edit; it ends a restore that is still waiting for content. */
const TAKEOVER_EVENTS = ["wheel", "pointerdown", "keydown", "touchstart"] as const;

/**
 * Scrolls to `target` as soon as the page is tall enough, following it while it loads.
 * Returns a function that stops waiting; `onDone` runs when it ends by itself.
 */
export function restoreScroll(area: HTMLElement, target: number, onDone: () => void): () => void {
  const deadline = performance.now() + RESTORE_TIMEOUT_MS;
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const type of TAKEOVER_EVENTS) window.removeEventListener(type, finish, true);
  };
  const finish = () => {
    stop();
    onDone();
  };
  const step = () => {
    // Looked up every time: the container may mount later than this page's first frame.
    const scroller = area.querySelector<HTMLElement>(SCROLLER);
    if (scroller) {
      const reachable = Math.min(target, scroller.scrollHeight - scroller.clientHeight);
      if (Math.abs(scroller.scrollTop - reachable) > 1) scroller.scrollTop = reachable;
      if (reachable >= target) return finish();
    }
    if (performance.now() > deadline) return finish();
    frame = requestAnimationFrame(step);
  };
  for (const type of TAKEOVER_EVENTS) window.addEventListener(type, finish, { capture: true, passive: true });
  step();
  return stop;
}

/** Keeps and restores the scroll position of the page shown in `area`. */
export function useScrollRestore(area: RefObject<HTMLElement | null>): void {
  // The location changes before its page renders; the entry counts from the moment both match.
  const entry = useRouterState({
    select: (s) => (s.matches[s.matches.length - 1]?.pathname === s.location.pathname ? s.location.state.__TSR_key : undefined),
  });
  const shown = useRef<string | undefined>(undefined);
  const restoring = useRef(false);

  useLayoutEffect(() => {
    if (!entry || !area.current) return;
    shown.current = entry;
    const target = positions.get(entry) ?? 0;
    if (target === 0) {
      // The container is shared between pages, so it may still be scrolled from the last one.
      const scroller = area.current.querySelector<HTMLElement>(SCROLLER);
      if (scroller) scroller.scrollTop = 0;
      return;
    }
    restoring.current = true;
    const stop = restoreScroll(area.current, target, () => (restoring.current = false));
    return () => {
      restoring.current = false;
      stop();
    };
  }, [entry, area]);

  useEffect(() => {
    const element = area.current;
    if (!element) return;
    const onScroll = (event: Event) => {
      // While restoring, the position on screen is not the user's yet.
      if (restoring.current || !shown.current) return;
      if (event.target instanceof HTMLElement && event.target.matches(SCROLLER)) positions.set(shown.current, event.target.scrollTop);
    };
    // Scroll events do not bubble, but they can be captured.
    element.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => element.removeEventListener("scroll", onScroll, true);
  }, [area]);
}
