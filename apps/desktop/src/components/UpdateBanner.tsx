import { useState } from "react";
import { Download } from "lucide-react";
import { useAvailableUpdate } from "../lib/updater";

/** Offers a newer release when the updater finds one; installing restarts the app. */
export function UpdateBanner() {
  const found = useAvailableUpdate();
  const [progress, setProgress] = useState<number | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  if (!found) return null;
  const { update, fresh } = found;

  const installing = progress !== undefined && !failed;
  const install = () => {
    setFailed(false);
    setProgress(null);
    update.install(setProgress).catch((error: unknown) => {
      console.error("Update failed", error);
      setFailed(true);
    });
  };

  return (
    <button
      type="button"
      onClick={install}
      disabled={installing}
      title={update.notes}
      className={`${fresh ? "m-rise-in " : ""}flex items-center gap-2 rounded-control border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-left text-[12.5px] text-fg hover:bg-accent/15 disabled:opacity-80`}
    >
      <Download className="size-3.5 shrink-0 text-accent" />
      <span className="min-w-0 flex-1 truncate">
        {failed
          ? "Update failed. Try again"
          : installing
            ? `Updating${progress ? ` ${Math.round(progress * 100)}%` : "…"}`
            : `Restart to update to ${update.version}`}
      </span>
    </button>
  );
}
