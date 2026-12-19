import { useState, type ReactNode } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { useNavigate } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import logo from "../../assets/logo.svg";
import { version } from "../../../src-tauri/tauri.conf.json";
import { diagnosticInfo, openLogFolder } from "../../lib/diagnostics";
import { addGettingStartedPage } from "../../lib/getting-started";
import { markCreated } from "../../lib/motion";
import { currentUserId } from "../../lib/session";
import { undoableTree } from "../../lib/undo";
import { workspaceDoc } from "../../lib/workspace";
import { checkForUpdate, installAndRestart, setAutoUpdate, updatesSupported, useUpdateCheckRequests, useUpdater } from "../../lib/updater";
import { openChangelog } from "../ChangelogDialog";
import { CheckBox } from "../ui/CheckBox";
import { SecondaryButton } from "../ui/Dialog";
import { SettingRow, SettingsHeading } from "./controls";
import { useTranslation } from "../../lib/i18n";

const REPO = "https://github.com/schyro/revia";

const LINKS = [
  { labelKey: "settings.about.sourceCode", href: REPO },
  { labelKey: "settings.about.releases", href: `${REPO}/releases` },
  { labelKey: "settings.about.reportIssue", href: `${REPO}/issues` },
] as const;

type CheckState = "idle" | "checking" | "none" | "error";

/** A link that opens in the system browser (the Tauri opener plugin handles target="_blank"). */
function ExternalLinkRow({ label, href, value }: { label: string; href: string; value?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="flex items-center justify-between gap-6 py-2.5 text-[14px] text-muted hover:text-fg"
    >
      <span>{label}</span>
      <span className="flex items-center gap-1.5">
        {value}
        <ExternalLink className="size-3.5" aria-hidden />
      </span>
    </a>
  );
}

/** The log folder and a summary to paste into a bug report. */
function DiagnosticsSection() {
  const t = useTranslation();
  const [status, setStatus] = useState<"idle" | "copied" | "copyFailed" | "openFailed">("idle");

  const copy = async () => {
    setStatus("idle");
    try {
      await navigator.clipboard.writeText(await diagnosticInfo());
      setStatus("copied");
    } catch (error) {
      console.error("Could not copy the diagnostic info", error);
      setStatus("copyFailed");
    }
  };

  const open = async () => {
    setStatus("idle");
    try {
      await openLogFolder();
    } catch (error) {
      console.error("Could not open the log folder", error);
      setStatus("openFailed");
    }
  };

  return (
    <div className="py-3.5">
      <div className="text-[14.5px] text-fg">{t("settings.about.diagnostics.title")}</div>
      <div className="mt-0.5 text-[13.5px] text-muted" role="status">
        {status === "copyFailed" || status === "openFailed"
          ? t(`settings.about.diagnostics.${status}`)
          : t("settings.about.diagnostics.hint")}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {isTauri() && <SecondaryButton onClick={() => void open()}>{t("settings.about.diagnostics.openLogs")}</SecondaryButton>}
        <SecondaryButton onClick={() => void copy()}>
          {t(status === "copied" ? "settings.about.diagnostics.copied" : "settings.about.diagnostics.copy")}
        </SecondaryButton>
      </div>
    </div>
  );
}

/** App version, update check and project links. */
export function AboutSettings({ onClose }: { onClose: () => void }) {
  const t = useTranslation();
  const [check, setCheck] = useState<CheckState>("idle");
  const update = useUpdater((s) => s.update);
  const autoUpdate = useUpdater((s) => s.auto);
  const navigate = useNavigate();

  /** Creates the guide again at the top level of the open workspace and opens it. */
  const addGuide = () => {
    const { id, filled } = addGettingStartedPage(workspaceDoc, currentUserId(), undoableTree);
    onClose();
    // Open the page once its content is written, so the editor never starts from an empty doc.
    void filled.then(() => navigate({ to: "/p/$pageId", params: { pageId: markCreated(id) } }));
  };

  const runCheck = async () => {
    setCheck("checking");
    try {
      setCheck((await checkForUpdate()) ? "idle" : "none");
    } catch (error) {
      console.error("Update check failed", error);
      setCheck("error");
    }
  };

  // The tray's "Check for updates" opens this tab and asks for a check.
  useUpdateCheckRequests(() => {
    if (updatesSupported && check !== "checking" && update?.phase !== "installing") void runCheck();
  });

  let description: string | undefined = t("updates.unavailable");
  let button: ReactNode = null;
  if (updatesSupported && update && check !== "checking") {
    const busy = update.phase === "downloading" || update.phase === "installing";
    description = update.failed
      ? t("updates.installFailed")
      : t(update.phase === "ready" ? "updates.versionReady" : "updates.versionAvailable", { version: update.version });
    button = busy ? (
      <SecondaryButton disabled>
        {update.progress === null ? t("updates.installing") : t("updates.installProgress", { progress: Math.round(update.progress * 100) })}
      </SecondaryButton>
    ) : (
      <SecondaryButton onClick={() => void installAndRestart()}>{t("updates.restart")}</SecondaryButton>
    );
  } else if (updatesSupported) {
    description = check === "none" ? t("updates.current") : check === "error" ? t("updates.checkFailed") : undefined;
    button = (
      <SecondaryButton disabled={check === "checking"} onClick={() => void runCheck()}>
        {t(check === "checking" ? "updates.checking" : "updates.check")}
      </SecondaryButton>
    );
  }

  return (
    <div>
      <SettingsHeading>{t("settings.about.title")}</SettingsHeading>
      <div className="mt-4 flex items-center gap-3.5">
        <img src={logo} alt="" className="size-12" />
        <div>
          <div className="text-lg font-semibold">Revia</div>
          <div className="text-[14px] text-muted">{t("settings.about.version", { version })}</div>
        </div>
      </div>
      <p className="mt-3 text-[14px] text-muted">{t("settings.about.description")}</p>

      <div className="mt-4 divide-y divide-line border-y border-line">
        <SettingRow label={t("updates.title")} description={description}>
          {button}
        </SettingRow>
        {isTauri() && (
          <SettingRow label={t("updates.automatic")} description={t("updates.automaticDescription")}>
            <CheckBox checked={autoUpdate} onClick={() => setAutoUpdate(!autoUpdate)} />
          </SettingRow>
        )}
        <SettingRow label={t("settings.about.gettingStarted")}>
          <SecondaryButton onClick={addGuide}>{t("settings.about.addGuide")}</SecondaryButton>
        </SettingRow>
        <DiagnosticsSection />
        <button type="button" onClick={() => { onClose(); openChangelog(); }} className="block w-full py-2.5 text-left text-[14px] text-muted hover:text-fg">
          {t("navigation.changelog")}
        </button>
        {LINKS.map((link) => (
          <ExternalLinkRow key={link.href} href={link.href} label={t(link.labelKey)} />
        ))}
        <ExternalLinkRow label={t("settings.about.license")} value="MIT" href={`${REPO}/blob/main/LICENSE`} />
      </div>
    </div>
  );
}
