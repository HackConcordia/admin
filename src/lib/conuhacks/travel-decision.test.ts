import { describe, expect, it } from "vitest";

import { Cities } from "@/constants/Cities";
import { travelAmountFor, travelDecisionFor } from "@/lib/conuhacks/travel-decision";

describe("travelAmountFor", () => {
  it.each([
    ["Ottawa", 50],
    ["Kingston", 50],
    ["Cornwall", 50],
    ["Toronto", 100],
    ["Mississauga", 100],
    ["Peterborough", 100],
    ["Waterloo", 150],
    ["Hamilton", 150],
    ["London", 150],
    ["Vancouver", 150],
    ["other-canada", 150],
  ])("pays %s residents %i CAD", (city, amount) => {
    expect(travelAmountFor("CA", city)).toBe(amount);
  });

  it("pays nothing to Quebec residents", () => {
    expect(travelAmountFor("CA", "Montreal")).toBeNull();
    expect(travelAmountFor("CA", "other-quebec")).toBeNull();
  });

  it("pays the furthest tier outside Canada, whatever the city field says", () => {
    expect(travelAmountFor("US", "")).toBe(150);
    expect(travelAmountFor("FR", "Ottawa")).toBe(150);
  });

  it("only names cities that exist in the form's list, so a typo can't silently pay 150", () => {
    const values = new Set(Cities("en").map((city) => city.value));
    for (const city of ["Ottawa", "Kanata", "Kingston", "Cornwall", "Brockville", "Toronto", "Etobicoke", "Quinte West", "Richmond Hill"]) {
      expect(values.has(city), city).toBe(true);
      expect(travelAmountFor("CA", city)).toBeLessThan(150);
    }
  });
});

describe("travelDecisionFor", () => {
  it("decides nothing for an applicant who didn't ask", () => {
    expect(travelDecisionFor({ travelReimbursement: false, country: "CA", city: "Toronto" })).toBeNull();
    expect(travelDecisionFor({ travelReimbursement: null })).toBeNull();
  });

  it("approves the city's amount in CAD", () => {
    expect(travelDecisionFor({ travelReimbursement: true, country: "CA", city: "Toronto" })).toEqual({
      approved: true,
      amount: 100,
      currency: "CAD",
    });
  });

  it("declines a Quebec resident who asked anyway", () => {
    expect(travelDecisionFor({ travelReimbursement: true, country: "CA", city: "Laval" })).toEqual({ approved: false });
  });
});
