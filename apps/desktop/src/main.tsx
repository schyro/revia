// First, so errors thrown while the other modules load are logged too.
import "./lib/app-log-install";
import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { invoke, isTauri } from "@tauri-apps/api/core";
import "@fontsource-variable/inter";
import "./styles/app.css";
import { router } from "./router";
import { installAppScale } from "./lib/app-scale";
import { installCloseToTray } from "./lib/desktop";
import { installTrayLabels } from "./lib/taskbar";
import { installMcpServer } from "./lib/mcp/server";
import { installInputHygiene } from "./lib/input-hygiene";
import { installNativeFeel } from "./lib/native-feel";
import { installViewTransitionDoubleClick } from "./lib/view-transition-clicks";
// Applies the stored theme and text settings before the first render.
import "./lib/appearance";

installNativeFeel();
installInputHygiene();
installCloseToTray();
installMcpServer();
installViewTransitionDoubleClick();
const scaled = installAppScale();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
);

// The window is created hidden. It is shown once the zoom is applied and the first frame
// is painted (two animation frames after rendering), so it never shows WebView2's white
// background or a jump in scale. Rust shows it anyway after a few seconds if this never runs.
if (isTauri()) {
  installTrayLabels();

  const painted = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  void scaled
    .then(painted)
    .then(() => invoke("app_ready"))
    .catch((error: unknown) => console.error("Could not show the window", error));
}
