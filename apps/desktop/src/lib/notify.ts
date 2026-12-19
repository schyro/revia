import { invoke, isTauri } from "@tauri-apps/api/core";
import { isPermissionGranted, onAction, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { translate } from "./i18n";
import { pageLinkOf, parsePageLink, type PageLink } from "./page-link";
import { showError } from "./toast";

let permission: Promise<boolean> | null = null;

/**
 * Shows an OS notification about a page; clicking it opens the page (`listenForNotificationClicks`).
 * On Windows they appear only for the installed app (under `tauri dev` they show with
 * PowerShell's name and icon, if at all). In a plain browser this is a no-op.
 */
export async function notify(title: string, body: string, pageId: string): Promise<void> {
  if (!isTauri()) return;
  // Read before waiting: the user may switch teamspaces meanwhile.
  const link = pageLinkOf(pageId);
  permission ??= (async () => (await isPermissionGranted()) || (await requestPermission()) === "granted")();
  try {
    if (await permission) sendNotification({ title, body, ...(link ? { extra: { link } } : {}) });
  } catch (error) {
    console.error("Notification failed", error);
    showError(translate("toast.notificationFailed"));
  }
}

/**
 * Brings the window back and hands over the page of a clicked notification. Windows reports
 * clicks only while the notification is on screen, not from the notification center.
 */
export function listenForNotificationClicks(openPage: (link: PageLink) => void): () => void {
  if (!isTauri()) return () => undefined;
  const listener = onAction((event) => {
    const { actionId, notification } = event as unknown as {
      actionId?: string;
      notification?: { extra?: { link?: unknown } };
    };
    if (actionId !== "tap") return;
    void invoke("show_window").catch((error: unknown) => console.error("Could not show the window", error));
    const value = notification?.extra?.link;
    const link = typeof value === "string" ? parsePageLink(value) : null;
    if (link) openPage(link);
  });
  listener.catch((error: unknown) => console.error("Could not watch notification clicks", error));
  return () => void listener.then((l) => l.unregister()).catch(() => undefined);
}
