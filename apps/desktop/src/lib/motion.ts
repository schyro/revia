import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

/*
 * Shared motion helpers. Timing lives in app.css (--motion-fast/base/slow, --ease-out/in);
 * MOTION mirrors those values for code that drives animations from JS (Web Animations,
 * dnd-kit, unmount timers). Reduce motion is the `data-motion` attribute on <html>, resolved
 * in appearance.ts: under "reduced" nothing moves, scales or resizes, short fades stay.
 */

export const MOTION = {
  fast: 100,
  base: 160,
  slow: 200,
  easeOut: "cubic-bezier(0.2, 0, 0, 1)",
  easeIn: "cubic-bezier(0.4, 0, 1, 1)",
} as const;

/** True while Reduce motion applies (the user's setting, or the OS setting under System). */
export function reducedMotion(): boolean {
  return document.documentElement.dataset.motion === "reduced";
}

const motionListeners = new Set<() => void>();
const motionObserver = new MutationObserver(() => motionListeners.forEach((listener) => listener()));
motionObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });

function subscribeMotion(onChange: () => void) {
  motionListeners.add(onChange);
  return () => motionListeners.delete(onChange);
}

/** `reducedMotion()` as React state, for components that pass timings to libraries. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeMotion, reducedMotion);
}

export type PresenceState = "open" | "closing";

/**
 * Keeps something mounted while it plays its exit. Returns null once closed; "open" while
 * open; "closing" for `exitMs` after `open` turns false. Reopening during the exit returns
 * to "open" at once.
 */
export function usePresence(open: boolean, exitMs: number): PresenceState | null {
  const [closing, setClosing] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);

  // Derived during render, so the frame where `open` turns false already shows "closing".
  let isClosing = closing;
  if (wasOpen !== open) {
    setWasOpen(open);
    setClosing(!open);
    isClosing = !open;
  }

  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => setClosing(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [closing, exitMs]);

  if (open) return "open";
  return isClosing ? "closing" : null;
}

/**
 * Keeps the last non-null value for `exitMs` after `value` turns null, so content can play
 * its exit with the data it had. `closing` is true during that time.
 */
export function useLingering<T>(value: T | null, exitMs: number): { value: T | null; closing: boolean } {
  const last = useRef(value);
  if (value !== null) last.current = value;
  const state = usePresence(value !== null, exitMs);
  if (state === null) last.current = null;
  return { value: state === null ? null : last.current, closing: state === "closing" };
}

/**
 * True after the first commit. Lets a component skip its entry animation on first render
 * (the app opening, a teamspace switch) and animate only later, user-made changes.
 */
export function useMountedFlag(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

/* ---------- Items the local user just created ---------- */

const fresh = new Set<string>();

/**
 * Marks a page, row or card the local user just created, so it grows in when it first
 * renders (or at once, if it already rendered). Items arriving through sync are never marked and appear without motion.
 */
export function markCreated(id: string): string {
  // Async creations (duplicates, templates) resolve after the item rendered: grow it now.
  const rendered = document.querySelector<HTMLElement>(`[data-motion-item="${CSS.escape(id)}"]`);
  if (rendered) {
    growIn(rendered);
    return id;
  }
  fresh.add(id);
  // An item that never renders (in a collapsed branch, another view) must not animate later.
  window.setTimeout(() => fresh.delete(id), 2000);
  return id;
}

/** Plays the grow-in on `ref` when the item `id` was just created by the local user. */
export function useGrowIn(id: string, ref: { current: HTMLElement | null }) {
  useLayoutEffect(() => {
    if (!fresh.delete(id) || !ref.current) return;
    growIn(ref.current);
    // Only on mount: the item is created once.
  }, []);
}

/** The gap a flex or grid parent puts after `element`, so a collapsing item closes it too. */
function parentGap(element: HTMLElement): number {
  const parent = element.parentElement;
  if (!parent) return 0;
  const style = getComputedStyle(parent);
  if (!style.display.includes("flex") && !style.display.includes("grid")) return 0;
  return parseFloat(style.rowGap) || 0;
}

/** Grows an element from zero height and fades it in (200ms, ease-out). */
export function growIn(element: HTMLElement): Animation {
  if (reducedMotion()) return element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.slow, easing: MOTION.easeOut });
  const height = element.offsetHeight;
  const gap = parentGap(element);
  const overflow = element.style.overflow;
  element.style.overflow = "hidden";
  const animation = element.animate(
    [
      { height: "0px", marginBottom: `${-gap}px`, opacity: 0 },
      { height: `${height}px`, marginBottom: "0px", opacity: 1 },
    ],
    { duration: MOTION.slow, easing: MOTION.easeOut },
  );
  const restore = () => {
    element.style.overflow = overflow;
  };
  animation.finished.then(restore, restore);
  return animation;
}

/** Closes an element to zero height and fades it out (160ms, ease-in); stays closed after. */
export function shrinkOut(element: HTMLElement): Animation {
  if (reducedMotion()) {
    return element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.base, easing: MOTION.easeIn, fill: "forwards" });
  }
  const height = element.offsetHeight;
  const gap = parentGap(element);
  element.style.overflow = "hidden";
  return element.animate(
    [
      { height: `${height}px`, marginBottom: "0px", opacity: 1 },
      { height: "0px", marginBottom: `${-gap}px`, opacity: 0 },
    ],
    { duration: MOTION.base, easing: MOTION.easeIn, fill: "forwards" },
  );
}

/**
 * Plays the delete exit on `element`, then runs `commit` (the actual delete). The commit
 * always runs exactly once, also when the animation is cancelled or the element is gone.
 */
export function exitThen(element: HTMLElement | null, commit: () => void): void {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    commit();
  };
  if (!element || !element.isConnected) return run();
  const animation = shrinkOut(element);
  animation.finished.then(run, run);
  // Safety net: a hidden window can pause animations.
  window.setTimeout(run, MOTION.base + 150);
}

/**
 * `exitThen` for the page, row or card `id` on screen (the element marked
 * `data-motion-item`), wherever the delete was started from.
 */
export function exitItem(id: string, commit: () => void): void {
  exitThen(document.querySelector<HTMLElement>(`[data-motion-item="${CSS.escape(id)}"]`), commit);
}

/** `exitItem` for several items that go in one commit, so it stays one undo step. */
export function exitItems(ids: string[], commit: () => void): void {
  const [first, ...others] = ids.flatMap(
    (id) => document.querySelector<HTMLElement>(`[data-motion-item="${CSS.escape(id)}"]`) ?? [],
  );
  for (const element of others) shrinkOut(element);
  exitThen(first ?? null, commit);
}

/* ---------- Short-lived highlight after a move ---------- */

let flashId: string | null = null;
const flashListeners = new Set<() => void>();

/** Tints the item `id` briefly (600ms), for example the page tree row that was just moved. */
export function flash(id: string): void {
  flashId = id;
  flashListeners.forEach((listener) => listener());
  window.setTimeout(() => {
    if (flashId !== id) return;
    flashId = null;
    flashListeners.forEach((listener) => listener());
  }, 650);
}

export function useFlashing(id: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      flashListeners.add(onChange);
      return () => flashListeners.delete(onChange);
    },
    () => flashId === id,
  );
}
