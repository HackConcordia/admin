import { describe, expect, it } from "vitest";

import { describeTravelDecision } from "@/lib/conuhacks/travel-block";

describe("describeTravelDecision", () => {
  it("shows the approved amount and currency", () => {
    expect(describeTravelDecision({ isTravelReimbursementApproved: true, travelReimbursementAmount: 120, travelReimbursementCurrency: "CAD" })).toBe(
      "Approved: 120 CAD",
    );
  });
  it("shows Not approved when declined or undecided", () => {
    expect(describeTravelDecision({ isTravelReimbursementApproved: false })).toBe("Not approved");
    expect(describeTravelDecision({})).toBe("Not approved");
  });
  it("does not print undefined when an approval has no amount", () => {
    expect(describeTravelDecision({ isTravelReimbursementApproved: true })).toBe("Approved");
  });
});
