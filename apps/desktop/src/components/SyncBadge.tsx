import { useState } from "react";
import { AlertTriangle, CloudOff, HardDrive, Loader2, Cloud, LogIn } from "lucide-react";
import { usePresenceUsers, useSyncStatus, type PresenceUser } from "../lib/presence";
import { useLocalSaveFailing } from "../lib/persistence/status";
import { useSession } from "../lib/session";
import { useTranslation } from "../lib/i18n";

const labels = {
  local: { Icon: HardDrive, labelKey: "sync.local" },
  "signed-out": { Icon: LogIn, labelKey: "sync.signedOutDescription" },
  offline: { Icon: CloudOff, labelKey: "sync.offlineDescription" },
  syncing: { Icon: Loader2, labelKey: "sync.syncing" },
  synced: { Icon: Cloud, labelKey: "sync.synced" },
} as const;

/** Sync state of the active workspace, for page headers. */
export function SyncBadge() {
  const t = useTranslation();
  const hasTeamspace = useSession((s) => s.activeRepoId !== null);
  const status = useSyncStatus(hasTeamspace);
  const saveFailing = useLocalSaveFailing();
  // A failing local write outranks every sync state: edits may exist only in memory.
  if (saveFailing) {
    const label = t("sync.localFailedDescription");
    return (
      <span data-tooltip={label} role="status" className="inline-flex items-center gap-1.5 text-xs text-danger">
        <AlertTriangle className="size-3.5" /> {t("sync.localFailed")}
      </span>
    );
  }
  const { Icon, labelKey } = labels[status];
  const label = t(labelKey);
  const short = status === "signed-out" ? t("sync.signedOut") : status === "offline" ? t("sync.offline") : label;
  return (
    <span data-tooltip={label} className={`inline-flex items-center gap-1.5 text-xs ${status === "offline" || status === "signed-out" ? "text-danger/80" : "text-faint"}`}>
      <Icon className={`size-3.5 ${status === "syncing" ? "animate-spin" : ""}`} /> {short}
    </span>
  );
}

export function OnlineAvatars() {
  const t = useTranslation();
  const users = usePresenceUsers();
  if (!users?.length) return null;
  return (
    <div className="flex shrink-0 items-center -space-x-1.5" role="group" aria-label={t("sync.onlineTeammates")}>
      {users.slice(0, 5).map((user) => (
        <Avatar key={user.id} user={user} />
      ))}
      {users.length > 5 && <span data-tooltip={users.slice(5).map((user) => user.login).join(", ")} className="pl-2.5 text-xs text-faint">+{users.length - 5}</span>}
    </div>
  );
}

export function Avatar({ user, size = 24, ring = true }: { user: Pick<PresenceUser, "login" | "avatar" | "color">; size?: number; ring?: boolean }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return user.avatar && user.avatar !== failedSrc ? (
    <img
      src={user.avatar}
      alt={user.login}
      data-tooltip={user.login}
      onError={() => setFailedSrc(user.avatar)}
      style={{ width: size, height: size, boxShadow: ring ? `0 0 0 2px var(--bg), 0 0 0 3.5px ${user.color}` : undefined }}
      className="block max-w-none shrink-0 rounded-full object-cover object-center"
    />
  ) : (
    <span
      role="img"
      aria-label={user.login}
      data-tooltip={user.login}
      style={{ width: size, height: size, background: user.color, boxShadow: ring ? "0 0 0 2px var(--bg)" : undefined }}
      className="grid shrink-0 place-items-center rounded-full text-[10px] leading-none font-bold text-white uppercase"
    >
      {user.login.slice(0, 2)}
    </span>
  );
}
