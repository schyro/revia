import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Popover } from "./Popover";
import { formatDateKey, monthGrid, parseDateKey as parseKey, toDateKey as toKey, todayParts, weekdayLabelKeys } from "../../lib/dates";
import { useLocale, useTranslation } from "../../lib/i18n";

export function DatePicker({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const t = useTranslation();
  const locale = useLocale();
  return (
    <Popover
      className="w-[264px] p-3"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className="flex min-h-7 w-full min-w-0 items-center rounded-[6px] px-1.5 py-1 text-left text-[13px] hover:bg-hover"
        >
          {value ? (
            <span className="truncate">{formatDateKey(value, locale, { month: "short", day: "numeric", year: "numeric" })}</span>
          ) : (
            <span className="text-faint">{t("common.empty")}</span>
          )}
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
  const t = useTranslation();
  const locale = useLocale();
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

  const cells = monthGrid(view.year, view.month);

  const label = new Date(view.year, view.month, 1).toLocaleDateString(locale, { month: "long", year: "numeric" });

  return (
    <div className="text-fg">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          aria-label={t("dates.previousMonth")}
          onClick={() => shift(-1)}
          className="grid size-7 place-items-center rounded-[8px] text-muted hover:bg-hover hover:text-fg"
        >
          <ChevronLeft size={16} />
        </button>
        <div className="text-[13px] font-semibold">{label}</div>
        <button
          type="button"
          aria-label={t("dates.nextMonth")}
          onClick={() => shift(1)}
          className="grid size-7 place-items-center rounded-[8px] text-muted hover:bg-hover hover:text-fg"
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {weekdayLabelKeys.map((key) => (
          <div key={key} className="grid h-7 place-items-center text-[11px] font-semibold text-faint">
            {t(key)}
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
          {t("dates.today")}
        </button>
        <button
          type="button"
          onClick={() => onPick(undefined)}
          className="rounded-[8px] px-2 py-1 text-[12px] text-muted hover:bg-hover hover:text-fg"
        >
          {t("common.clear")}
        </button>
      </div>
    </div>
  );
}
