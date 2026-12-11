/** Pure rules for the detail view's travel block. Client-safe. */

export interface TravelDecisionFields {
  isTravelReimbursementApproved?: boolean;
  travelReimbursementAmount?: number;
  travelReimbursementCurrency?: string;
}

export function describeTravelDecision(fields: TravelDecisionFields): string {
  if (fields.isTravelReimbursementApproved !== true) return "Not approved";
  const amount = [fields.travelReimbursementAmount, fields.travelReimbursementCurrency].filter((part) => part !== undefined && part !== "");
  return amount.length > 0 ? `Approved: ${amount.join(" ")}` : "Approved";
}
