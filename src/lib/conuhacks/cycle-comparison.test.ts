import { describe, expect, it } from "vitest";

import { buildCycleComparison, countCycleByDay, type CycleSnapshot } from "@/lib/conuhacks/cycle-comparison";

const START = "2026-11-06";

describe("countCycleByDay", () => {
  it("excludes unverified and incomplete applications from all submitted series", () => {
    const counts = countCycleByDay(
      [
        { status: "Submitted", school: "Concordia University", createdAt: "2026-11-06T15:00:00Z" },
        { status: "Unverified", school: "McGill University", createdAt: "2026-11-06T16:00:00Z" },
        { status: "Incomplete", school: "Concordia University", createdAt: "2026-11-07T15:00:00Z" },
        { status: "Submitted", school: "  ", createdAt: "2026-11-07T15:00:00Z" },
      ],
      START,
    );

    expect(counts).toEqual({
      all: [2, 2],
      submitted: [1, 1],
      concordia: [1, 0],
      nonConcordia: [0, 0],
    });
  });

  it("includes early and undated applications in the opening balance and uses Montreal days", () => {
    const counts = countCycleByDay(
      [
        // 11 PM on Nov 5 in Montreal, already Nov 6 in UTC: before the start.
        { status: "Confirmed", school: "Concordia University", createdAt: "2026-11-06T04:00:00Z" },
        { status: "Submitted", school: "McGill University", createdAt: "2026-11-05T04:00:00Z" },
        { status: "Unverified", createdAt: "2026-11-05T04:00:00Z" },
        { status: "Incomplete", createdAt: "2026-11-05T04:00:00Z" },
        // 11 PM on Nov 6 in Montreal.
        { status: "Submitted", school: "", createdAt: "2026-11-07T04:00:00Z" },
        { status: "Submitted", school: "", createdAt: "not a date" },
        { status: "Submitted", school: "McGill University", createdAt: "2026-11-07T05:00:00Z" },
      ],
      START,
    );

    expect(counts).toEqual({
      all: [6, 1],
      submitted: [4, 1],
      concordia: [1, 0],
      nonConcordia: [1, 1],
    });
  });
});

describe("buildCycleComparison", () => {
  const previous: CycleSnapshot = {
    name: "Last year",
    start: "2025-11-06",
    counts: { all: [1, 2, 3, 4], submitted: [1, 1, 1, 1], concordia: [0, 1, 0, 1], nonConcordia: [1, 0, 1, 0] },
  };
  const current = { all: [5, 0], submitted: [4, 0], concordia: [2, 0], nonConcordia: [2, 0] };

  it("runs both totals day by day and stops the current line today", () => {
    // Nov 8, 2026 at 10 AM in Montreal: day 2 of the cycle, with nothing yet today.
    const result = buildCycleComparison(previous, current, START, "This year", new Date("2026-11-08T15:00:00Z"));

    expect(result.previousName).toBe("Last year");
    expect(result.currentName).toBe("This year");
    expect(result.series.all).toEqual([
      { date: "Nov 06", previous: 1, current: 5 },
      { date: "Nov 07", previous: 3, current: 5 },
      { date: "Nov 08", previous: 6, current: 5 },
      { date: "Nov 09", previous: 10, current: null },
    ]);
  });

  it("extends the axis past last year's data when this cycle runs longer", () => {
    const result = buildCycleComparison(previous, current, START, "This year", new Date("2026-11-11T15:00:00Z"));

    expect(result.series.concordia.map((p) => [p.date, p.previous, p.current])).toEqual([
      ["Nov 06", 0, 2],
      ["Nov 07", 1, 2],
      ["Nov 08", 1, 2],
      ["Nov 09", 2, 2],
      ["Nov 10", null, 2],
      ["Nov 11", null, 2],
    ]);
  });
});
