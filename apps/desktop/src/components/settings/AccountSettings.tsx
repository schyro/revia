import { useState } from "react";
import { LogIn, LogOut } from "lucide-react";
import { signOut, userColor, useSession } from "../../lib/session";
import { PrimaryButton, SecondaryButton } from "../ui/Dialog";
import { Avatar } from "../SyncBadge";
import { SettingRow, SettingsHeading } from "./controls";
import { RelayStatus } from "./RelayStatus";
import { useTranslation } from "../../lib/i18n";

/** The GitHub account, relay and teamspace of this device. `onSignIn` opens the sign-in flow. */
export function AccountSettings({ onSignIn }: { onSignIn: () => void }) {
  const t = useTranslation();
  const user = useSession((s) => s.user);
  const relay = useSession((s) => s.relay);
  const teamspace = useSession((s) => s.teamspaces.find((t) => t.repoId === s.activeRepoId) ?? null);
  const [error, setError] = useState<string | null>(null);

  const doSignOut = () => {
    setError(null);
    signOut().catch((reason: unknown) => {
      console.error("Sign-out failed", reason);
      setError(t("auth.signOut.failed"));
    });
  };

  return (
    <div>
      <SettingsHeading>{t("settings.account.title")}</SettingsHeading>

      {user ? (
        <div className="mt-4 flex items-center gap-3 rounded-card border border-line bg-surface p-3">
          <Avatar user={{ login: user.login, avatar: user.avatarUrl, color: userColor(user.id) }} size={36} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14.5px] font-medium">{user.name ?? user.login}</div>
            <div className="truncate text-[13.5px] text-muted">@{user.login} {t("settings.account.onGitHub")}</div>
          </div>
          <SecondaryButton onClick={doSignOut}>
            <LogOut className="size-3.5" /> {t("auth.signOut.title")}
          </SecondaryButton>
        </div>
      ) : (
        <div className="mt-4 rounded-card border border-line bg-surface p-4">
          <p className="text-[14px] text-muted">
            {t("settings.account.signInDescription")}
          </p>
          <div className="mt-3">
            <PrimaryButton onClick={onSignIn}>
              <LogIn className="size-3.5" /> {t("auth.signIn.withGitHub")}
            </PrimaryButton>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-[13.5px] text-danger">{error}</p>}

      <div className="mt-4 divide-y divide-line border-t border-line">
        <SettingRow label={t("auth.relay.label")} description={relay ? relay.url : t("settings.account.relayNotSet")}>
          {user && <SecondaryButton onClick={onSignIn}>{t("common.change")}</SecondaryButton>}
        </SettingRow>
        <RelayStatus />
        <SettingRow
          label={t("settings.teamspace.title")}
          description={teamspace ? t("settings.account.syncedWith", { name: teamspace.fullName }) : t("settings.account.localNotesDescription")}
        >
          {null}
        </SettingRow>
      </div>
    </div>
  );
}
