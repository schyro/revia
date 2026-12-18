/*
 * The text "Copy diagnostic info" in Settings → About puts on the clipboard, and the log
 * folder next to it. It is read by developers, so it is not translated.
 */
import { getTauriVersion } from "@tauri-apps/api/app";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { version } from "../../src-tauri/tauri.conf.json";
import { redact } from "./app-log";
import { activeTeamspace, useSession } from "./session";

const LOG_LINES = 60;

type NativeDiagnostics = { os: string; arch: string; webview: string | null; log: string[] };
type UserAgentData = { getHighEntropyValues: (hints: string[]) => Promise<{ platformVersion?: string }> };

/** The OS release where the webview can tell it (Chromium only). Windows 11 reports 13 or higher. */
async function osRelease(os: string): Promise<string> {
  const data = (navigator as Navigator & { userAgentData?: UserAgentData }).userAgentData;
  const release = (await data?.getHighEntropyValues(["platformVersion"]).catch(() => undefined))?.platformVersion;
  if (!release) return os;
  if (os === "windows") return `Windows ${Number.parseInt(release, 10) >= 13 ? "11" : "10"} (platform ${release})`;
  return `${os} ${release}`;
}

/** Host and port only, so nothing else in the address is copied. */
function relayHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "unreadable";
  }
}

export async function diagnosticInfo(): Promise<string> {
  const { relay } = useSession.getState();
  const lines = [`Revia ${version}`];
  const native = isTauri()
    ? await invoke<NativeDiagnostics>("diagnostics", { lines: LOG_LINES })
    : null;
  if (native) {
    lines.push(`Tauri: ${await getTauriVersion()}`);
    lines.push(`OS: ${await osRelease(native.os)} ${native.arch}`);
    lines.push(`Webview: ${native.webview ?? "unknown"}`);
  } else {
    lines.push(`Browser: ${navigator.userAgent}`);
  }
  lines.push(`Teamspace: ${activeTeamspace()?.fullName ?? "local only"}`);
  lines.push(`Relay: ${relay ? relayHost(relay.url) : "none"}${relay?.relayVersion ? ` (version ${relay.relayVersion})` : ""}`);
  if (native) lines.push("", `Last ${native.log.length} log lines:`, ...native.log.map(redact));
  return lines.join("\n");
}

export function openLogFolder(): Promise<void> {
  return invoke("open_log_folder");
}
