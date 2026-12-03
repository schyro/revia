import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ChevronsUpDown, HardDrive, History, Plus, Upload, Users } from "lucide-react";
import { activeTeamspace, useSession } from "../lib/session";
import logo from "../assets/logo.svg";
import { AddTeamspaceDialog } from "./AddTeamspaceDialog";
import { MoveLocalNotesDialog } from "./MoveLocalNotesDialog";
import { RestoreBackupDialog } from "./RestoreBackupDialog";
import { SignInDialog } from "./SignInDialog";
import { MenuItem, MenuLabel, MenuSeparator, Popover } from "./ui/Popover";

/** Sidebar header: shows the active teamspace and switches between them. */
export function TeamspaceSwitcher() {
  const navigate = useNavigate();
  const user = useSession((s) => s.user);
  const teamspaces = useSession((s) => s.teamspaces);
  const activeRepoId = useSession((s) => s.activeRepoId);
  const setActive = useSession((s) => s.setActive);
  const addTeamspace = useSession((s) => s.addTeamspace);
  const [dialog, setDialog] = useState<"signin" | "add" | "move" | "restore" | null>(null);
  const current = activeTeamspace();

  const switchTo = (repoId: number | null) => {
    if (repoId === activeRepoId) return;
    void navigate({ to: "/", viewTransition: false });
    setActive(repoId);
  };

  return (
    <>
      <Popover
        placement="bottom-start"
        className="w-64 p-1"
        trigger={(props) => (
          <button type="button" {...props} className="flex w-full items-center gap-2.5 rounded-[12px] px-2 py-1.5 text-left hover:bg-hover">
            <img src={logo} alt="" className="size-7 shrink-0 drop-shadow-[0_6px_10px_rgba(67,49,204,0.35)]" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{current ? repoName(current.fullName) : "Revia"}</span>
              <span className="block truncate text-[11px] text-faint">{current ? current.fullName : "Local notes on this device"}</span>
            </span>
            <ChevronsUpDown className="size-3.5 shrink-0 text-faint" />
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuLabel>Teamspaces</MenuLabel>
            {teamspaces.map((t) => (
              <MenuItem
                key={t.repoId}
                active={t.repoId === activeRepoId}
                onClick={() => {
                  close();
                  switchTo(t.repoId);
                }}
              >
                <Users className="size-3.5 text-muted" />
                <span className="min-w-0 flex-1 truncate">{t.fullName}</span>
              </MenuItem>
            ))}
            <MenuItem
              active={activeRepoId === null}
              onClick={() => {
                close();
                switchTo(null);
              }}
            >
              <HardDrive className="size-3.5 text-muted" /> Local notes
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              onClick={() => {
                close();
                setDialog(user ? "add" : "signin");
              }}
            >
              <Plus className="size-3.5 text-muted" /> Add teamspace…
            </MenuItem>
            {teamspaces.length > 0 && (
              <MenuItem
                onClick={() => {
                  close();
                  setDialog("move");
                }}
              >
                <Upload className="size-3.5 text-muted" /> Move local notes…
              </MenuItem>
            )}
            {current && user && (
              <MenuItem
                onClick={() => {
                  close();
                  setDialog("restore");
                }}
              >
                <History className="size-3.5 text-muted" /> Restore from backup…
              </MenuItem>
            )}
          </>
        )}
      </Popover>

      <SignInDialog open={dialog === "signin"} onClose={() => setDialog((d) => (d === "signin" ? null : d))} onSignedIn={() => setDialog("add")} />
      <AddTeamspaceDialog
        open={dialog === "add"}
        onClose={() => setDialog(null)}
        onAdded={(t) => {
          addTeamspace(t);
          setDialog(null);
          switchTo(t.repoId);
        }}
      />
      <MoveLocalNotesDialog open={dialog === "move"} onClose={() => setDialog(null)} />
      {current && user && <RestoreBackupDialog open={dialog === "restore"} teamspace={current} onClose={() => setDialog(null)} />}
    </>
  );
}

function repoName(fullName: string) {
  return fullName.split("/")[1] ?? fullName;
}
