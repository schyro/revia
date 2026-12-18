import { isTauri } from "@tauri-apps/api/core";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { translate } from "./i18n";
import { showError } from "./toast";

let permission: Promise<boolean> | null = null;

/**
 * Shows an OS notification. On Windows they appear only for the installed app
 * (under `tauri dev` they show with PowerShell's name and icon, if at all). In a
 * plain browser this is a no-op.
 */
export async function notify(title: string, body: string): Promise<void> {
  if (!isTauri()) return;
  permission ??= (async () => (await isPermissionGranted()) || (await requestPermission()) === "granted")();
  try {
    if (await permission) sendNotification({ title, body });
  } catch (error) {
    console.error("Notification failed", error);
    showError(translate("toast.notificationFailed"));
  }
}
