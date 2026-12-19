import { useEffect } from "react";
import { Download } from "lucide-react";
import { installAndRestart, markUpdateSeen, useUpdater } from "../lib/updater";
import { useTranslation } from "../lib/i18n";

/**
 * Offers to restart into a newer release. With automatic updates on it appears once the
 * update is downloaded; otherwise as soon as one is found, and a click downloads it first.
 */
export function UpdateBanner() {
  const update = useUpdater((s) => s.update);
  const auto = useUpdater((s) => s.auto);
  // A background download stays quiet, unless the user has asked for the update meanwhile.
  const visible = update !== null && (!auto || update.failed || update.phase === "ready" || update.phase === "installing");
  return visible ? <Banner /> : null;
}

function Banner() {
  const t = useTranslation();
  const update = useUpdater((s) => s.update);
  useEffect(() => markUpdateSeen, []);
  if (!update) return null;
  const busy = update.phase === "downloading" || update.phase === "installing";

  return (
    <button
      type="button"
      onClick={() => void installAndRestart()}
      disabled={busy}
      className={`${update.fresh ? "m-rise-in " : ""}flex items-center gap-2 rounded-control border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-left text-[12.5px] text-fg hover:bg-accent/15 disabled:opacity-80`}
    >
      <Download className="size-3.5 shrink-0 text-accent" />
      <span className="min-w-0 flex-1 truncate">
        {update.failed
          ? t("updates.installFailed")
          : busy
            ? update.progress !== null ? t("updates.installProgress", { progress: Math.round(update.progress * 100) }) : t("updates.installing")
            : t("updates.restartToVersion", { version: update.version })}
      </span>
    </button>
  );
}
