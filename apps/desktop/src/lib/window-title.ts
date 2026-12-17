import { useEffect } from "react";
import { isTauri } from "@tauri-apps/api/core";

const APP_NAME = "Revia";

/** Sets the browser tab and native window title to "<title> – Revia", and resets it on unmount. */
export function useWindowTitle(title: string | null | undefined) {
  useEffect(() => {
    apply(title ? `${title} – ${APP_NAME}` : APP_NAME);
    return () => apply(APP_NAME);
  }, [title]);
}

function apply(full: string) {
  document.title = full;
  if (!isTauri()) return;
  void import("@tauri-apps/api/window")
    .then(({ getCurrentWindow }) => getCurrentWindow().setTitle(full))
    .catch(() => {});
}
