import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import { useTranslation } from "../lib/i18n";
import { showError } from "../lib/toast";

/** True inside the Tauri window, where the native title bar is replaced by the app-drawn one. */
export const hasCustomTitleBar = isTauri();

/** Right padding for a top bar so its content stays clear of the window controls. */
export const windowControlsInset = hasCustomTitleBar ? "pr-[154px]" : "";

const button = "grid h-full w-[46px] place-items-center text-muted hover:bg-hover hover:text-fg";

/**
 * Minimize, maximize/restore and close for the undecorated window, pinned to the
 * top-right corner of the main area. Renders nothing in a plain browser.
 */
export function WindowControls() {
  const t = useTranslation();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!hasCustomTitleBar) return;
    const win = getCurrentWindow();
    let cancelled = false;
    const refresh = () => {
      win
        .isMaximized()
        .then((value) => {
          if (!cancelled) setMaximized(value);
        })
        .catch((error: unknown) => console.error("Could not read the window state", error));
    };
    refresh();
    const unlisten = win.onResized(refresh);

    // app.css dims the title bar while another window has the focus.
    const root = document.documentElement;
    const setActive = (active: boolean) => root.toggleAttribute("data-window-inactive", !active);
    // An event that arrives first is newer than the answer to the initial query.
    let focusChanged = false;
    const unlistenFocus = win.onFocusChanged(({ payload }) => {
      focusChanged = true;
      if (!cancelled) setActive(payload);
    });
    win
      .isFocused()
      .then((value) => {
        if (!cancelled && !focusChanged) setActive(value);
      })
      .catch((error: unknown) => console.error("Could not read the window focus", error));

    return () => {
      cancelled = true;
      root.removeAttribute("data-window-inactive");
      void unlisten.then((fn) => fn());
      void unlistenFocus.then((fn) => fn());
    };
  }, []);

  if (!hasCustomTitleBar) return null;
  const win = getCurrentWindow();
  const run = (action: Promise<void>) =>
    action.catch((error: unknown) => {
      console.error("Window action failed", error);
      showError(t("toast.windowActionFailed"));
    });

  return (
    // Above the row side panel (z-40), which also reaches the top-right corner.
    <div data-window-controls className="absolute top-0 right-0 z-50 flex h-12">
      <button type="button" aria-label={t("window.minimize")} onClick={() => void run(win.minimize())} className={button}>
        <Minus className="size-4" />
      </button>
      <button
        type="button"
        aria-label={maximized ? t("common.restore") : t("window.maximize")}
        onClick={() => void run(win.toggleMaximize())}
        className={button}
      >
        {maximized ? <Copy className="size-3.5 -scale-x-100" /> : <Square className="size-3.5" />}
      </button>
      {/* Raw red is the Windows close-button convention, intentionally outside the theme tokens. */}
      <button
        type="button"
        aria-label={t("common.close")}
        onClick={() => void run(win.close())}
        className={`${button} hover:!bg-[#c42b1c] hover:!text-white`}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
