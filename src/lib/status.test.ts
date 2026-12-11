import { describe, expect, it } from "vitest";

import {
  APPLICATION_STATUSES,
  CHECKED_IN_STATUS,
  attendanceResponsePool,
  decisionsPaused,
  isCheckedInStatus,
  mergeCheckedInCounts,
  withLegacyCheckedIn,
} from "@/lib/status";
import Application from "@/repository/models/application";

describe("attendanceResponsePool", () => {
  it("keeps applicants who declined in the total: 22 confirmed, 11 declined is out of 33", () => {
    expect(attendanceResponsePool({ Admitted: 0, Confirmed: 22, Declined: 11 })).toBe(33);
  });

  it("counts applicants who haven't answered yet", () => {
    expect(attendanceResponsePool({ Admitted: 5, Confirmed: 20, Declined: 8 })).toBe(33);
  });

  it("treats a missing status as zero", () => {
    expect(attendanceResponsePool({})).toBe(0);
  });
});

describe("C4 checked-in status", () => {
  it("uses 'Checked-in' as the canonical value", () => {
    expect(CHECKED_IN_STATUS).toBe("Checked-in");
  });

  it("treats every historical spelling as checked in", () => {
    for (const value of ["Checked-in", "CheckedIn", "Checked-In", "checked-in"]) {
      expect(isCheckedInStatus(value)).toBe(true);
    }
    for (const value of ["Confirmed", "", null, undefined, 42]) {
      expect(isCheckedInStatus(value)).toBe(false);
    }
  });

  it("merges legacy counts into the canonical key without mutating input", () => {
    const input = { Confirmed: 3, CheckedIn: 2, "Checked-in": 5 };
    expect(mergeCheckedInCounts(input)).toEqual({ Confirmed: 3, "Checked-in": 7 });
    expect(input).toEqual({ Confirmed: 3, CheckedIn: 2, "Checked-in": 5 });
  });

  it("expands a checked-in status filter to both spellings without mutating input", () => {
    const input = ["Confirmed", "Checked-in"];
    expect(withLegacyCheckedIn(input)).toEqual(["Confirmed", "Checked-in", "CheckedIn"]);
    expect(withLegacyCheckedIn(["CheckedIn", "Checked-in"])).toEqual(["Checked-in", "CheckedIn"]);
    expect(withLegacyCheckedIn(["Submitted"])).toEqual(["Submitted"]);
    expect(input).toEqual(["Confirmed", "Checked-in"]);
  });

  it("keeps both values in the Applications model enum", () => {
    const enumValues = (Application.schema.path("status") as unknown as { enumValues: string[] }).enumValues;
    expect(enumValues).toEqual([...APPLICATION_STATUSES]);
    expect(enumValues).toContain("Checked-in");
    expect(enumValues).toContain("CheckedIn");
  });
});

describe("isSameStatus", () => {
  it("treats both checked-in spellings as equal and everything else strictly", async () => {
    const { isSameStatus } = await import("@/lib/status");
    expect(isSameStatus("CheckedIn", "Checked-in")).toBe(true);
    expect(isSameStatus("Admitted", "Admitted")).toBe(true);
    expect(isSameStatus("Admitted", "Confirmed")).toBe(false);
    expect(isSameStatus(undefined, "Confirmed")).toBe(false);
  });
});

describe("decisionsPaused", () => {
  it("opens decisions only when DECISIONS_PAUSED is false", () => {
    expect(decisionsPaused({ DECISIONS_PAUSED: "false" })).toBe(false);
    expect(decisionsPaused({ DECISIONS_PAUSED: " FALSE " })).toBe(false);
  });

  it("stays paused when it is true, unset, empty or misspelled", () => {
    for (const value of ["true", undefined, "", "no", "0"]) expect(decisionsPaused({ DECISIONS_PAUSED: value }), String(value)).toBe(true);
  });
});
