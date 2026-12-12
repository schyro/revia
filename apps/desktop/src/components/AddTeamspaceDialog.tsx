import { useEffect, useState, type ReactNode } from "react";
import { Check, ExternalLink, Loader2, Lock } from "lucide-react";
import { authErrorText, githubGet } from "../lib/auth-api";
import { devMode, useSession, type Teamspace } from "../lib/session";
import { Dialog, SecondaryButton } from "./ui/Dialog";
import { useTranslation } from "../lib/i18n";

type Repo = { id: number; full_name: string; private: boolean };

/** Lists repos the Revia GitHub App is installed on and adds one as a teamspace. */
export function AddTeamspaceDialog({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: (t: Teamspace) => void }) {
  const t = useTranslation();
  const teamspaces = useSession((s) => s.teamspaces);
  const appSlug = useSession((s) => s.relay?.appSlug ?? null);
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || devMode) return;
    let active = true;
    setRepos(null);
    setError(null);
    (async () => {
      const { installations } = await githubGet<{ installations: { id: number }[] }>("/user/installations");
      const lists = await Promise.all(
        installations.map((i) => githubGet<{ repositories: Repo[] }>(`/user/installations/${i.id}/repositories?per_page=100`)),
      );
      return lists.flatMap((l) => l.repositories);
    })()
      .then((all) => active && setRepos(all))
      .catch((e: unknown) => active && setError(String(e)));
    return () => {
      active = false;
    };
  }, [open]);

  return (
    <Dialog open={open} onClose={onClose} title={t("workspace.addTeamspace.title")}>
      <p className="text-sm text-muted">
        {t("workspace.addTeamspace.description")}
      </p>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <HelpLink href="https://github.com/new">{t("workspace.addTeamspace.createRepository")}</HelpLink>
        {appSlug && (
          <HelpLink href={`https://github.com/apps/${encodeURIComponent(appSlug)}/installations/new`}>{t("workspace.addTeamspace.installApp")}</HelpLink>
        )}
      </div>
      <div className="mt-4 max-h-72 overflow-y-auto rounded-[12px] border border-line bg-panel-2/60">
        {error ? (
          <p className="p-4 text-sm text-danger">{authErrorText(error, t)}</p>
        ) : !repos ? (
          <p className="flex items-center gap-2 p-4 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" /> {t("workspace.addTeamspace.loading")}
          </p>
        ) : repos.length === 0 ? (
          <p className="p-4 text-sm text-muted">
            {t("workspace.addTeamspace.noRepositories")}
          </p>
        ) : (
          repos.map((repo) => {
            const added = teamspaces.some((t) => t.repoId === repo.id);
            return (
              <button
                key={repo.id}
                type="button"
                disabled={added}
                onClick={() => onAdded({ repoId: repo.id, fullName: repo.full_name })}
                className="flex w-full items-center gap-3 border-b border-line px-4 py-3 text-left text-sm last:border-b-0 hover:bg-hover disabled:opacity-60"
              >
                {repo.private && <Lock className="size-3.5 text-faint" />}
                <span className="min-w-0 flex-1 truncate font-medium">{repo.full_name}</span>
                {added && (
                  <span className="flex items-center gap-1 text-xs text-faint">
                    <Check className="size-3.5" /> {t("workspace.addTeamspace.added")}
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>
      <div className="mt-5 flex items-center justify-between">
        <HelpLink href="https://github.com/settings/installations">{t("workspace.addTeamspace.manageInstallations")}</HelpLink>
        <SecondaryButton onClick={onClose}>{t("common.close")}</SecondaryButton>
      </div>
    </Dialog>
  );
}

/** A small external link to GitHub, opened in the system browser. */
function HelpLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
      {children} <ExternalLink className="size-3" />
    </a>
  );
}
