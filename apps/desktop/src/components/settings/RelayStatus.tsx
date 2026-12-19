import { useState } from "react";
import { Check, ChevronDown, CircleAlert, Copy, RefreshCw } from "lucide-react";
import { useTranslation } from "../../lib/i18n";
import { checkRelay, MIN_IMAGE_RELAY, supportsImages, useSession } from "../../lib/session";

const source = "https://github.com/schyro/revia/tree/main/apps/relay";

function UpdateGuide() {
  const t = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <details className="group mt-3 border-t border-line pt-2">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 font-medium text-accent">
        <ChevronDown aria-hidden className="size-4 group-open:rotate-180" />{t("relay.guide")}
      </summary>
      <div className="mt-3 space-y-3 text-muted">
        <p>{t("relay.owner")}</p>
        <div className="flex items-center gap-2 rounded-control border border-line bg-panel-2 px-2.5 py-1.5">
          <code className="min-w-0 flex-1 select-text text-[12px] break-all text-fg">{source}</code>
          <button type="button" data-tooltip={t(copied ? "relay.copied" : "relay.copy")}
            aria-label={t(copied ? "relay.copied" : "relay.copy")}
            className="shrink-0 rounded-control p-1 hover:bg-hover hover:text-fg"
            onClick={() => void navigator.clipboard.writeText(source).then(() => setCopied(true), () => setCopied(false))}>
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          </button>
        </div>
        <div>
          <h4 className="font-medium text-fg">{t("relay.gitTitle")}</h4>
          <ol className="mt-1 list-decimal space-y-1 pl-5">
            <li>{t("relay.gitSource")}</li>
            <li>{t("relay.gitConfig")}</li>
            <li>{t("relay.gitDeploy")}</li>
          </ol>
        </div>
        <div>
          <h4 className="font-medium text-fg">{t("relay.manualTitle")}</h4>
          <p className="mt-1">{t("relay.manual")}</p>
          <pre className="mt-2 select-text rounded-control bg-panel-2 p-2.5 text-[12px] text-fg"><code>{"npm install\nnpx wrangler deploy"}</code></pre>
        </div>
        <p>{t("relay.verify")}</p>
      </div>
    </details>
  );
}

/** Account shows the installed version. Teamspace only needs a notice when storage can't be shown. */
export function RelayStatus({ compact = false }: { compact?: boolean }) {
  const t = useTranslation();
  const relay = useSession((s) => s.relay);
  const status = useSession((s) => s.relayStatus);
  const supported = supportsImages(relay);
  if (!relay || (compact && supported)) return null;
  const busy = status === "checking";
  const failed = status === "unreachable";
  const old = supported === false && !failed;
  const version = relay.relayVersion;
  return (
    <section aria-label={t("relay.version")} className={`my-3 rounded-card border p-3.5 text-[13.5px] ${old ? "border-amber-500/40 bg-amber-500/5" : "border-line bg-surface"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 font-medium" role="status">
          {old && <CircleAlert className="size-4 shrink-0 text-amber-500" aria-hidden />}
          {t(failed ? "relay.checkFailed" : old ? "relay.outdated" : busy || !supported ? "relay.checking" : "relay.compatible")}
        </div>
        <button type="button" disabled={busy} onClick={() => void checkRelay()}
          className="flex shrink-0 items-center gap-1.5 rounded-control px-2 py-1 text-accent hover:bg-hover disabled:opacity-60">
          <RefreshCw aria-hidden className={`size-3.5 ${busy ? "animate-spin" : ""}`} />{t("relay.recheck")}
        </button>
      </div>
      {failed && <p className="mt-1 text-muted">{t("relay.connection")}</p>}
      {!failed && (version || old) && (
        <p className="mt-1 break-words text-muted">
          {version ? t("relay.installed", { version }) : t("relay.unversioned")}
          {old && " · " + t("relay.required", { version: MIN_IMAGE_RELAY })}
        </p>
      )}
      {old && (
        <>
          <p className="mt-2 text-muted">{t("relay.reason")}</p>
          <UpdateGuide />
        </>
      )}
    </section>
  );
}
