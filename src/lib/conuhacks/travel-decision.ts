/**
 * ConUHacks XI travel reimbursement: a fixed amount per person, set by the city the applicant lives
 * in (organizers, 2026-12). Applied automatically when an applicant who asked for it is admitted,
 * whoever admits them. The registration app never declares, reads or accepts the decision fields.
 * Client-safe: the detail view shows the amount before admitting.
 */
import { isQuebecResident } from "@/lib/conuhacks/quebec";

export const TRAVEL_CURRENCY = "CAD";

/** Hamilton, Waterloo, London and anything further: other provinces, unlisted towns, other countries. */
const FURTHEST_AMOUNT = 150;

/**
 * Ontario cities of src/constants/Cities.tsx below the furthest tier. A city between two named ones
 * gets the farther one's amount; the GTA counts as Toronto.
 */
const CITY_AMOUNTS: ReadonlyMap<string, number> = new Map([
  // Ottawa and Kingston, and anything as close
  ...["Ottawa", "Kanata", "Kingston", "Cornwall", "Brockville"].map((city) => [city, 50] as const),
  // Toronto and the GTA, and anything between Kingston and Toronto
  ...[
    "Toronto", "Etobicoke", "Mississauga", "Brampton", "Markham", "Vaughan", "Richmond Hill", "Aurora", "Pickering",
    "Ajax", "Whitby", "Oshawa", "Oakville", "Milton", "Burlington", "Belleville", "Quinte West", "Cobourg", "Peterborough",
  ].map((city) => [city, 100] as const),
]);

/** The per-person amount for where the applicant lives, or null for a Quebec resident (not eligible). */
export function travelAmountFor(country: unknown, city: unknown): number | null {
  if (isQuebecResident(country, city)) return null;
  // shortcut: a Canadian application with no city gets the furthest tier; the form requires a city for CA.
  return (country === "CA" && typeof city === "string" && CITY_AMOUNTS.get(city)) || FURTHEST_AMOUNT;
}

export type TravelDecision = { approved: true; amount: number; currency: string } | { approved: false };

/** What admitting this applicant decides about travel; null when they didn't ask for it. */
export function travelDecisionFor(application: { travelReimbursement?: unknown; country?: unknown; city?: unknown }): TravelDecision | null {
  if (application.travelReimbursement !== true) return null;
  const amount = travelAmountFor(application.country, application.city);
  return amount === null ? { approved: false } : { approved: true, amount, currency: TRAVEL_CURRENCY };
}
