import { useEffect, useState } from "react";
import { isLaunchAtLoginEnabled, setLaunchAtLogin, useDesktopPrefs } from "../../lib/desktop";
import { CheckBox } from "../ui/CheckBox";
import { SettingRow, SettingsHeading } from "./controls";

/** Window and startup behavior of the desktop app. Shown only inside Tauri. */
export function DesktopSettings() {
  const closeToTray = useDesktopPrefs((s) => s.closeToTray);
  const setCloseToTray = useDesktopPrefs((s) => s.setCloseToTray);
  // Null until the OS entry has been read.
  const [atLogin, setAtLogin] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    isLaunchAtLoginEnabled()
      .then((value) => active && setAtLogin(value))
      .catch((e: unknown) => {
        console.error("Could not read the startup setting", e);
        if (active) setError("Could not read the startup setting.");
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
      setError("Could not change the startup setting.");
    });
  };

  return (
    <div>
      <SettingsHeading>Desktop</SettingsHeading>
      <p className="mt-1 text-[13.5px] text-muted">These settings apply to this device only.</p>
      <div className="mt-4 divide-y divide-line border-t border-line">
        <SettingRow
          label="Close to tray"
          description="Closing the window keeps Revia running in the tray, so reminders and mentions still arrive. Quit from the tray icon."
        >
          <CheckBox checked={closeToTray} onClick={() => setCloseToTray(!closeToTray)} />
        </SettingRow>
        <SettingRow label="Launch Revia at startup" description="Starts Revia in the tray when you sign in to your computer.">
          <CheckBox checked={atLogin ?? false} onClick={atLogin === null ? undefined : toggleAtLogin} />
        </SettingRow>
      </div>
      {error && <p className="mt-2 text-[13px] text-danger">{error}</p>}
    </div>
  );
}
