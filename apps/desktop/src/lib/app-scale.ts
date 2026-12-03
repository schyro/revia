import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { appScales, useAppearance, type AppScale } from "./appearance";

/*
 * App scale: the webview's own zoom, so every size (including fixed px values) scales
 * and floating-ui positions stay correct. WebView2 does not keep the zoom across
 * launches, so it is applied again at every start. Desktop app only; the browser build
 * keeps its normal size.
 */

function setZoom(scale: number): Promise<void> {
  return getCurrentWebview()
    .setZoom(scale)
    .catch((error: unknown) => console.error("Could not set the app scale", error));
}

/** The next or previous step from `scale`, clamped to the allowed range. */
export function stepScale(scale: AppScale, direction: 1 | -1): AppScale {
  const index = appScales.indexOf(scale);
  return appScales[Math.min(appScales.length - 1, Math.max(0, index + direction))];
}

/**
 * Applies the stored scale and keeps it applied, and lets Ctrl + / Ctrl − / Ctrl 0 change
 * it (native-feel.ts already stops the browser's own zoom on those keys). The returned
 * promise resolves once the first zoom is in place, so startup can wait for it before
 * showing the window.
 */
export function installAppScale(): Promise<void> {
  if (!isTauri()) return Promise.resolve();

  useAppearance.subscribe((state, previous) => {
    if (state.scale !== previous.scale) void setZoom(state.scale);
  });

  window.addEventListener("keydown", (event) => {
    if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const { scale, setScale } = useAppearance.getState();
    if (event.key === "+" || event.key === "=") setScale(stepScale(scale, 1));
    else if (event.key === "-" || event.key === "_") setScale(stepScale(scale, -1));
    else if (event.key === "0") setScale(1);
    else return;
    event.preventDefault();
  });

  return setZoom(useAppearance.getState().scale);
}
