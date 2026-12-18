/*
 * Copies frontend errors and warnings into the app log file, which is all a release build
 * leaves behind. The console keeps its output. Outside Tauri nothing is installed.
 */
import { isTauri } from "@tauri-apps/api/core";
import { error as logError, warn as logWarn } from "@tauri-apps/plugin-log";

const MAX_MESSAGE = 4000;

/** Removes credentials that can end up in error texts, for example a ticket in a sync URL. */
export function redact(text: string): string {
  return text
    .replace(/\b(https?|wss?):\/\/[^/\s"'@]+@/gi, "$1://[redacted]@")
    .replace(/([?&#](?:ticket|token|access_token|code|state|secret|password|key)=)[^&#\s"']+/gi, "$1[redacted]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/g, "$1[redacted]")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,})/g, "[redacted]");
}

function describe(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) {
    const head = `${value.name}: ${value.message}`;
    // Chromium stacks start with the message, WebKit stacks do not.
    const stack = value.stack?.includes(value.message) ? value.stack : [head, value.stack].filter(Boolean).join("\n");
    const { cause } = value as Error & { cause?: unknown };
    return cause === undefined ? stack : `${stack}\nCaused by: ${describe(cause)}`;
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** One log message from `console.*` arguments, including `%s`-style placeholders. */
export function formatLogArgs(args: unknown[]): string {
  const rest = [...args];
  let first = "";
  if (typeof rest[0] === "string") {
    first = (rest.shift() as string).replace(/%[sdifoOc]/g, (token) => {
      if (rest.length === 0) return token;
      const value = rest.shift();
      return token === "%c" ? "" : describe(value);
    });
  }
  const text = redact([first, ...rest.map(describe)].filter(Boolean).join(" "));
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)}… (truncated)` : text;
}

export function installAppLog(): void {
  if (!isTauri()) return;

  const write = (log: (message: string) => Promise<void>, args: unknown[]) => {
    try {
      // A failed write is dropped: reporting it would write again.
      void log(formatLogArgs(args)).catch(() => {});
    } catch {
      // Logging must never break the caller.
    }
  };

  for (const [method, log] of [["error", logError], ["warn", logWarn]] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      original(...args);
      write(log, args);
    };
  }

  window.addEventListener("error", (event) => {
    // Chromium reports this when a resize handler changes layout; it is harmless and frequent.
    if (event.message.startsWith("ResizeObserver loop")) return;
    write(logError, ["Uncaught error:", event.error ?? `${event.message} (${event.filename}:${event.lineno})`]);
  });
  window.addEventListener("unhandledrejection", (event) => {
    write(logError, ["Unhandled rejection:", event.reason]);
  });
  // Something the content security policy refused to load, e.g. an image over plain http.
  document.addEventListener("securitypolicyviolation", (event) => {
    const blocked = event.blockedURI.split(/[?#]/)[0] ?? "";
    write(logWarn, [`Blocked by the content security policy (${event.effectiveDirective}): ${blocked.slice(0, 200)}`]);
  });
}
