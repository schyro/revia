import { useEffect, useRef, useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { authCancel, authErrorText, authStart, authWait, relayConnect, type DeviceCode, type RelayConfig } from "../lib/auth-api";
import { loadRelay, loadUser, useSession } from "../lib/session";
import { parseInvite, useInvites } from "../lib/invite";
import { Dialog, PrimaryButton, SecondaryButton } from "./ui/Dialog";
import { useTranslation } from "../lib/i18n";
import { Trans } from "./ui/Trans";

type Step = "relay" | "confirm" | "device";

const RELAY_PLACEHOLDER = "https://revia-relay.example.workers.dev";

/**
 * Sign-in in three steps: choose the team's relay (it supplies the GitHub App),
 * confirm where the sign-in goes, then the GitHub device flow (shows the code,
 * opens GitHub, waits for approval). The device flow starts only after the
 * confirmation.
 */
export function SignInDialog({
  open,
  onClose,
  onSignedIn,
  relay: givenRelay,
}: {
  open: boolean;
  onClose: () => void;
  onSignedIn?: () => void;
  /** A relay already connected (from an invite): start at the confirmation step. */
  relay?: RelayConfig | null;
}) {
  const t = useTranslation();
  const setUser = useSession((s) => s.setUser);
  const setRelay = useSession((s) => s.setRelay);
  const [step, setStep] = useState<Step>("relay");
  const [url, setUrl] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [relay, setChosenRelay] = useState<RelayConfig | null>(null);
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Parents pass inline callbacks; they must not restart the device flow.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onSignedInRef = useRef(onSignedIn);
  onSignedInRef.current = onSignedIn;
  // Bumped on open and close, so a late answer from an earlier run is ignored.
  const run = useRef(0);

  useEffect(() => {
    if (!open) return;
    run.current++;
    const saved = useSession.getState().relay;
    setStep("relay");
    setUrl(saved?.url ?? (import.meta.env.DEV ? "http://localhost:8787" : ""));
    setConnecting(false);
    setChosenRelay(givenRelay ?? null);
    if (givenRelay) setStep("confirm");
    setCode(null);
    setError(null);
    setCopied(false);
    return () => {
      run.current++;
      // Reset on close too: parents keep the dialog mounted, and a reopen must not
      // render one frame in the device step, which would start the flow unconfirmed.
      setStep("relay");
    };
    // The relay is read when the dialog opens; a later change must not restart it.
  }, [open]);

  useEffect(() => {
    if (!open || step !== "device") return;
    let active = true;
    setCode(null);
    setError(null);
    authStart()
      .then((device) => {
        // The relay may have reported a new GitHub App (and Rust signed out).
        void loadRelay();
        if (!active) return;
        setCode(device);
        return authWait().then((user) => {
          if (!active) return;
          setUser(user);
          onSignedInRef.current?.();
          onCloseRef.current();
        });
      })
      .catch((e: unknown) => active && setError(String(e)));
    return () => {
      active = false;
      void authCancel().catch(() => undefined);
    };
  }, [open, step, setUser]);

  const connect = () => {
    // A pasted invite link carries the relay and the teamspace: hand it to the invite flow.
    const invite = parseInvite(url);
    if (invite) {
      useInvites.getState().open(invite);
      onClose();
      return;
    }
    const id = run.current;
    setConnecting(true);
    setError(null);
    relayConnect(url.trim())
      .then((config) => {
        // Rust saved the relay and signed out if it changed: mirror both even if the dialog closed.
        setRelay(config);
        void loadUser();
        if (id !== run.current) return;
        setChosenRelay(config);
        setStep("confirm");
      })
      .catch((e: unknown) => id === run.current && setError(String(e)))
      .finally(() => id === run.current && setConnecting(false));
  };

  return (
    <Dialog open={open} onClose={onClose} title={step === "device" ? t("auth.signIn.withGitHub") : t("auth.signIn.title")}>
      {step === "relay" ? (
        <>
          <div className="text-sm text-muted">
            <label htmlFor="relay-url" className="block font-medium text-fg">
              {t("auth.relay.label")}
            </label>
            <p className="mt-1">{t("auth.relay.addressHint")}</p>
            <input
              id="relay-url"
              type="url"
              inputMode="url"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={url}
              placeholder={RELAY_PLACEHOLDER}
              onChange={(e) => {
                setUrl(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || connecting || !url.trim()) return;
                e.preventDefault();
                connect();
              }}
              className="mt-3 w-full rounded-[10px] border border-line bg-panel px-3 py-2 text-[13px] text-fg outline-none placeholder:text-faint focus:border-accent"
            />
            {error && <p className="mt-2 text-danger">{authErrorText(error, t)}</p>}
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <SecondaryButton onClick={onClose}>{t("common.cancel")}</SecondaryButton>
            <PrimaryButton onClick={connect} disabled={connecting || !url.trim()}>
              {connecting && <Loader2 className="size-4 animate-spin" />} {t("common.continue")}
            </PrimaryButton>
          </div>
        </>
      ) : step === "confirm" && relay ? (
        <>
          <p className="text-sm text-muted">
            <Trans
              messageKey="auth.relay.confirm"
              values={{ relay: <strong className="font-semibold text-fg">{new URL(relay.url).host}</strong> }}
            />
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <SecondaryButton onClick={() => setStep("relay")}>{t("common.change")}</SecondaryButton>
            <PrimaryButton onClick={() => setStep("device")}>{t("auth.signIn.withGitHub")}</PrimaryButton>
          </div>
        </>
      ) : (
        <>
          {error ? (
            <p className="text-sm text-danger">{authErrorText(error, t)}</p>
          ) : !code ? (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Loader2 className="size-4 animate-spin" /> {t("auth.signIn.contactingGitHub")}
            </p>
          ) : (
            <div className="text-sm text-muted">
              <p>{t("auth.signIn.enterCode")}</p>
              <div className="my-4 flex items-center justify-center gap-2">
                <code className="rounded-[12px] border border-line-strong bg-panel-2 px-4 py-2 font-mono text-2xl font-semibold tracking-[0.2em] text-fg">
                  {code.userCode}
                </code>
                <button
                  type="button"
                  aria-label={t("auth.signIn.copyCode")}
                  onClick={() => {
                    void navigator.clipboard.writeText(code.userCode);
                    setCopied(true);
                  }}
                  className="grid size-9 place-items-center rounded-[10px] text-muted hover:bg-hover hover:text-fg"
                >
                  {copied ? <Check className="size-4 text-accent" /> : <Copy className="size-4" />}
                </button>
              </div>
              <p className="flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" /> {t("auth.signIn.awaitingApproval", { site: new URL(code.verificationUri).host })}
              </p>
            </div>
          )}
          <div className="mt-5 flex justify-end gap-2">
            {error && <SecondaryButton onClick={() => setStep(relay ? "confirm" : "relay")}>{t("common.back")}</SecondaryButton>}
            <SecondaryButton onClick={onClose}>{t("common.cancel")}</SecondaryButton>
          </div>
        </>
      )}
    </Dialog>
  );
}
