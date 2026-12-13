import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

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

/**
 * A small single-choice switch, for settings with two to four values. One pill slides to the
 * selected option (200ms).
 */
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
  const groupRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  // The first placement appears in place; later ones slide.
  const [placed, setPlaced] = useState(false);

  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    // offsetLeft/offsetWidth ignore transforms, so a dialog scaling in does not skew them.
    const measure = () => {
      const selected = group.querySelector<HTMLElement>('[aria-checked="true"]');
      setPill(selected ? { left: selected.offsetLeft, width: selected.offsetWidth } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(group);
    return () => observer.disconnect();
  }, [value]);

  useLayoutEffect(() => {
    if (pill && !placed) requestAnimationFrame(() => setPlaced(true));
  }, [pill, placed]);

  return (
    <div ref={groupRef} role="radiogroup" aria-label={label} className="relative flex gap-0.5 rounded-control border border-line bg-surface p-0.5">
      {pill && (
        <span
          aria-hidden
          style={{ width: pill.width, translate: `${pill.left}px 0` }}
          className={`absolute inset-y-0.5 left-0 rounded-[7px] bg-panel-2 shadow-[inset_0_0_0_1px_var(--line-strong)] ${placed ? "m-pill" : ""}`}
        />
      )}
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={`relative rounded-[7px] px-2.5 py-1 text-[13.5px] transition-colors ${
            value === option.value ? "text-fg" : "text-muted hover:text-fg"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** A single-choice dropdown, for settings with more values than a segmented switch fits. */
export function SelectSetting<T extends string>({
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
    <div className="relative">
      <select
        value={value}
        aria-label={label}
        onChange={(event) => {
          const next = options.find((option) => option.value === event.target.value);
          if (next) onChange(next.value);
        }}
        className="appearance-none rounded-control border border-line bg-surface py-1.5 pl-2.5 pr-8 text-[13.5px] text-fg outline-none transition-colors hover:border-line-strong focus-visible:border-accent"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
    </div>
  );
}
