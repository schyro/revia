import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ChevronsUpDown, FileUp, HardDrive, Link, Plus, Settings, Upload, UserPlus, Users } from "lucide-react";
import { activeTeamspace, useSession } from "../lib/session";
import logo from "../assets/logo.svg";
import { AddTeamspaceDialog } from "./AddTeamspaceDialog";
import { InvitePeopleDialog, JoinWithLinkDialog } from "./InviteDialogs";
import { MoveLocalNotesDialog } from "./MoveLocalNotesDialog";
import { openAppSettings } from "./settings/AppSettings";
import { SignInDialog } from "./SignInDialog";
import { useImportPicker } from "./TransferDialogs";
import { MenuItem, MenuLabel, MenuSeparator, Popover } from "./ui/Popover";
import { useTranslation } from "../lib/i18n";

/** Sidebar header: shows the active teamspace and switches between them. */
export function TeamspaceSwitcher() {
  const t = useTranslation();
  const navigate = useNavigate();
  const user = useSession((s) => s.user);
  const relay = useSession((s) => s.relay);
  const teamspaces = useSession((s) => s.teamspaces);
  const activeRepoId = useSession((s) => s.activeRepoId);
  const setActive = useSession((s) => s.setActive);
  const addTeamspace = useSession((s) => s.addTeamspace);
  const [dialog, setDialog] = useState<"signin" | "add" | "move" | "invite" | "join" | null>(null);
  const current = activeTeamspace();
  const importPicker = useImportPicker();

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
              <span className="block truncate text-[11px] text-faint">{current ? current.fullName : t("workspace.localNotesOnDevice")}</span>
            </span>
            <ChevronsUpDown className="size-3.5 shrink-0 text-faint" />
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuLabel>{t("workspace.teamspaces")}</MenuLabel>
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
              <HardDrive className="size-3.5 text-muted" /> {t("workspace.localNotes")}
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              onClick={() => {
                close();
                setDialog(user ? "add" : "signin");
              }}
            >
              <Plus className="size-3.5 text-muted" /> {t("workspace.addTeamspace.menu")}
            </MenuItem>
            <MenuItem
              onClick={() => {
                close();
                setDialog("join");
              }}
            >
              <Link className="size-3.5 text-muted" /> {t("invite.join.menu")}
            </MenuItem>
            {current && relay && (
              <MenuItem
                onClick={() => {
                  close();
                  setDialog("invite");
                }}
              >
                <UserPlus className="size-3.5 text-muted" /> {t("invite.people.menu")}
              </MenuItem>
            )}
            {teamspaces.length > 0 && (
              <MenuItem
                onClick={() => {
                  close();
                  setDialog("move");
                }}
              >
                <Upload className="size-3.5 text-muted" /> {t("workspace.moveNotes.menu")}
              </MenuItem>
            )}
            <MenuItem
              onClick={() => {
                close();
                openAppSettings("teamspace");
              }}
            >
              <Settings className="size-3.5 text-muted" /> {t("workspace.teamspaceSettingsMenu")}
            </MenuItem>
            <MenuItem
              onClick={() => {
                close();
                importPicker.pick(null);
              }}
            >
              <FileUp className="size-3.5 text-muted" /> {t("transfer.importPages")}
            </MenuItem>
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
      <InvitePeopleDialog open={dialog === "invite"} onClose={() => setDialog(null)} />
      <JoinWithLinkDialog open={dialog === "join"} onClose={() => setDialog(null)} />
      {importPicker.element}
    </>
  );
}

function repoName(fullName: string) {
  return fullName.split("/")[1] ?? fullName;
}
