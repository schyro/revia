import type { ReactNode } from "react";

/** Heading of a settings tab. */
export function SettingsHeading({ children }: { children: ReactNode }) {
  return <h2 className="text-[18px] font-semibold tracking-tight">{children}</h2>;
}

/** A labeled setting: label and description on the left, its control on the right. */
export function SettingRow({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-3.5">
      <div className="min-w-0">
        <div className="text-[14.5px] text-fg">{label}</div>
        {description && <div className="mt-0.5 text-[13.5px] text-muted">{description}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** A small single-choice switch, for settings with two to four values. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-0.5 rounded-control border border-line bg-surface p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={`rounded-[7px] px-2.5 py-1 text-[13.5px] transition-colors ${
            value === option.value ? "bg-panel-2 text-fg shadow-[inset_0_0_0_1px_var(--line-strong)]" : "text-muted hover:text-fg"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
