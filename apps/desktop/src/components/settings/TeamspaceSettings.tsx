import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { imageRetentionDays, setImageRetentionDays, setTrashRetentionDays, trashRetentionDays } from "@revia/core";
import { githubGet } from "../../lib/auth-api";
import { useMembers } from "../../lib/members";
import { activeTeamspace, devMode, MIN_IMAGE_RETENTION_RELAY, supportsImages, userColor, useSession, type Teamspace } from "../../lib/session";
import { retentionOptions, useWorkspaceSettings } from "../../lib/trash";
import { workspaceDoc } from "../../lib/workspace";
import { relativeTime } from "../InboxPanel";
import { Avatar } from "../SyncBadge";
import { SecondaryButton } from "../ui/Dialog";
import { SettingRow, SettingsHeading, Segmented } from "./controls";
import { useLocale, useTranslation } from "../../lib/i18n";
import { TeamspaceStorage } from "./TeamspaceStorage";
import { RelayStatus } from "./RelayStatus";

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
  off: "backup.status.disabled",
  loading: "backup.status.checking",
  none: "backup.status.none",
  failed: "backup.status.failed",
} as const;

/** Settings of the active teamspace: members, Trash retention and backups. */
export function TeamspaceSettings({ onRestore }: { onRestore: (teamspace: Teamspace) => void }) {
  const t = useTranslation();
  const locale = useLocale();
  const user = useSession((s) => s.user);
  const activeRepoId = useSession((s) => s.activeRepoId);
  const teamspace = activeRepoId === null ? null : activeTeamspace();
  const members = useMembers();
  const settings = useWorkspaceSettings();
  const retention = trashRetentionDays(settings);
  const imageRetention = imageRetentionDays(settings);
  const backup = useLastBackup(teamspace, user !== null && !devMode);
  const shared = teamspace !== null && user !== null;
  const images = useSession((s) => supportsImages(s.relay));
  const imageRetentionApplies = useSession((s) => supportsImages(s.relay, MIN_IMAGE_RETENTION_RELAY) === true);

  return (
    <div>
      <SettingsHeading>{t("settings.teamspace.title")}</SettingsHeading>
      <p className="mt-1 truncate text-[14px] text-muted">
        {teamspace ? teamspace.fullName : t("workspace.localNotesOnDevice")}
      </p>
      <RelayStatus compact />
      {!shared && (
        <p className="mt-4 rounded-card border border-line bg-surface p-4 text-[14px] text-muted">
          {teamspace
            ? t("settings.teamspace.signInRequired")
            : t("settings.teamspace.sharedWorkspaceRequired")}
        </p>
      )}

      {shared && (
        <section className="mt-6" aria-label={t("workspace.members")}>
          <h3 className="text-[14.5px] font-medium">{t("workspace.members")}</h3>
          <ul className="mt-2 flex flex-col gap-0.5">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 rounded-control px-1 py-1.5">
                <Avatar user={{ login: m.login, avatar: m.avatarUrl, color: userColor(m.id) }} size={28} />
                <span className="min-w-0 flex-1 truncate text-[14px]">
                  {m.login}
                  {m.id === user.id && <span className="text-muted"> {t("workspace.currentMember")}</span>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {shared && images && <TeamspaceStorage key={`${teamspace.repoId}-${user.id}`} space={teamspace} />}
      <div className="mt-4 divide-y divide-line border-t border-line">
        <SettingRow label={t("navigation.trash")} description={t("trash.retention.description")}>
          <Segmented
            label={t("trash.retention.label")}
            value={retention === null ? "never" : String(retention)}
            options={retentionOptions(retention, t)}
            onChange={(value) => setTrashRetentionDays(workspaceDoc, value === "never" ? null : Number(value))}
          />
        </SettingRow>
        {shared && images && imageRetentionApplies && (
          <SettingRow label={t("storage.retention.title")} description={t("storage.retention.description")}>
            <Segmented
              label={t("storage.retention.label")}
              value={String(imageRetention)}
              options={retentionOptions(imageRetention, t)}
              onChange={(value) => setImageRetentionDays(workspaceDoc, Number(value))}
            />
          </SettingRow>
        )}
        {shared && (
          <div className="flex items-center justify-between gap-6 py-3.5">
            <div className="min-w-0">
              <div className="text-[14.5px] text-fg">{t("backup.title")}</div>
              <div
                className="mt-0.5 text-[13.5px] text-muted"
                data-tooltip={backup.status === "ready" ? new Date(backup.at).toLocaleString(locale) : undefined}
              >
                {backup.status === "ready"
                  ? t("backup.status.lastBackup", { time: relativeTime(backup.at).toLocaleLowerCase(locale) })
                  : t(BACKUP_TEXT[backup.status])}
              </div>
            </div>
            <SecondaryButton onClick={() => onRestore(teamspace)}>
              <History className="size-3.5" /> {t("backup.restore.menu")}
            </SecondaryButton>
          </div>
        )}
      </div>
    </div>
  );
}
