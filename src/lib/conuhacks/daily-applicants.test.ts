import { describe, expect, it } from "vitest";

import { countApplicantsByDay, dayOverDayChange } from "@/lib/conuhacks/daily-applicants";

describe("dayOverDayChange", () => {
  it("compares today with yesterday as a percentage", () => {
    expect(dayOverDayChange(15, 10)).toBe(50);
    expect(dayOverDayChange(5, 10)).toBe(-50);
    expect(dayOverDayChange(10, 10)).toBe(0);
  });

  it("has no percentage when yesterday had no applicants", () => {
    expect(dayOverDayChange(7, 0)).toBeUndefined();
    expect(dayOverDayChange(0, 0)).toBeUndefined();
  });
});

// Wednesday, December 2, 2026 at 10:00 AM in Montreal (EST, UTC-5).
const NOW = new Date("2026-12-02T15:00:00Z");

describe("countApplicantsByDay", () => {
  it("returns the last 7 Montreal calendar days, oldest first, ending today", () => {
    const days = countApplicantsByDay([], NOW);

    expect(days.map((d) => d.date)).toEqual([
      "2026-11-26",
      "2026-11-27",
      "2026-11-28",
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
    ]);
    expect(days.map((d) => d.day)).toEqual(["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"]);
    expect(days.every((d) => d.count === 0)).toBe(true);
  });

  it("resets at Montreal midnight instead of counting a rolling 24 hours", () => {
    const days = countApplicantsByDay(
      [
        new Date("2026-12-02T05:01:00Z"), // Wed 00:01 Montreal -> today
        new Date("2026-12-02T04:59:00Z"), // Tue 23:59 Montreal -> yesterday (was "last 24h" before)
        new Date("2026-12-01T16:00:00Z"), // Tue 11:00 Montreal -> yesterday
        new Date("2026-12-01T04:00:00Z"), // Mon 23:00 Montreal -> Monday
      ],
      NOW,
    );
    const byDate = Object.fromEntries(days.map((d) => [d.date, d.count]));

    expect(byDate["2026-12-02"]).toBe(1);
    expect(byDate["2026-12-01"]).toBe(2);
    expect(byDate["2026-11-30"]).toBe(1);
  });

  it("ignores applications older than the window, in the future, or without a valid date", () => {
    const days = countApplicantsByDay(
      [new Date("2026-11-20T12:00:00Z"), new Date("2026-12-03T12:00:00Z"), "not a date", null, undefined],
      NOW,
    );

    expect(days.reduce((sum, d) => sum + d.count, 0)).toBe(0);
  });

  it("keeps whole calendar days across a DST change", () => {
    // Sunday, November 1, 2026: clocks fall back at 2 AM in Montreal (EDT -> EST).
    const afterDst = new Date("2026-11-03T15:00:00Z");
    const days = countApplicantsByDay(
      [new Date("2026-11-01T04:30:00Z"), new Date("2026-11-02T04:30:00Z")], // Sun 00:30 EDT, Sun 23:30 EST
      afterDst,
    );
    const byDate = Object.fromEntries(days.map((d) => [d.date, d.count]));

    expect(byDate["2026-11-01"]).toBe(2);
    expect(days.map((d) => d.date)).toHaveLength(7);
  });
});
