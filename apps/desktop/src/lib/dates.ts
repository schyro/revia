/** Calendar dates as "YYYY-MM-DD" keys in local time. `month` is 0-based, like `Date`. */

const pad = (n: number) => String(n).padStart(2, "0");

export function toDateKey(year: number, month: number, day: number): string {
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}

export function dateKeyOf(date: Date): string {
  return toDateKey(date.getFullYear(), date.getMonth(), date.getDate());
}

export function parseDateKey(value: string | undefined): { year: number; month: number; day: number } | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]) - 1, day: Number(m[3]) };
}

export function todayParts(): { year: number; month: number; day: number } {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
}

/** Short weekday names, Monday first. */
export const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** The 42 days (six Monday-first weeks) shown for a month, with whether each is in it. */
export function monthGrid(year: number, month: number): { key: string; day: number; inMonth: boolean }[] {
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(year, month, 1 - offset + i);
    return { key: dateKeyOf(d), day: d.getDate(), inMonth: d.getMonth() === month };
  });
}
