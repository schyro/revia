import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Check, Copy, ExternalLink, Loader2, ShieldCheck, TriangleAlert } from "lucide-react";
import { authErrorText, listAppRepos, relayConnect, type RelayConfig } from "../lib/auth-api";
import { buildInvite, useInvites, type Invite } from "../lib/invite";
import { toWebLink, WEB_LINK_BASE } from "../lib/web-link";
import { activeTeamspace, loadUser, useSession } from "../lib/session";
import { useTranslation } from "../lib/i18n";
import { showError, showToast } from "../lib/toast";
import { Dialog, PrimaryButton, SecondaryButton } from "./ui/Dialog";
import { SignInDialog } from "./SignInDialog";
import { Trans } from "./ui/Trans";

const strong = (text: string) => <strong className="font-semibold text-fg">{text}</strong>;
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Copies `text` and shows a check for a moment. */
function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useTranslation();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={label}
      data-tooltip={label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            showToast({ message: t("toast.linkCopied") });
          },
          (error: unknown) => {
            console.error("Could not copy to the clipboard", error);
            showError(t("toast.copyFailed"));
          },
        );
      }}
      className="grid size-9 shrink-0 place-items-center rounded-[10px] border border-line text-muted hover:bg-hover hover:text-fg"
    >
      {copied ? <Check className="size-4 text-accent" /> : <Copy className="size-4" />}
    </button>
  );
}

/** Shows the active teamspace's invite link and how to give someone access. */
export function InvitePeopleDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslation();
  const relay = useSession((s) => s.relay);
  const teamspace = activeTeamspace();
  if (!teamspace || !relay) return null;
  const link = toWebLink(buildInvite({ relay: relay.url, repoId: teamspace.repoId, fullName: teamspace.fullName }));
  const [owner, repo] = teamspace.fullName.split("/");
  const accessUrl = `https://github.com/${encodeURIComponent(owner ?? "")}/${encodeURIComponent(repo ?? "")}/settings/access`;

  return (
    <Dialog open={open} onClose={onClose} title={t("invite.people.title", { name: teamspace.fullName })}>
      <ol className="space-y-4 text-sm text-muted">
        <li>
          <p className="font-medium text-fg">{t("invite.people.step1")}</p>
          <p className="mt-1">{t("invite.people.step1Hint")}</p>
          <a
            href={accessUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex items-center gap-1 text-[13px] text-accent hover:underline"
          >
            {t("invite.people.openGitHub")} <ExternalLink className="size-3.5" />
          </a>
        </li>
        <li>
          <p className="font-medium text-fg">{t("invite.people.step2")}</p>
          <div className="mt-2 flex items-center gap-2">
            <input
              readOnly
              value={link}
              aria-label={t("invite.people.link")}
              onFocus={(event) => event.currentTarget.select()}
              className="min-w-0 flex-1 rounded-[10px] border border-line bg-panel px-3 py-2 font-mono text-[12px] text-fg outline-none focus:border-accent"
            />
            <CopyButton text={link} label={t("invite.people.copy")} />
          </div>
          <p className="mt-2">{t("invite.people.step2Hint")}</p>
        </li>
      </ol>
      <p className="mt-4 flex items-start gap-2 rounded-[10px] bg-panel-2 px-3 py-2 text-[12.5px] text-muted">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-accent" />
        {t("invite.people.safety")}
      </p>
      <div className="mt-5 flex justify-end">
        <SecondaryButton onClick={onClose}>{t("common.close")}</SecondaryButton>
      </div>
    </Dialog>
  );
}

/** Lets someone paste an invite link when clicking it did not open the app. */
export function JoinWithLinkDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslation();
  const [text, setText] = useState("");
  useEffect(() => {
    if (open) setText("");
  }, [open]);
  const submit = () => {
    if (!text.trim()) return;
    onClose();
    useInvites.getState().receive(text);
  };
  return (
    <Dialog open={open} onClose={onClose} title={t("invite.join.pasteTitle")}>
      <p className="text-sm text-muted">{t("invite.join.pasteHint")}</p>
      <input
        autoFocus
        autoComplete="off"
        spellCheck={false}
        value={text}
        placeholder={`${WEB_LINK_BASE}#join?…`}
        aria-label={t("invite.join.pasteTitle")}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          submit();
        }}
        className="mt-3 w-full rounded-[10px] border border-line bg-panel px-3 py-2 font-mono text-[12px] text-fg outline-none placeholder:text-faint focus:border-accent"
      />
      <div className="mt-5 flex justify-end gap-2">
        <SecondaryButton onClick={onClose}>{t("common.cancel")}</SecondaryButton>
        <PrimaryButton onClick={submit} disabled={!text.trim()}>
          {t("common.continue")}
        </PrimaryButton>
      </div>
    </Dialog>
  );
}

type Phase =
  | { kind: "confirm" }
  | { kind: "working" }
  | { kind: "signin"; relay: RelayConfig }
  | { kind: "noAccess" }
  | { kind: "error"; message: string };

/**
 * Answers an invite link, from the OS or pasted. Nothing happens before the user
 * confirms; then the app connects to the invite's relay (Rust signs out first if it
 * differs from the current one), signs in if needed, and adds the teamspace only if
 * GitHub lists its repo id among the repos this account can reach.
 */
export function JoinInviteDialog() {
  const t = useTranslation();
  const navigate = useNavigate();
  const invite = useInvites((s) => s.pending);
  const invalid = useInvites((s) => s.invalid);
  const dismiss = useInvites((s) => s.dismiss);
  const currentRelay = useSession((s) => s.relay);
  const user = useSession((s) => s.user);
  const [phase, setPhase] = useState<Phase>({ kind: "confirm" });
  // Bumped per invite, so a late answer for an earlier one is ignored.
  const run = useRef(0);

  useEffect(() => {
    run.current++;
    setPhase({ kind: "confirm" });
  }, [invite]);

  const finish = (joined: Invite, fullName: string) => {
    const session = useSession.getState();
    session.addTeamspace({ repoId: joined.repoId, fullName });
    dismiss();
    void navigate({ to: "/" });
    session.setActive(joined.repoId);
  };

  const check = (target: Invite) => {
    const id = run.current;
    setPhase({ kind: "working" });
    listAppRepos()
      .then((repos) => {
        if (id !== run.current) return;
        // The id decides; the name in the link is only a label.
        const repo = repos.find((r) => r.id === target.repoId);
        if (repo) finish(target, repo.full_name);
        else setPhase({ kind: "noAccess" });
      })
      .catch((error: unknown) => id === run.current && setPhase({ kind: "error", message: String(error) }));
  };

  const join = async (target: Invite) => {
    const id = run.current;
    setPhase({ kind: "working" });
    try {
      let relay = useSession.getState().relay;
      if (relay?.url !== target.relay) {
        relay = await relayConnect(target.relay);
        useSession.getState().setRelay(relay);
        await loadUser();
      }
      if (id !== run.current) return;
      if (useSession.getState().user) check(target);
      else setPhase({ kind: "signin", relay });
    } catch (error) {
      if (id === run.current) setPhase({ kind: "error", message: String(error) });
    }
  };

  if (invalid) {
    return (
      <Dialog open onClose={dismiss} title={t("invite.join.title")}>
        <p className="text-sm text-muted">{t("invite.join.invalid")}</p>
        <div className="mt-5 flex justify-end">
          <SecondaryButton onClick={dismiss}>{t("common.close")}</SecondaryButton>
        </div>
      </Dialog>
    );
  }
  if (!invite) return null;

  if (phase.kind === "signin") {
    return (
      <SignInDialog
        open
        relay={phase.relay}
        onClose={() => {
          // Closed without signing in: the invite is dropped; signing in continues below.
          if (!useSession.getState().user) dismiss();
        }}
        onSignedIn={() => check(invite)}
      />
    );
  }

  const otherRelay = currentRelay && currentRelay.url !== invite.relay ? currentRelay : null;
  const alreadyIn = useSession.getState().teamspaces.some((s) => s.repoId === invite.repoId) && currentRelay?.url === invite.relay;

  return (
    <Dialog open onClose={dismiss} title={t("invite.join.title")}>
      {phase.kind === "noAccess" ? (
        <p className="text-sm text-muted">
          <Trans messageKey="invite.join.noAccess" values={{ name: strong(invite.fullName), account: strong(user?.login ?? "") }} />
        </p>
      ) : phase.kind === "error" ? (
        <p className="text-sm text-danger">{authErrorText(phase.message, t)}</p>
      ) : (
        <div className="space-y-3 text-sm text-muted">
          <p>
            <Trans messageKey="invite.join.summary" values={{ name: strong(invite.fullName), relay: strong(hostOf(invite.relay)) }} />
          </p>
          <p>{t("invite.join.trust")}</p>
          {otherRelay && (
            <p className="flex items-start gap-2 rounded-[10px] bg-panel-2 px-3 py-2 text-[12.5px]">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />
              <span>
                <Trans messageKey="invite.join.otherRelay" values={{ current: strong(hostOf(otherRelay.url)) }} />
              </span>
            </p>
          )}
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <SecondaryButton onClick={dismiss}>{phase.kind === "noAccess" || phase.kind === "error" ? t("common.close") : t("common.cancel")}</SecondaryButton>
        {phase.kind === "noAccess" ? (
          <PrimaryButton onClick={() => check(invite)}>{t("invite.join.retry")}</PrimaryButton>
        ) : phase.kind === "error" ? (
          <PrimaryButton onClick={() => void join(invite)}>{t("invite.join.retry")}</PrimaryButton>
        ) : (
          <PrimaryButton onClick={() => (alreadyIn ? finish(invite, invite.fullName) : void join(invite))} disabled={phase.kind === "working"}>
            {phase.kind === "working" && <Loader2 className="size-4 animate-spin" />} {alreadyIn ? t("invite.join.open") : t("invite.join.join")}
          </PrimaryButton>
        )}
      </div>
    </Dialog>
  );
}
