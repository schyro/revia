import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Bot, Cloud, Info, Keyboard, Monitor, Palette, PanelLeft, SquarePen, Users, type LucideIcon } from "lucide-react";
import { Modal } from "../ui/Dialog";
import { SignInDialog } from "../SignInDialog";
import { RestoreBackupDialog } from "../RestoreBackupDialog";
import { checkRelay, supportsImages, useSession, type Teamspace } from "../../lib/session";
import { AboutSettings } from "./AboutSettings";
import { AccountSettings } from "./AccountSettings";
import { AppearanceSettings } from "./AppearanceSettings";
import { DesktopSettings } from "./DesktopSettings";
import { EditorSettings } from "./EditorSettings";
import { McpSettings } from "./McpSettings";
import { ShortcutsSettings } from "./ShortcutsSettings";
import { SidebarSettings } from "./SidebarSettings";
import { TeamspaceSettings } from "./TeamspaceSettings";
import { useTranslation, type MessageKey } from "../../lib/i18n";

export type AppSettingsTab = "appearance" | "editor" | "sidebar" | "desktop" | "agents" | "account" | "teamspace" | "shortcuts" | "about";

const OPEN_EVENT = "revia:open-app-settings";

const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);
export const appSettingsHint = isMac ? "⌘," : "Ctrl+,";

/** Opens the app settings from anywhere, optionally on a given tab. */
export function openAppSettings(tab: AppSettingsTab = "appearance"): void {
  window.dispatchEvent(new CustomEvent<AppSettingsTab>(OPEN_EVENT, { detail: tab }));
}

const allTabs: { id: AppSettingsTab; labelKey: MessageKey; Icon: LucideIcon }[] = [
  { id: "appearance", labelKey: "settings.appearance.title", Icon: Palette },
  { id: "editor", labelKey: "settings.editor.title", Icon: SquarePen },
  { id: "sidebar", labelKey: "settings.sidebar.title", Icon: PanelLeft },
  { id: "desktop", labelKey: "settings.desktop.title", Icon: Monitor },
  { id: "agents", labelKey: "settings.mcp.title", Icon: Bot },
  { id: "account", labelKey: "settings.account.title", Icon: Cloud },
  { id: "teamspace", labelKey: "settings.teamspace.title", Icon: Users },
  { id: "shortcuts", labelKey: "settings.shortcuts.title", Icon: Keyboard },
  { id: "about", labelKey: "settings.about.title", Icon: Info },
];

// Window and startup settings mean nothing in a plain browser.
const tabs = isTauri() ? allTabs : allTabs.filter((t) => t.id !== "desktop" && t.id !== "agents");

/**
 * App-level settings (per device), opened from the sidebar gear or Ctrl+, (Cmd+, on
 * macOS). Not to be confused with a board view's settings panel. Mount once.
 */
export function AppSettings() {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const outdated = useSession((s) => s.relayStatus !== "unreachable" && supportsImages(s.relay) === false);
  useEffect(() => {
    if (open) void checkRelay();
  }, [open]);
  const [tab, setTab] = useState<AppSettingsTab>("appearance");
  const [signingIn, setSigningIn] = useState(false);
  // The teamspace stays set after closing so the dialog can animate out.
  const [restoreTarget, setRestoreTarget] = useState<Teamspace | null>(null);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    const onOpen = (event: Event) => {
      setTab((event as CustomEvent<AppSettingsTab>).detail);
      setOpen(true);
    };
    const onKey = (event: KeyboardEvent) => {
      if (!(isMac ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey || event.key !== ",") return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpen);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // Sign-in is a dialog of its own; settings close first so the two never stack.
  const signIn = () => {
    setOpen(false);
    setSigningIn(true);
  };

  // Restoring is a dialog of its own too.
  const restore = (teamspace: Teamspace) => {
    setOpen(false);
    setRestoreTarget(teamspace);
    setRestoring(true);
  };

  return (
    <>
      <Modal open={open} onClose={() => setOpen(false)} label={t("settings.title")} width={920}>
        <div className="flex h-[min(80vh,760px)] max-h-[calc(100vh-48px)]">
          <nav className="flex w-44 shrink-0 flex-col gap-0.5 border-r border-line bg-surface p-2.5 sm:w-52" aria-label={t("settings.sections")}>
            <div className="px-2.5 pt-2 pb-2.5 text-[12px] font-semibold tracking-wider text-faint uppercase">{t("settings.title")}</div>
            {tabs.map(({ id, labelKey, Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={tab === id ? "page" : undefined}
                aria-description={id === "account" && outdated ? t("relay.outdated") : undefined}
                onClick={() => setTab(id)}
                className={`flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-[14px] ${
                  tab === id ? "bg-panel-2 text-fg" : "text-muted hover:bg-hover hover:text-fg"
                }`}
              >
                <Icon className="size-4" />
                {t(labelKey)}
                {id === "account" && outdated && (
                  <span className="ml-auto size-2 rounded-full bg-amber-500" title={t("relay.outdated")} aria-hidden />
                )}
              </button>
            ))}
          </nav>
          <div className="min-w-0 flex-1 overflow-y-auto px-6 pt-8 pb-8 sm:px-10">
            {tab === "appearance" && <AppearanceSettings />}
            {tab === "editor" && <EditorSettings />}
            {tab === "sidebar" && <SidebarSettings />}
            {tab === "desktop" && <DesktopSettings />}
            {tab === "agents" && <McpSettings />}
            {tab === "account" && <AccountSettings onSignIn={signIn} />}
            {tab === "teamspace" && <TeamspaceSettings onRestore={restore} />}
            {tab === "shortcuts" && <ShortcutsSettings />}
            {tab === "about" && <AboutSettings onClose={() => setOpen(false)} />}
          </div>
        </div>
      </Modal>
      <SignInDialog open={signingIn} onClose={() => setSigningIn(false)} />
      {restoreTarget && <RestoreBackupDialog open={restoring} teamspace={restoreTarget} onClose={() => setRestoring(false)} />}
    </>
  );
}
