import { useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import logo from "../../assets/logo.svg";
import { version } from "../../../src-tauri/tauri.conf.json";
import { findUpdate, updatesSupported, type AvailableUpdate } from "../../lib/updater";
import { SecondaryButton } from "../ui/Dialog";
import { SettingRow, SettingsHeading } from "./controls";

const REPO = "https://github.com/schyro/revia";

const LINKS = [
  { label: "Source code on GitHub", href: REPO },
  { label: "Releases", href: `${REPO}/releases` },
  { label: "Report an issue", href: `${REPO}/issues` },
];

type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "none" }
  | { kind: "error" }
  | { kind: "found"; update: AvailableUpdate }
  | { kind: "installing"; update: AvailableUpdate; fraction: number | null };

/** A link that opens in the system browser (the Tauri opener plugin handles target="_blank"). */
function ExternalLinkRow({ label, href, value }: { label: string; href: string; value?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="flex items-center justify-between gap-6 py-2.5 text-[13px] text-muted hover:text-fg"
    >
      <span>{label}</span>
      <span className="flex items-center gap-1.5">
        {value}
        <ExternalLink className="size-3.5" aria-hidden />
      </span>
    </a>
  );
}

/** App version, update check and project links. */
export function AboutSettings() {
  const [state, setState] = useState<UpdateState>({ kind: "idle" });

  const check = async () => {
    setState({ kind: "checking" });
    try {
      const update = await findUpdate();
      setState(update ? { kind: "found", update } : { kind: "none" });
    } catch (error) {
      console.error("Update check failed", error);
      setState({ kind: "error" });
    }
  };

  const install = async (update: AvailableUpdate) => {
    setState({ kind: "installing", update, fraction: null });
    try {
      await update.install((fraction) => setState({ kind: "installing", update, fraction }));
    } catch (error) {
      console.error("Update install failed", error);
      setState({ kind: "error" });
    }
  };

  let description: string | undefined = "Update checks run in installed release builds.";
  let button: ReactNode = null;
  if (updatesSupported) {
    const checkButton = <SecondaryButton onClick={() => void check()}>Check for updates</SecondaryButton>;
    switch (state.kind) {
      case "idle":
        description = undefined;
        button = checkButton;
        break;
      case "checking":
        description = undefined;
        button = <SecondaryButton disabled>Checking…</SecondaryButton>;
        break;
      case "none":
        description = "You're up to date.";
        button = checkButton;
        break;
      case "error":
        description = "Couldn't check for updates. Try again later.";
        button = checkButton;
        break;
      case "found":
        description = `Version ${state.update.version} is available.`;
        button = <SecondaryButton onClick={() => void install(state.update)}>Restart to update</SecondaryButton>;
        break;
      case "installing":
        description = `Version ${state.update.version} is available.`;
        button = (
          <SecondaryButton disabled>{state.fraction === null ? "Updating…" : `Updating ${Math.round(state.fraction * 100)}%`}</SecondaryButton>
        );
        break;
    }
  }

  return (
    <div>
      <SettingsHeading>About</SettingsHeading>
      <div className="mt-4 flex items-center gap-3.5">
        <img src={logo} alt="" className="size-12" />
        <div>
          <div className="text-lg font-semibold">Revia</div>
          <div className="text-[13px] text-muted">Version {version}</div>
        </div>
      </div>
      <p className="mt-3 text-[13px] text-muted">Local-first notes and boards for small teams.</p>

      <div className="mt-4 divide-y divide-line border-y border-line">
        <SettingRow label="Updates" description={description}>
          {button}
        </SettingRow>
        {LINKS.map((link) => (
          <ExternalLinkRow key={link.href} {...link} />
        ))}
        <ExternalLinkRow label="License" value="MIT" href={`${REPO}/blob/main/LICENSE`} />
      </div>
    </div>
  );
}
