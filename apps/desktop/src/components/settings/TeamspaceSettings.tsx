import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { setTrashRetentionDays, trashRetentionDays } from "@revia/core";
import { githubGet } from "../../lib/auth-api";
import { useMembers } from "../../lib/members";
import { activeTeamspace, devMode, userColor, useSession, type Teamspace } from "../../lib/session";
import { RETENTION_CHOICES, useWorkspaceSettings } from "../../lib/trash";
import { workspaceDoc } from "../../lib/workspace";
import { relativeTime } from "../InboxPanel";
import { Avatar } from "../SyncBadge";
import { SecondaryButton } from "../ui/Dialog";
import { SettingRow, SettingsHeading, Segmented } from "./controls";

type BackupState = { status: "off" } | { status: "loading" } | { status: "none" } | { status: "failed" } | { status: "ready"; at: number };

/** Time of the newest commit on the default branch of the teamspace's data repo, i.e. the last backup. */
function useLastBackup(teamspace: Teamspace | null, enabled: boolean): BackupState {
  const [state, setState] = useState<BackupState>({ status: enabled ? "loading" : "off" });
  const fullName = teamspace?.fullName;
  useEffect(() => {
    if (!fullName || !enabled) {
      setState({ status: "off" });
      return;
    }
    let cancelled = false;
    setState({ status: "loading" });
    (async () => {
      const repo = await githubGet<{ default_branch: string }>(`/repos/${fullName}`);
      const commits = await githubGet<{ commit: { committer: { date: string } | null } }[]>(
        `/repos/${fullName}/commits?sha=${encodeURIComponent(repo.default_branch)}&per_page=1`,
      );
      const date = commits[0]?.commit.committer?.date;
      const at = date ? Date.parse(date) : NaN;
      return Number.isNaN(at) ? null : at;
    })()
      .then((at) => !cancelled && setState(at === null ? { status: "none" } : { status: "ready", at }))
      // An empty repo answers 409 (no backup yet); anything else is a failed lookup.
      .catch((error: unknown) => {
        if (cancelled) return;
        setState(/409/.test(String(error)) ? { status: "none" } : { status: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [fullName, enabled]);
  return state;
}

const BACKUP_TEXT = {
  off: "Backups are not checked in this build",
  loading: "Checking the last backup…",
  none: "No backup yet",
  failed: "Could not check the last backup",
} as const;

const retentionOptions = RETENTION_CHOICES.map((c) => ({ value: c.days === null ? "never" : String(c.days), label: c.label }));

/** Settings of the active teamspace: members, Trash retention and backups. */
export function TeamspaceSettings({ onRestore }: { onRestore: (teamspace: Teamspace) => void }) {
  const user = useSession((s) => s.user);
  const activeRepoId = useSession((s) => s.activeRepoId);
  const teamspace = activeRepoId === null ? null : activeTeamspace();
  const members = useMembers();
  const retention = trashRetentionDays(useWorkspaceSettings());
  const backup = useLastBackup(teamspace, user !== null && !devMode);
  const shared = teamspace !== null && user !== null;

  return (
    <div>
      <SettingsHeading>Teamspace</SettingsHeading>
      <p className="mt-1 truncate text-[14px] text-muted">
        {teamspace ? teamspace.fullName : "Local notes on this device"}
      </p>
      {!shared && (
        <p className="mt-4 rounded-card border border-line bg-surface p-4 text-[14px] text-muted">
          {teamspace
            ? "Sign in to see this teamspace's members and backups."
            : "Members and backups belong to a shared teamspace. Add one from the menu at the top left."}
        </p>
      )}

      {shared && (
        <section className="mt-6" aria-label="Members">
          <h3 className="text-[14.5px] font-medium">Members</h3>
          <ul className="mt-2 flex flex-col gap-0.5">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 rounded-control px-1 py-1.5">
                <Avatar user={{ login: m.login, avatar: m.avatarUrl, color: userColor(m.id) }} size={28} />
                <span className="min-w-0 flex-1 truncate text-[14px]">
                  {m.login}
                  {m.id === user.id && <span className="text-muted"> (you)</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-4 divide-y divide-line border-t border-line">
        <SettingRow label="Trash" description="How long deleted pages stay in the Trash before they are deleted for good.">
          <Segmented
            label="Trash retention"
            value={retention === null ? "never" : String(retention)}
            options={retentionOptions}
            onChange={(value) => setTrashRetentionDays(workspaceDoc, value === "never" ? null : Number(value))}
          />
        </SettingRow>
        {shared && (
          <div className="flex items-center justify-between gap-6 py-3.5">
            <div className="min-w-0">
              <div className="text-[14.5px] text-fg">Backup</div>
              <div
                className="mt-0.5 text-[13.5px] text-muted"
                title={backup.status === "ready" ? new Date(backup.at).toLocaleString() : undefined}
              >
                {backup.status === "ready"
                  ? `Last backup ${relativeTime(backup.at).toLowerCase()}`
                  : BACKUP_TEXT[backup.status]}
              </div>
            </div>
            <SecondaryButton onClick={() => onRestore(teamspace)}>
              <History className="size-3.5" /> Restore from backup…
            </SecondaryButton>
          </div>
        )}
      </div>
    </div>
  );
}
