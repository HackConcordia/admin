import { EVENT_TIME_ZONE } from "@/lib/settings/event-dates";

export type DailyApplicantCount = {
  /** Montreal calendar date, YYYY-MM-DD. */
  date: string;
  /** Short weekday of that date, e.g. "Mon". */
  day: string;
  count: number;
};

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

// en-CA formats as YYYY-MM-DD.
const DATE_KEY = new Intl.DateTimeFormat("en-CA", {
  timeZone: EVENT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function toDateKey(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value as string | number);
  return Number.isNaN(date.getTime()) ? null : DATE_KEY.format(date);
}

/**
 * The `days` Montreal calendar days ending today (oldest first), each with the number of applications
 * created on it. Days run midnight to midnight in Montreal whatever the server's zone, so today's
 * count starts again from zero at midnight rather than sliding over the last 24 hours.
 */
export function countApplicantsByDay(createdAts: readonly unknown[], now: Date, days = 7): DailyApplicantCount[] {
  const todayKey = DATE_KEY.format(now);
  // Calendar arithmetic on the date alone (noon UTC), so DST never shifts a day.
  const todayNoonUtc = Date.parse(`${todayKey}T12:00:00Z`);

  const window = Array.from({ length: days }, (_, i) => {
    const date = new Date(todayNoonUtc - (days - 1 - i) * MS_PER_DAY);
    return { date: date.toISOString().slice(0, 10), day: DAY_NAMES[date.getUTCDay()] };
  });

  // A tally local to this call; nothing outside sees it.
  const counts = new Map<string, number>();
  for (const createdAt of createdAts) {
    const key = toDateKey(createdAt);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return window.map(({ date, day }) => ({ date, day, count: counts.get(date) ?? 0 }));
}

/** Percent change from yesterday to today; undefined when yesterday had none (no baseline to compare). */
export function dayOverDayChange(today: number, yesterday: number): number | undefined {
  return yesterday > 0 ? ((today - yesterday) / yesterday) * 100 : undefined;
}
