import { useAppearance } from "../../lib/appearance";
import { useTranslation } from "../../lib/i18n";
import { CheckBox } from "../ui/CheckBox";
import { SettingRow, SettingsHeading } from "./controls";

export function EditorSettings() {
  const t = useTranslation();
  const spellCheck = useAppearance((s) => s.spellCheck);
  const setSpellCheck = useAppearance((s) => s.setSpellCheck);
  const label = t("settings.editor.spellCheck");

  return (
    <div>
      <SettingsHeading>{t("settings.editor.title")}</SettingsHeading>
      <p className="mt-1 text-[13.5px] text-muted">{t("settings.deviceOnly")}</p>
      <div className="mt-4 divide-y divide-line border-t border-line">
        <SettingRow label={label} description={t("settings.editor.spellCheckDescription")}>
          <CheckBox label={label} checked={spellCheck} onClick={() => setSpellCheck(!spellCheck)} />
        </SettingRow>
      </div>
    </div>
  );
}
