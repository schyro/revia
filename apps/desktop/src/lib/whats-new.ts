import { version } from "../../src-tauri/tauri.conf.json";
import { updatesSupported } from "./updater";

const LAST_VERSION_KEY = "revia-last-version";

/** True when `version` is a later release than `previous`. */
export function isLaterVersion(version: string, previous: string): boolean {
  const parse = (value: string) => value.split(/[-+]/)[0]!.split(".").map(Number);
  const [a, b] = [parse(version), parse(previous)];
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

/**
 * Remembers the running version and returns whether this is the first start after an update.
 * A first start without a remembered version is not one, so new users see no release notes.
 */
export function takeUpdatedVersion(): boolean {
  if (!updatesSupported) return false;
  try {
    const previous = localStorage.getItem(LAST_VERSION_KEY);
    localStorage.setItem(LAST_VERSION_KEY, version);
    return previous !== null && isLaterVersion(version, previous);
  } catch {
    return false;
  }
}
