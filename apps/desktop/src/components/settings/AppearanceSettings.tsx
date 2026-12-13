import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Check } from "lucide-react";
import {
  appScales,
  changeTheme,
  themes,
  useAppearance,
  type MotionPreference,
  type PageWidth,
  type TextSize,
  type ThemeId,
  type ThemePreference,
} from "../../lib/appearance";
import { Segmented, SettingRow, SettingsHeading } from "./controls";
import { Select } from "../ui/Select";
import { languages, setLanguage, useLanguage, useLocale, useTranslation, type MessageKey } from "../../lib/i18n";

const textSizes = [
  { value: "small", labelKey: "settings.textSize.small" },
  { value: "default", labelKey: "common.default" },
  { value: "large", labelKey: "settings.textSize.large" },
] as const satisfies readonly { value: TextSize; labelKey: MessageKey }[];

const pageWidths = [
  { value: "default", labelKey: "common.default" },
  { value: "full", labelKey: "settings.pageWidth.full" },
] as const satisfies readonly { value: PageWidth; labelKey: MessageKey }[];

const motions = [
  { value: "system", labelKey: "settings.motion.system" },
  { value: "reduced", labelKey: "settings.motion.reduced" },
  { value: "full", labelKey: "settings.motion.full" },
] as const satisfies readonly { value: MotionPreference; labelKey: MessageKey }[];

export function AppearanceSettings() {
  const t = useTranslation();
  const language = useLanguage((s) => s.language);
  const theme = useAppearance((s) => s.theme);
  const textSize = useAppearance((s) => s.textSize);
  const setTextSize = useAppearance((s) => s.setTextSize);
  const pageWidth = useAppearance((s) => s.pageWidth);
  const setPageWidth = useAppearance((s) => s.setPageWidth);
  const motion = useAppearance((s) => s.motion);
  const setMotion = useAppearance((s) => s.setMotion);

  return (
    <div>
      <SettingsHeading>{t("settings.appearance.title")}</SettingsHeading>
      <p className="mt-1 text-[13.5px] text-muted">{t("settings.deviceOnly")}</p>

      <div className="mt-5 text-[14.5px] text-fg">{t("settings.appearance.theme")}</div>
      <div role="radiogroup" aria-label={t("settings.appearance.theme")} className="mt-2 grid grid-cols-3 gap-3">
        <ThemeTile value="system" label={t("settings.theme.system")} selected={theme === "system"} onSelect={changeTheme} />
        {themes.map(({ id, labelKey }) => (
          <ThemeTile key={id} value={id} label={t(labelKey)} selected={theme === id} onSelect={changeTheme} />
        ))}
      </div>
      <p className="mt-2 text-[13px] text-faint">{t("settings.theme.systemDescription")}</p>

      <div className="mt-4 divide-y divide-line border-t border-line">
        <SettingRow label={t("settings.appearance.language")}>
          <Select label={t("settings.appearance.language")} value={language} options={languages} onChange={setLanguage} />
        </SettingRow>
        {isTauri() && (
          <SettingRow label={t("settings.appearance.scale")} description={t("settings.appearance.scaleDescription")}>
            <ScaleSlider />
          </SettingRow>
        )}
        <SettingRow label={t("settings.appearance.textSize")} description={t("settings.appearance.textSizeDescription")}>
          <Segmented label={t("settings.appearance.textSize")} value={textSize} options={textSizes.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))} onChange={setTextSize} />
        </SettingRow>
        <SettingRow label={t("settings.appearance.pageWidth")} description={t("settings.appearance.pageWidthDescription")}>
          <Segmented label={t("settings.appearance.pageWidth")} value={pageWidth} options={pageWidths.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))} onChange={setPageWidth} />
        </SettingRow>
        <SettingRow label={t("settings.appearance.motion")} description={t("settings.appearance.motionDescription")}>
          <Segmented label={t("settings.appearance.motion")} value={motion} options={motions.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))} onChange={setMotion} />
        </SettingRow>
      </div>
    </div>
  );
}

/**
 * Picks the app scale. The zoom is applied when the drag or key press ends, not while
 * dragging: zooming resizes the slider under the pointer, which would make it jump.
 */
function ScaleSlider() {
  const t = useTranslation();
  const locale = useLocale();
  const scale = useAppearance((s) => s.scale);
  const setScale = useAppearance((s) => s.setScale);
  const [draft, setDraft] = useState<number>(appScales.indexOf(scale));
  // Follows changes made elsewhere (Ctrl + / Ctrl −).
  useEffect(() => setDraft(appScales.indexOf(scale)), [scale]);
  const commit = () => setScale(appScales[draft]);
  const percent = appScales[draft].toLocaleString(locale, { style: "percent" });

  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        aria-label={t("settings.appearance.scale")}
        aria-valuetext={percent}
        min={0}
        max={appScales.length - 1}
        step={1}
        value={draft}
        onChange={(event) => setDraft(Number(event.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="w-36 accent-[var(--accent)]"
      />
      <span className="w-10 text-right text-[13.5px] text-muted tabular-nums">{percent}</span>
    </div>
  );
}

function ThemeTile({
  value,
  label,
  selected,
  onSelect,
}: {
  value: ThemePreference;
  label: string;
  selected: boolean;
  onSelect: (value: ThemePreference) => void;
}) {
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={() => onSelect(value)} className="group flex flex-col gap-1.5 text-left">
      <div
        className={`relative overflow-hidden rounded-[10px] transition-shadow ${
          selected ? "shadow-[0_0_0_2px_var(--accent)]" : "shadow-[0_0_0_1px_var(--line-strong)] group-hover:shadow-[0_0_0_1px_var(--faint)]"
        }`}
      >
        {value === "system" ? (
          <>
            <ThemePreview theme="daylight" />
            <div className="absolute inset-0 [clip-path:inset(0_0_0_50%)]">
              <ThemePreview theme="midnight" />
            </div>
          </>
        ) : (
          <ThemePreview theme={value} />
        )}
      </div>
      <span className={`flex items-center gap-1 text-[13.5px] ${selected ? "text-fg" : "text-muted group-hover:text-fg"}`}>
        {label}
        {selected && <Check className="size-3.5 text-accent" />}
      </span>
    </button>
  );
}

/** A tiny app window drawn with the palette of `theme` (its own data-theme scopes the tokens). */
function ThemePreview({ theme }: { theme: ThemeId }) {
  return (
    <div data-theme={theme} aria-hidden className="flex h-[68px] bg-bg">
      <div className="flex w-[34%] flex-col gap-1 border-r border-line bg-surface p-1.5">
        <span className="h-1.5 w-4/5 rounded-full bg-line-strong" />
        <span className="h-1.5 w-full rounded-full bg-accent/25" />
        <span className="h-1.5 w-3/5 rounded-full bg-line-strong" />
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2">
        <span className="text-[12px] leading-none font-semibold text-fg">Aa</span>
        <span className="h-1 w-11/12 rounded-full bg-line-strong" />
        <span className="h-1 w-3/4 rounded-full bg-line-strong" />
        <span className="bg-accent-gradient mt-auto h-2.5 w-8 rounded-[3px]" />
      </div>
    </div>
  );
}
