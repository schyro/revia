import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Popover } from "./Popover";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function toKey(year: number, month: number, day: number): string {
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

function parseKey(value: string | undefined): { year: number; month: number; day: number } | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]) };
}

function todayParts() {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
}

function formatValue(value: string): string {
  const p = parseKey(value);
  if (!p) return value;
  return new Date(p.year, p.month, p.day).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function DatePicker({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  return (
    <Popover
      className="w-[264px] p-3"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className="flex min-h-7 w-full min-w-0 items-center rounded-[6px] px-1.5 py-1 text-left text-[13px] hover:bg-hover"
        >
          {value ? <span className="truncate">{formatValue(value)}</span> : <span className="text-faint">Empty</span>}
        </button>
      )}
    >
      {(close) => (
        <Calendar
          value={value}
          onPick={(v) => {
            onChange(v);
            close();
          }}
        />
      )}
    </Popover>
  );
}

export function Calendar({ value, onPick }: { value: string | undefined; onPick: (value: string | undefined) => void }) {
  const [view, setView] = useState(() => {
    const p = parseKey(value) ?? todayParts();
    return { year: p.year, month: p.month };
  });

  const today = todayParts();
  const todayKey = toKey(today.year, today.month, today.day);
  const selected = parseKey(value);
  const selectedKey = selected ? toKey(selected.year, selected.month, selected.day) : undefined;

  const shift = (delta: number) => {
    const d = new Date(view.year, view.month + delta, 1);
    setView({ year: d.getFullYear(), month: d.getMonth() });
  };

  // Monday-first offset of the 1st of the visible month.
  const offset = (new Date(view.year, view.month, 1).getDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(view.year, view.month, 1 - offset + i);
    return {
      key: toKey(d.getFullYear(), d.getMonth(), d.getDate()),
      day: d.getDate(),
      inMonth: d.getMonth() === view.month,
    };
  });

  const label = new Date(view.year, view.month, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });

  return (
    <div className="text-fg">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => shift(-1)}
          className="grid size-7 place-items-center rounded-[8px] text-muted hover:bg-hover hover:text-fg"
        >
          <ChevronLeft size={16} />
        </button>
        <div className="text-[13px] font-semibold">{label}</div>
        <button
          type="button"
          aria-label="Next month"
          onClick={() => shift(1)}
          className="grid size-7 place-items-center rounded-[8px] text-muted hover:bg-hover hover:text-fg"
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {WEEKDAYS.map((w) => (
          <div key={w} className="grid h-7 place-items-center text-[11px] font-semibold text-faint">
            {w}
          </div>
        ))}
        {cells.map((c) => {
          const isSelected = c.key === selectedKey;
          const isToday = c.key === todayKey;
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => onPick(c.key)}
              className={`grid size-8 place-items-center rounded-[8px] text-[13px] ${
                isSelected
                  ? "bg-accent-gradient text-on-accent"
                  : `hover:bg-hover ${c.inMonth ? "text-fg" : "text-faint"}`
              } ${isToday ? "ring-1 ring-accent" : ""}`}
            >
              {c.day}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
        <button
          type="button"
          onClick={() => onPick(todayKey)}
          className="rounded-[8px] px-2 py-1 text-[12px] text-accent hover:bg-hover"
        >
          Today
        </button>
        <button
          type="button"
          onClick={() => onPick(undefined)}
          className="rounded-[8px] px-2 py-1 text-[12px] text-muted hover:bg-hover hover:text-fg"
        >
          Clear
        </button>
      </div>
    </div>
  );
}
