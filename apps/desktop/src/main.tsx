import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import "@fontsource-variable/inter";
import "./styles/app.css";
import { router } from "./router";
import { installCloseToTray } from "./lib/desktop";
import { installNativeFeel } from "./lib/native-feel";
import { installViewTransitionDoubleClick } from "./lib/view-transition-clicks";
// Applies the stored theme and text settings before the first render.
import "./lib/appearance";

installNativeFeel();
installCloseToTray();
installViewTransitionDoubleClick();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
);
