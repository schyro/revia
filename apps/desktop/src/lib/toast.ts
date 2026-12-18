import { create } from "zustand";

/*
 * Short messages at the bottom of the window (components/ui/Toaster.tsx shows them).
 * The timers live here: each toast goes after `TOAST_MS`, and all of them wait while the
 * pointer is over the stack or keyboard focus is inside it.
 */

export const TOAST_MS = 5000;
/** Older toasts give way to newer ones beyond this. */
const LIMIT = 3;

export type ToastTone = "info" | "error";
export type ToastAction = { label: string; run: () => void };
export type Toast = { id: number; message: string; tone: ToastTone; action?: ToastAction };
export type ToastInput = { message: string; tone?: ToastTone; action?: ToastAction };
export type PauseReason = "hover" | "focus";

type Timer = { remaining: number; startedAt: number; handle: ReturnType<typeof setTimeout> | null };

const timers = new Map<number, Timer>();
const paused = new Set<PauseReason>();
let nextId = 1;

export const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }));

function run(id: number, timer: Timer) {
  timer.startedAt = Date.now();
  timer.handle = setTimeout(() => dismissToast(id), timer.remaining);
}

function stop(timer: Timer) {
  if (timer.handle === null) return;
  clearTimeout(timer.handle);
  timer.handle = null;
  timer.remaining = Math.max(0, timer.remaining - (Date.now() - timer.startedAt));
}

export function dismissToast(id: number): void {
  const timer = timers.get(id);
  if (!timer) return;
  stop(timer);
  timers.delete(id);
  // Nothing left to hover or focus, so the next toast must not start paused.
  if (timers.size === 0) paused.clear();
  useToasts.setState((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
}

/** Drops the toasts with a button, for when what the button would act on goes away. */
export function dismissActionToasts(): void {
  for (const toast of useToasts.getState().toasts) if (toast.action) dismissToast(toast.id);
}

export function clearToasts(): void {
  for (const id of [...timers.keys()]) dismissToast(id);
}

/**
 * Shows a toast and returns its id. A repeat of a visible error only restarts its timer, so
 * a failure that happens on every edit is announced once.
 */
export function showToast({ message, tone = "info", action }: ToastInput): number {
  if (tone === "error" && !action) {
    const same = useToasts.getState().toasts.find((t) => t.tone === "error" && !t.action && t.message === message);
    const running = same && timers.get(same.id);
    if (same && running) {
      stop(running);
      running.remaining = TOAST_MS;
      if (paused.size === 0) run(same.id, running);
      return same.id;
    }
  }
  const id = nextId++;
  const timer: Timer = { remaining: TOAST_MS, startedAt: 0, handle: null };
  timers.set(id, timer);
  useToasts.setState((state) => ({ toasts: [...state.toasts, { id, message, tone, ...(action ? { action } : {}) }] }));
  if (paused.size === 0) run(id, timer);
  for (const old of useToasts.getState().toasts.slice(0, -LIMIT)) dismissToast(old.id);
  return id;
}

export function showError(message: string): number {
  return showToast({ message, tone: "error" });
}

export function pauseToasts(reason: PauseReason): void {
  if (timers.size === 0) return;
  paused.add(reason);
  for (const timer of timers.values()) stop(timer);
}

export function resumeToasts(reason: PauseReason): void {
  if (!paused.delete(reason) || paused.size > 0) return;
  for (const [id, timer] of timers) run(id, timer);
}
