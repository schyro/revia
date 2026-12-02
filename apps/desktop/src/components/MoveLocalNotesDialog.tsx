import { useEffect, useState } from "react";
import { acquireDoc } from "../lib/docs";
import { countLocalPages, moveLocalNotes } from "../lib/local-notes";
import { useSession } from "../lib/session";
import { docName } from "@revia/core";
import { Dialog, PrimaryButton, SecondaryButton } from "./ui/Dialog";

/** Lets the user move notes created before sign-in into one of their teamspaces. */
export function MoveLocalNotesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const teamspaces = useSession((s) => s.teamspaces);
  const activeRepoId = useSession((s) => s.activeRepoId);
  const setLocalMoveOffered = useSession((s) => s.setLocalMoveOffered);
  const [count, setCount] = useState<number | null>(null);
  const [targetId, setTargetId] = useState<number | null>(activeRepoId ?? teamspaces[0]?.repoId ?? null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) void countLocalPages().then(setCount);
  }, [open]);

  const close = () => {
    setLocalMoveOffered();
    onClose();
  };

  const move = async () => {
    if (targetId === null) return;
    setBusy(true);
    // Write into the target workspace doc. If it is the active teamspace this is the
    // live, synced doc; otherwise open it local-only (never with the active
    // teamspace's provider) and it uploads when that teamspace is opened.
    const target = acquireDoc(docName.workspace(String(targetId)), { sync: targetId === activeRepoId });
    try {
      await target.ready;
      await moveLocalNotes(target.doc);
    } finally {
      target.release();
      setBusy(false);
    }
    close();
  };

  return (
    <Dialog open={open} onClose={close} title="Move your local notes?">
      <p className="text-sm text-muted">
        {count === null
          ? "Checking local notes…"
          : `You have ${count} ${count === 1 ? "page" : "pages"} on this device from before you signed in. Move them into a teamspace to share and sync them, or keep them local.`}
      </p>
      <div className="mt-4 flex flex-col gap-1.5">
        {teamspaces.map((t) => (
          <label
            key={t.repoId}
            className={`flex cursor-pointer items-center gap-3 rounded-[10px] border px-3 py-2 text-sm ${
              targetId === t.repoId ? "border-accent bg-hover" : "border-line hover:bg-hover"
            }`}
          >
            <input type="radio" name="target" checked={targetId === t.repoId} onChange={() => setTargetId(t.repoId)} className="accent-[var(--accent)]" />
            {t.fullName}
          </label>
        ))}
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <SecondaryButton onClick={close}>Keep local</SecondaryButton>
        <PrimaryButton onClick={() => void move()} disabled={busy || targetId === null || !count}>
          Move notes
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
