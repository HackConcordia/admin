import { describe, expect, it } from "vitest";

import { TRAVEL_AMOUNT_OPTIONS, TRAVEL_REVIEWER_EMAIL, isTravelReviewer, parseTravelDecision } from "@/lib/conuhacks/travel-decision";

describe("parseTravelDecision", () => {
  it("accepts no decision", () => {
    expect(parseTravelDecision(undefined)).toEqual({ ok: true, decision: null });
    expect(parseTravelDecision(null)).toEqual({ ok: true, decision: null });
  });

  it.each([50, 100, 150])("approves %i, always in CAD whatever currency is sent", (amount) => {
    expect(parseTravelDecision({ approved: true, amount, currency: "USD" })).toEqual({
      ok: true,
      decision: { approved: true, amount, currency: "CAD" },
    });
  });

  it("accepts admitting without reimbursement", () => {
    expect(parseTravelDecision({ approved: false, amount: 150 })).toEqual({ ok: true, decision: { approved: false } });
  });

  it.each([
    ["an amount outside the guideline", { approved: true, amount: 75 }],
    ["an amount over the maximum", { approved: true, amount: 200 }],
    ["an amount as text", { approved: true, amount: "150" }],
    ["no amount", { approved: true }],
    ["no approval flag", { amount: 50 }],
    ["an array", [50]],
    ["a bare number", 50],
  ])("refuses %s", (_label, value) => {
    expect(parseTravelDecision(value).ok).toBe(false);
  });
});

describe("TRAVEL_AMOUNT_OPTIONS", () => {
  it("follows the guideline, with an example for each amount", () => {
    expect(TRAVEL_AMOUNT_OPTIONS.map((option) => option.amount)).toEqual([50, 100, 150]);
    expect(TRAVEL_AMOUNT_OPTIONS.map((option) => option.example)).toEqual([
      "e.g. Ottawa, Kingston",
      "e.g. Toronto",
      "e.g. Waterloo, Hamilton, London, or anything further",
    ]);
  });
});

describe("isTravelReviewer", () => {
  it("is the president's account only, ignoring case and spaces", () => {
    expect(isTravelReviewer(TRAVEL_REVIEWER_EMAIL)).toBe(true);
    expect(isTravelReviewer(" President.HackConcordia@ECAConcordia.ca ")).toBe(true);
    expect(isTravelReviewer("vp.hackconcordia@ecaconcordia.ca")).toBe(false);
    expect(isTravelReviewer(undefined)).toBe(false);
  });
});
