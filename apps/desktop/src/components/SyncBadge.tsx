import { CloudOff, HardDrive, Loader2, Cloud, LogIn } from "lucide-react";
import { usePresenceUsers, useSyncStatus, type PresenceUser } from "../lib/presence";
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

export function OnlineAvatars() {
  const users = usePresenceUsers();
  if (!users?.length) return null;
  return (
    <div className="flex shrink-0 items-center -space-x-1.5" role="group" aria-label="Online teammates">
      {users.slice(0, 5).map((user) => (
        <Avatar key={user.id} user={user} />
      ))}
      {users.length > 5 && <span title={users.slice(5).map((user) => user.login).join(", ")} className="pl-2.5 text-xs text-faint">+{users.length - 5}</span>}
    </div>
  );
}

export function Avatar({ user, size = 24, ring = true }: { user: Pick<PresenceUser, "login" | "avatar" | "color">; size?: number; ring?: boolean }) {
  return user.avatar ? (
    <img
      src={user.avatar}
      alt={user.login}
      title={user.login}
      style={{ width: size, height: size, boxShadow: ring ? `0 0 0 2px var(--bg), 0 0 0 3.5px ${user.color}` : undefined }}
      className="block shrink-0 rounded-full object-cover object-center"
    />
  ) : (
    <span
      title={user.login}
      style={{ width: size, height: size, background: user.color, boxShadow: ring ? "0 0 0 2px var(--bg)" : undefined }}
      className="grid shrink-0 place-items-center rounded-full text-[10px] leading-none font-bold text-white uppercase"
    >
      {user.login.slice(0, 2)}
    </span>
  );
}
