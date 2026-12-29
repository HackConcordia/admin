/**
 * ConUHacks XI travel reimbursement (organizers, 2026-12): applicants who ask for it, and their
 * teams, are assigned to and decided by the president only. On admit the president picks one of
 * three CAD amounts (or none) from the guideline. The registration app never declares, reads or
 * accepts the decision fields. Client-safe: the admit dialog shares the options.
 */
export const TRAVEL_CURRENCY = "CAD";

/** The only admin who may be assigned or decide a travel reimbursement applicant. */
export const TRAVEL_REVIEWER_EMAIL = "president.hackconcordia@ecaconcordia.ca";

export const isTravelReviewer = (email: unknown): boolean =>
  typeof email === "string" && email.trim().toLowerCase() === TRAVEL_REVIEWER_EMAIL;

/** The guideline: per-person amounts with the cities they cover. */
export const TRAVEL_AMOUNT_OPTIONS = [
  { amount: 50, example: "e.g. Ottawa, Kingston" },
  { amount: 100, example: "e.g. Toronto" },
  { amount: 150, example: "e.g. Waterloo, Hamilton, London, or anything further" },
] as const;

const TRAVEL_AMOUNTS: readonly number[] = TRAVEL_AMOUNT_OPTIONS.map((option) => option.amount);

export type TravelDecision = { approved: true; amount: number; currency: string } | { approved: false };
export type TravelDecisionResult = { ok: true; decision: TravelDecision | null } | { ok: false; error: string };

/** Validates a client-sent decision: `{ approved: false }` or `{ approved: true, amount: 50 | 100 | 150 }`, always CAD. */
export function parseTravelDecision(value: unknown): TravelDecisionResult {
  if (value === undefined || value === null) return { ok: true, decision: null };
  if (typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "Invalid travel reimbursement decision" };
  const { approved, amount } = value as Record<string, unknown>;
  if (approved === false) return { ok: true, decision: { approved: false } };
  if (approved !== true || typeof amount !== "number" || !TRAVEL_AMOUNTS.includes(amount)) {
    return { ok: false, error: `Travel reimbursement must be ${TRAVEL_AMOUNTS.join(", ")} ${TRAVEL_CURRENCY} or none` };
  }
  return { ok: true, decision: { approved: true, amount, currency: TRAVEL_CURRENCY } };
}

export function draftDecision(amount: unknown): TravelDecision | null {
  if (amount === 0) return { approved: false };
  const parsed = parseTravelDecision({ approved: true, amount });
  return parsed.ok ? parsed.decision : null;
}
