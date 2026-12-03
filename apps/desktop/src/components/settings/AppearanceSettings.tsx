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

const textSizes = [
  { value: "small", label: "Small" },
  { value: "default", label: "Default" },
  { value: "large", label: "Large" },
] as const satisfies readonly { value: TextSize; label: string }[];

const pageWidths = [
  { value: "default", label: "Default" },
  { value: "full", label: "Full width" },
] as const satisfies readonly { value: PageWidth; label: string }[];

const motions = [
  { value: "system", label: "System" },
  { value: "reduced", label: "Reduced" },
  { value: "full", label: "Full" },
] as const satisfies readonly { value: MotionPreference; label: string }[];

export function AppearanceSettings() {
  const theme = useAppearance((s) => s.theme);
  const textSize = useAppearance((s) => s.textSize);
  const setTextSize = useAppearance((s) => s.setTextSize);
  const pageWidth = useAppearance((s) => s.pageWidth);
  const setPageWidth = useAppearance((s) => s.setPageWidth);
  const motion = useAppearance((s) => s.motion);
  const setMotion = useAppearance((s) => s.setMotion);

  return (
    <div>
      <SettingsHeading>Appearance</SettingsHeading>
      <p className="mt-1 text-[13.5px] text-muted">These settings apply to this device only.</p>

      <div className="mt-5 text-[14.5px] text-fg">Theme</div>
      <div role="radiogroup" aria-label="Theme" className="mt-2 grid grid-cols-3 gap-3">
        <ThemeTile value="system" label="System" selected={theme === "system"} onSelect={changeTheme} />
        {themes.map((t) => (
          <ThemeTile key={t.id} value={t.id} label={t.name} selected={theme === t.id} onSelect={changeTheme} />
        ))}
      </div>
      <p className="mt-2 text-[13px] text-faint">System switches between Daylight and Midnight with your OS setting.</p>

      <div className="mt-4 divide-y divide-line border-t border-line">
        {isTauri() && (
          <SettingRow label="App scale" description="Size of the whole app. Ctrl + and Ctrl − change it too, Ctrl 0 resets it.">
            <ScaleSlider />
          </SettingRow>
        )}
        <SettingRow label="Text size" description="Page titles and text in the editor, on top of the app scale.">
          <Segmented label="Text size" value={textSize} options={textSizes} onChange={setTextSize} />
        </SettingRow>
        <SettingRow label="Page width" description="Document pages. Boards always use the full width.">
          <Segmented label="Page width" value={pageWidth} options={pageWidths} onChange={setPageWidth} />
        </SettingRow>
        <SettingRow label="Motion" description="Reduced keeps short fades and drops movement. System follows Windows' animation setting.">
          <Segmented label="Motion" value={motion} options={motions} onChange={setMotion} />
        </SettingRow>
      </div>
    </div>
  );
}

const percent = (scale: number) => `${Math.round(scale * 100)}%`;

/**
 * Picks the app scale. The zoom is applied when the drag or key press ends, not while
 * dragging: zooming resizes the slider under the pointer, which would make it jump.
 */
function ScaleSlider() {
  const scale = useAppearance((s) => s.scale);
  const setScale = useAppearance((s) => s.setScale);
  const [draft, setDraft] = useState<number>(appScales.indexOf(scale));
  // Follows changes made elsewhere (Ctrl + / Ctrl −).
  useEffect(() => setDraft(appScales.indexOf(scale)), [scale]);
  const commit = () => setScale(appScales[draft]);

  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        aria-label="App scale"
        aria-valuetext={percent(appScales[draft])}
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
      <span className="w-10 text-right text-[13.5px] text-muted tabular-nums">{percent(appScales[draft])}</span>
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
