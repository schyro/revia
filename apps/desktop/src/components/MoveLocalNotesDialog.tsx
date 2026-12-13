import { useEffect, useState } from "react";
import { acquireDoc } from "../lib/docs";
import { countLocalPages, moveLocalNotes } from "../lib/local-notes";
import { useSession } from "../lib/session";
import { docName } from "@revia/core";
import { Dialog, PrimaryButton, SecondaryButton } from "./ui/Dialog";
import { useTranslation } from "../lib/i18n";

/** Lets the user move notes created before sign-in into one of their teamspaces. */
export function MoveLocalNotesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslation();
  const teamspaces = useSession((s) => s.teamspaces);
  const activeRepoId = useSession((s) => s.activeRepoId);
  const setLocalMoveOffered = useSession((s) => s.setLocalMoveOffered);
  const [count, setCount] = useState<number | null>(null);
  const [targetId, setTargetId] = useState<number | null>(activeRepoId ?? teamspaces[0]?.repoId ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      void countLocalPages().then(setCount);
    }
  }, [open]);

  const close = () => {
    setLocalMoveOffered();
    onClose();
  };

  const move = async () => {
    const space = teamspaces.find((item) => item.repoId === targetId);
    if (!space || busy) return;
    setBusy(true);
    setError(null);
    // Write into the target workspace doc. If it is the active teamspace this is the
    // live, synced doc; otherwise open it local-only (never with the active
    // teamspace's provider) and it uploads when that teamspace is opened.
    const target = acquireDoc(docName.workspace(String(targetId)), { sync: targetId === activeRepoId });
    try {
      await target.ready;
      await moveLocalNotes(target.doc, space);
    } catch (error) {
      setError(error instanceof Error && !(error instanceof DOMException) ? error.message : t("workspace.moveNotes.imageFailed"));
      return;
    } finally {
      target.release();
      setBusy(false);
    }
    close();
  };

  return (
    <Dialog open={open} onClose={() => !busy && close()} title={t("workspace.moveNotes.title")}>
      <p className="text-sm text-muted">
        {count === null
          ? t("workspace.moveNotes.checking")
          : t(
              count === 1
                ? "workspace.moveNotes.prompt.one"
                : "workspace.moveNotes.prompt.other",
              { count },
            )}
      </p>
      <div className="mt-4 flex flex-col gap-1.5">
        {teamspaces.map((t) => (
          <label
            key={t.repoId}
            className={`flex cursor-pointer items-center gap-3 rounded-[10px] border px-3 py-2 text-sm ${
              targetId === t.repoId ? "border-accent bg-hover" : "border-line hover:bg-hover"
            }`}
          >
            <input type="radio" name="target" disabled={busy} checked={targetId === t.repoId} onChange={() => setTargetId(t.repoId)} className="accent-[var(--accent)]" />
            {t.fullName}
          </label>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-500">{error}</p>}
      <p className="mt-3 text-[13px] text-muted">{t("workspace.moveNotes.images")}</p>
      <div className="mt-5 flex justify-end gap-2">
        <SecondaryButton disabled={busy} onClick={close}>{t("workspace.moveNotes.keepLocal")}</SecondaryButton>
        <PrimaryButton onClick={() => void move()} disabled={busy || targetId === null || !count}>
          {t(busy ? "common.loading" : "workspace.moveNotes.move")}
        </PrimaryButton>
      </div>
    </Dialog>
  );
}

/** Offers the move once, after the first teamspace exists and local notes remain. */
export function MoveLocalNotesPrompt() {
  const teamspaces = useSession((s) => s.teamspaces);
  const offered = useSession((s) => s.localMoveOffered);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (offered || teamspaces.length === 0) return;
    let active = true;
    void countLocalPages().then((n) => active && n > 0 && setOpen(true));
    return () => {
      active = false;
    };
  }, [offered, teamspaces.length]);

  return <MoveLocalNotesDialog open={open} onClose={() => setOpen(false)} />;
}
