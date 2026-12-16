import { toDateKey } from "@/lib/conuhacks/daily-applicants";

/** One application, as the year-over-year comparison needs it. */
export type CycleApplication = { status?: unknown; school?: unknown; createdAt?: unknown };

export const COMPARISON_SERIES = [
  { key: "all", title: "All applications (including incomplete)" },
  { key: "submitted", title: "All submitted applications (excluding incomplete)" },
  { key: "concordia", title: "Concordia applications (excluding incomplete)" },
  { key: "nonConcordia", title: "Non-Concordia applications (excluding incomplete)" },
] as const;

export type ComparisonSeriesKey = (typeof COMPARISON_SERIES)[number]["key"];

/** New applications per Montreal calendar day, index 0 being the cycle's start date. */
export type DailyCycleCounts = Record<ComparisonSeriesKey, number[]>;

/** A cycle's daily counts, frozen once registration is over (see scripts/build-cycle-snapshot.ts). */
export type CycleSnapshot = { name: string; start: string; counts: DailyCycleCounts };

export type ComparisonPoint = {
  /** Calendar label on the current cycle's dates, e.g. "Nov 06". */
  date: string;
  /** Cumulative count on that day; null past the end of that cycle's data. */
  previous: number | null;
  current: number | null;
};

export type CycleComparison = {
  previousName: string;
  currentName: string;
  series: Record<ComparisonSeriesKey, ComparisonPoint[]>;
};

// shortcut: hard-coded for ConUHacks XI; next year, snapshot this cycle as the previous one and bump this.
export const CURRENT_CYCLE = { name: "ConUHacks XI", start: "2026-11-06" } as const;

const CONCORDIA = "Concordia University";
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const SERIES_KEYS = COMPARISON_SERIES.map((s) => s.key);

const LABEL = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "2-digit" });

// Same filters as HackConcordia/graph_creator/graph_creator.py, so the numbers match the charts the team already uses.
function seriesOf(app: CycleApplication): ComparisonSeriesKey[] {
  if (app.status === "Incomplete") return ["all"];
  const school = typeof app.school === "string" ? app.school.trim() : "";
  if (school === CONCORDIA) return ["all", "submitted", "concordia"];
  if (school) return ["all", "submitted", "nonConcordia"];
  return ["all", "submitted"];
}

/** Whole days from one YYYY-MM-DD date to another. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / MS_PER_DAY);
}

/** Applications created on each day from `start` (YYYY-MM-DD, Montreal) on; earlier ones are left out. */
export function countCycleByDay(apps: readonly CycleApplication[], start: string): DailyCycleCounts {
  const tally = new Map<ComparisonSeriesKey, number[]>(SERIES_KEYS.map((key) => [key, []]));
  for (const app of apps) {
    const key = toDateKey(app.createdAt);
    const day = key ? daysBetween(start, key) : -1;
    if (day < 0) continue;
    for (const series of seriesOf(app)) {
      const days = tally.get(series)!;
      days[day] = (days[day] ?? 0) + 1;
    }
  }
  const length = Math.max(...[...tally.values()].map((days) => days.length));
  return Object.fromEntries(
    SERIES_KEYS.map((key) => [key, Array.from({ length }, (_, i) => tally.get(key)![i] ?? 0)]),
  ) as DailyCycleCounts;
}

function cumulative(counts: readonly number[]): number[] {
  return counts.reduce<number[]>((sums, n, i) => [...sums, (sums[i - 1] ?? 0) + n], []);
}

/**
 * Both cycles' running totals day by day, aligned on the day of the cycle (Nov 6 to Nov 6) as
 * graph_creator.py aligns them. The current line stops today; the axis runs to whichever ends later.
 */
export function buildCycleComparison(
  previous: CycleSnapshot,
  current: DailyCycleCounts,
  currentStart: string,
  currentName: string,
  now: Date,
): CycleComparison {
  const today = daysBetween(currentStart, toDateKey(now)!);
  const length = Math.max(previous.counts.all.length, today + 1);
  const dates = Array.from({ length }, (_, i) => LABEL.format(new Date(Date.parse(currentStart) + i * MS_PER_DAY)));

  const series = Object.fromEntries(
    SERIES_KEYS.map((key) => {
      const prev = cumulative(previous.counts[key]);
      const curr = cumulative(current[key]);
      const points = dates.map((date, i) => ({
        date,
        previous: i < prev.length ? prev[i] : null,
        current: i <= today ? (curr[Math.min(i, curr.length - 1)] ?? 0) : null,
      }));
      return [key, points];
    }),
  ) as CycleComparison["series"];

  return { previousName: previous.name, currentName, series };
}
