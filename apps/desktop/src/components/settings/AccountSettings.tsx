import { useState } from "react";
import { LogIn, LogOut } from "lucide-react";
import { signOut, userColor, useSession } from "../../lib/session";
import { PrimaryButton, SecondaryButton } from "../ui/Dialog";
import { Avatar } from "../SyncBadge";
import { SettingRow, SettingsHeading } from "./controls";

/** The GitHub account, relay and teamspace of this device. `onSignIn` opens the sign-in flow. */
export function AccountSettings({ onSignIn }: { onSignIn: () => void }) {
  const user = useSession((s) => s.user);
  const relay = useSession((s) => s.relay);
  const teamspace = useSession((s) => s.teamspaces.find((t) => t.repoId === s.activeRepoId) ?? null);
  const [error, setError] = useState<string | null>(null);

  const doSignOut = () => {
    setError(null);
    signOut().catch((reason: unknown) => {
      console.error("Sign-out failed", reason);
      setError("Couldn't sign out. Try again.");
    });
  };

  return (
    <div>
      <SettingsHeading>Account and sync</SettingsHeading>

      {user ? (
        <div className="mt-4 flex items-center gap-3 rounded-card border border-line bg-surface p-3">
          <Avatar user={{ login: user.login, avatar: user.avatarUrl, color: userColor(user.id) }} size={36} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14.5px] font-medium">{user.name ?? user.login}</div>
            <div className="truncate text-[13.5px] text-muted">@{user.login} on GitHub</div>
          </div>
          <SecondaryButton onClick={doSignOut}>
            <LogOut className="size-3.5" /> Sign out
          </SecondaryButton>
        </div>
      ) : (
        <div className="mt-4 rounded-card border border-line bg-surface p-4">
          <p className="text-[14px] text-muted">
            Sign in with GitHub through your team's relay to share and sync teamspaces. Local notes work without an account.
          </p>
          <div className="mt-3">
            <PrimaryButton onClick={onSignIn}>
              <LogIn className="size-3.5" /> Sign in with GitHub
            </PrimaryButton>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-[13.5px] text-danger">{error}</p>}

      <div className="mt-4 divide-y divide-line border-t border-line">
        <SettingRow label="Relay" description={relay ? relay.url : "No relay chosen yet. It is set when you sign in."}>
          {user && <SecondaryButton onClick={onSignIn}>Change</SecondaryButton>}
        </SettingRow>
        <SettingRow
          label="Teamspace"
          description={teamspace ? `Synced with ${teamspace.fullName}.` : "Local notes on this device. Switch teamspaces from the menu at the top left."}
        >
          {null}
        </SettingRow>
      </div>
    </div>
  );
}
