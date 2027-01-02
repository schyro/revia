import { useEffect, useState } from "react";
import { isLaunchAtLoginEnabled, setLaunchAtLogin, useDesktopPrefs } from "../../lib/desktop";
import { useLaunchPrefs } from "../../lib/launch-page";
import { CheckBox } from "../ui/CheckBox";
import { Segmented, SettingRow, SettingsHeading } from "./controls";
import { useTranslation, type MessageKey } from "../../lib/i18n";

/** Window and startup behavior of the desktop app. Shown only inside Tauri. */
export function DesktopSettings() {
  const t = useTranslation();
  const closeToTray = useDesktopPrefs((s) => s.closeToTray);
  const setCloseToTray = useDesktopPrefs((s) => s.setCloseToTray);
  const { launchPage, setLaunchPage } = useLaunchPrefs();
  // Null until the OS entry has been read.
  const [atLogin, setAtLogin] = useState<boolean | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);

  useEffect(() => {
    let active = true;
    isLaunchAtLoginEnabled()
      .then((value) => active && setAtLogin(value))
      .catch((e: unknown) => {
        console.error("Could not read the startup setting", e);
        if (active) setError("settings.desktop.startupReadFailed");
      });
    return () => {
      active = false;
    };
  }, []);

  const toggleAtLogin = () => {
    if (atLogin === null) return;
    const next = !atLogin;
    setAtLogin(next);
    setError(null);
    setLaunchAtLogin(next).catch((e: unknown) => {
      console.error("Could not change the startup setting", e);
      setAtLogin(!next);
      setError("settings.desktop.startupWriteFailed");
    });
  };

  return (
    <div>
      <SettingsHeading>{t("settings.desktop.title")}</SettingsHeading>
      <p className="mt-1 text-[13.5px] text-muted">{t("settings.deviceOnly")}</p>
      <div className="mt-4 divide-y divide-line border-t border-line">
        <SettingRow
          label={t("settings.desktop.closeToTray")}
          description={t("settings.desktop.closeToTrayDescription")}
        >
          <CheckBox checked={closeToTray} onClick={() => setCloseToTray(!closeToTray)} />
        </SettingRow>
        <SettingRow label={t("settings.desktop.launchAtStartup")} description={t("settings.desktop.launchAtStartupDescription")}>
          <CheckBox checked={atLogin ?? false} onClick={atLogin === null ? undefined : toggleAtLogin} />
        </SettingRow>
        <SettingRow label={t("settings.desktop.launchPage")} description={t("settings.desktop.launchPageDescription")}>
          <Segmented
            label={t("settings.desktop.launchPage")}
            value={launchPage}
            options={[
              { value: "last", label: t("settings.desktop.launchPage.last") },
              { value: "home", label: t("navigation.home") },
            ]}
            onChange={setLaunchPage}
          />
        </SettingRow>
      </div>
      {error && <p className="mt-2 text-[13px] text-danger">{t(error)}</p>}
    </div>
  );
}
