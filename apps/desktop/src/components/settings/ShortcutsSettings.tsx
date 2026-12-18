import { SettingsHeading } from "./controls";
import { ShortcutGroups } from "../ShortcutList";
import { useTranslation } from "../../lib/i18n";

/** Read-only reference of the app's keyboard shortcuts, from the action registry. */
export function ShortcutsSettings() {
  const t = useTranslation();
  return (
    <div>
      <SettingsHeading>{t("settings.shortcuts.heading")}</SettingsHeading>
      <div className="mt-5">
        <ShortcutGroups />
      </div>
    </div>
  );
}
