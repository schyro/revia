import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import "@fontsource-variable/inter";
import "./styles/app.css";
import { router } from "./router";
import { installNativeFeel } from "./lib/native-feel";
// Applies the stored theme and text settings before the first render.
import "./lib/appearance";

installNativeFeel();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
);
