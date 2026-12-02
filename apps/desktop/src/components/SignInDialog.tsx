import { useEffect, useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { authCancel, authStart, authWait, type DeviceCode } from "../lib/auth-api";
import { useSession } from "../lib/session";
import { Dialog, SecondaryButton } from "./ui/Dialog";

/** GitHub device-flow sign-in: shows the code, opens GitHub, waits for approval. */
export function SignInDialog({ open, onClose, onSignedIn }: { open: boolean; onClose: () => void; onSignedIn?: () => void }) {
  const setUser = useSession((s) => s.setUser);
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setCode(null);
    setError(null);
    authStart()
      .then((device) => {
        if (!active) return;
        setCode(device);
        return authWait().then((user) => {
          if (!active) return;
          setUser(user);
          onSignedIn?.();
          onClose();
        });
      })
      .catch((e: unknown) => active && setError(String(e)));
    return () => {
      active = false;
      void authCancel().catch(() => undefined);
    };
  }, [open, setUser, onClose, onSignedIn]);

  return (
    <Dialog open={open} onClose={onClose} title="Sign in with GitHub">
      {error ? (
        <p className="text-sm text-danger">{error}</p>
      ) : !code ? (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="size-4 animate-spin" /> Contacting GitHub…
        </p>
      ) : (
        <div className="text-sm text-muted">
          <p>GitHub opened in your browser. Enter this code there to sign in:</p>
          <div className="my-4 flex items-center justify-center gap-2">
            <code className="rounded-[12px] border border-line-strong bg-panel-2 px-4 py-2 font-mono text-2xl font-semibold tracking-[0.2em] text-fg">
              {code.userCode}
            </code>
            <button
              type="button"
              aria-label="Copy code"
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
            <Loader2 className="size-4 animate-spin" /> Waiting for you to approve on {new URL(code.verificationUri).host}…
          </p>
        </div>
      )}
      <div className="mt-5 flex justify-end">
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
      </div>
    </Dialog>
  );
}
