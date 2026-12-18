import { useState } from "react";
import { Link, useNavigate, useRouter, useRouterState, type ErrorComponentProps } from "@tanstack/react-router";
import { version } from "../../package.json";
import { useTranslation } from "../lib/i18n";
import { WindowControls, windowControlsInset } from "./WindowControls";

const secondary = "rounded-control border border-line px-3 py-1.5 text-[13px] font-medium hover:bg-hover";
const primary = "rounded-control bg-accent px-3 py-1.5 text-[13px] font-medium text-on-accent hover:opacity-90";

/** The card shown in place of content that failed to render. */
export function ErrorCard({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useTranslation();
  const navigate = useNavigate();
  const route = useRouterState({ select: (state) => state.location.href });
  const [copied, setCopied] = useState(false);

  const goHome = () => {
    // Leaving the route clears its error; on Home itself only a retry can.
    if (route === "/") onRetry();
    else void navigate({ to: "/" });
  };

  const copyDetails = () => {
    const { message, stack } = error instanceof Error ? error : { message: String(error), stack: undefined };
    const details = [`Message: ${message}`, `Version: ${version}`, `Route: ${route}`, "", stack ?? ""].join("\n");
    navigator.clipboard.writeText(details).then(
      () => setCopied(true),
      (reason: unknown) => console.error("Could not copy to the clipboard", reason),
    );
  };

  return (
    <div role="alert" className="mx-auto w-full max-w-md rounded-card border border-line bg-panel p-6 text-center shadow-card">
      <h2 className="text-base font-semibold">{t("errors.title")}</h2>
      <p className="mt-1 text-[13px] text-muted">{t("errors.description")}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <button type="button" onClick={onRetry} className={primary}>
          {t("errors.tryAgain")}
        </button>
        <button type="button" onClick={goHome} className={secondary}>
          {t("errors.goHome")}
        </button>
        <button type="button" onClick={copyDetails} className={secondary}>
          {copied ? t("errors.copied") : t("errors.copyDetails")}
        </button>
      </div>
    </div>
  );
}

/** Fills the page area in place of a route. The empty top strip keeps the window draggable. */
function ErrorPage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div data-tauri-drag-region className={`h-12 shrink-0 ${windowControlsInset}`} />
      <div className="grid flex-1 place-items-center overflow-y-auto px-8 pb-12">{children}</div>
    </div>
  );
}

export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const retry = () => void router.invalidate().then(reset);
  return (
    <ErrorPage>
      <ErrorCard error={error} onRetry={retry} />
    </ErrorPage>
  );
}

/** A crash in the app layout itself, which takes the window controls with it. */
export function RootError(props: ErrorComponentProps) {
  return (
    <div className="relative flex h-full flex-col">
      <RouteError {...props} />
      <WindowControls />
    </div>
  );
}

export function NotFound() {
  const t = useTranslation();
  return (
    <ErrorPage>
      <div className="text-center text-sm text-muted">
        <p>{t("errors.notFound")}</p>
        <Link to="/" className="mt-2 inline-block text-accent hover:underline">
          {t("navigation.backToHome")}
        </Link>
      </div>
    </ErrorPage>
  );
}
