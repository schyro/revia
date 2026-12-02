import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { readPages } from "@revia/core";
import { restartBackgroundSync } from "../lib/background-sync";
import { restoreFromBackup, type RestoreResult } from "../lib/restore";
import type { Teamspace } from "../lib/session";
import { workspaceDoc } from "../lib/workspace";
import { Dialog, PrimaryButton, SecondaryButton } from "./ui/Dialog";

type Phase =
  | { step: "confirm" }
  | { step: "running"; done: number; total: number }
  | { step: "done"; result: RestoreResult }
  | { step: "error"; message: string };

/** Disaster recovery: merges the latest relay backup in the teamspace's data repo into its docs. */
export function RestoreBackupDialog({ open, teamspace, onClose }: { open: boolean; teamspace: Teamspace; onClose: () => void }) {
  const [phase, setPhase] = useState<Phase>({ step: "confirm" });
  const running = phase.step === "running";

  useEffect(() => {
    if (open) setPhase({ step: "confirm" });
  }, [open]);

  const start = async () => {
    setPhase({ step: "running", done: 0, total: 0 });
    try {
      const result = await restoreFromBackup(teamspace, (done, total) => setPhase({ step: "running", done, total }));
      // Docs synced earlier this session would otherwise be skipped; upload everything again.
      restartBackgroundSync(readPages(workspaceDoc));
      setPhase({ step: "done", result });
    } catch (error) {
      setPhase({ step: "error", message: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <Dialog open={open} onClose={() => !running && onClose()} title="Restore from backup">
      {phase.step === "confirm" && (
        <>
          <p className="text-sm text-muted">
            This merges the latest backup from <span className="font-medium text-fg">{teamspace.fullName}</span> into this teamspace. Newer edits are kept and nothing is
            duplicated. Use it when the relay lost its data or a new relay was deployed.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
            <PrimaryButton onClick={() => void start()}>Restore</PrimaryButton>
          </div>
        </>
      )}

      {phase.step === "running" && (
        <>
          <p className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" />
            {phase.total === 0 ? "Reading the backup…" : `Restoring ${phase.done} / ${phase.total}`}
          </p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-panel-2">
            <div className="bg-accent-gradient h-full transition-[width]" style={{ width: `${phase.total ? (phase.done / phase.total) * 100 : 0}%` }} />
          </div>
        </>
      )}

      {phase.step === "error" && (
        <>
          <p className="text-sm text-danger">{phase.message}</p>
          <div className="mt-5 flex justify-end">
            <SecondaryButton onClick={onClose}>Close</SecondaryButton>
          </div>
        </>
      )}

      {phase.step === "done" && (
        <>
          <p className="text-sm text-fg">
            Restored {phase.result.restored} {phase.result.restored === 1 ? "document" : "documents"}.
            {phase.result.failed.length > 0 && ` ${phase.result.failed.length} failed.`}
          </p>
          {phase.result.warnings.length > 0 && (
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted">
              {phase.result.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {phase.result.failed.length > 0 && (
            <ul className="mt-3 max-h-40 space-y-1 overflow-y-auto rounded-[10px] border border-line bg-panel-2/60 p-3 text-xs text-danger">
              {phase.result.failed.map((f) => (
                <li key={f.name}>
                  <span className="font-mono">{f.name}</span>: {f.error}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-5 flex justify-end">
            <PrimaryButton onClick={onClose}>Done</PrimaryButton>
          </div>
        </>
      )}
    </Dialog>
  );
}
