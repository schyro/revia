import { useTranslation } from "../../lib/i18n";
import { sidebarItemIds, sidebarItems, useSidebarPrefs } from "../../lib/sidebar-prefs";
import { CheckBox } from "../ui/CheckBox";
import { SettingRow, SettingsHeading } from "./controls";

export function SidebarSettings() {
  const t = useTranslation();
  const hiddenItems = useSidebarPrefs((s) => s.hiddenItems);
  const setItemVisible = useSidebarPrefs((s) => s.setItemVisible);

  return (
    <div>
      <SettingsHeading>{t("settings.sidebar.title")}</SettingsHeading>
      <p className="mt-1 text-[13.5px] text-muted">{t("settings.sidebar.description")}</p>
      <div className="mt-4 divide-y divide-line border-t border-line">
        {sidebarItemIds.map((item) => {
          const label = t(sidebarItems[item]);
          const visible = !hiddenItems.includes(item);
          return (
            <SettingRow key={item} label={label}>
              <CheckBox label={label} checked={visible} onClick={() => setItemVisible(item, !visible)} />
            </SettingRow>
          );
        })}
      </div>
    </div>
  );
}
