import type YProvider from "y-partyserver/provider";
import { CloudOff, HardDrive, Loader2, Cloud, LogIn } from "lucide-react";
import { usePresence, useSyncStatus, type PresenceUser } from "../lib/presence";
import { useSession } from "../lib/session";

const labels = {
  local: { Icon: HardDrive, text: "Saved on this device" },
  "signed-out": { Icon: LogIn, text: "Signed out — changes stay on this device" },
  offline: { Icon: CloudOff, text: "Offline — changes sync when you reconnect" },
  syncing: { Icon: Loader2, text: "Syncing…" },
  synced: { Icon: Cloud, text: "Synced" },
} as const;

/** Sync state of the active workspace, for page headers. */
export function SyncBadge() {
  const hasTeamspace = useSession((s) => s.activeRepoId !== null);
  const status = useSyncStatus(hasTeamspace);
  const { Icon, text } = labels[status];
  const short = status === "signed-out" ? "Signed out" : status === "offline" ? "Offline" : text;
  return (
    <span title={text} className={`inline-flex items-center gap-1.5 text-xs ${status === "offline" || status === "signed-out" ? "text-danger/80" : "text-faint"}`}>
      <Icon className={`size-3.5 ${status === "syncing" ? "animate-spin" : ""}`} /> {short}
    </span>
  );
}

/** Avatars of the other people who have this doc open. */
export function PresenceAvatars({ provider }: { provider: YProvider | null }) {
  const users = usePresence(provider);
  if (users.length === 0) return null;
  return (
    <div className="flex items-center -space-x-1.5" aria-label={`${users.length} viewing`}>
      {users.slice(0, 5).map((user) => (
        <Avatar key={user.id} user={user} />
      ))}
      {users.length > 5 && <span className="pl-2.5 text-xs text-faint">+{users.length - 5}</span>}
    </div>
  );
}

export function Avatar({ user, size = 24 }: { user: Pick<PresenceUser, "login" | "avatar" | "color">; size?: number }) {
  return user.avatar ? (
    <img
      src={user.avatar}
      alt={user.login}
      title={user.login}
      style={{ width: size, height: size, boxShadow: `0 0 0 2px var(--bg), 0 0 0 3.5px ${user.color}` }}
      className="rounded-full"
    />
  ) : (
    <span
      title={user.login}
      style={{ width: size, height: size, background: user.color, boxShadow: "0 0 0 2px var(--bg)" }}
      className="grid place-items-center rounded-full text-[10px] font-bold text-white uppercase"
    >
      {user.login.slice(0, 2)}
    </span>
  );
}
