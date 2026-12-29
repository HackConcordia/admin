import type { TravelDecision } from "./travel-decision";

/** The admin-only travel fields a decision writes. Never read or accepted by the registration app. */
export function travelUpdate(
  action: "admit" | "waitlist" | "reject",
  decision: TravelDecision | null,
): { set: Record<string, unknown>; unset?: Record<string, ""> } {
  // Waitlisting or refusing withdraws any stored approval (L1).
  if (action !== "admit") {
    return {
      set: {},
      unset: { isTravelReimbursementApproved: "", travelReimbursementAmount: "", travelReimbursementCurrency: "" },
    };
  }
  if (!decision) return { set: {} };
  if (!decision.approved) {
    return {
      set: { isTravelReimbursementApproved: false },
      unset: { travelReimbursementAmount: "", travelReimbursementCurrency: "" },
    };
  }
  return {
    set: {
      isTravelReimbursementApproved: true,
      travelReimbursementAmount: decision.amount,
      travelReimbursementCurrency: decision.currency,
    },
  };
}
