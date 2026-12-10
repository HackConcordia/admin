import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFindByIdMock } from "@/test/admin-lookup";

const applicationModel = vi.hoisted(() => ({ findById: vi.fn(), findOneAndUpdate: vi.fn() }));
const emails = vi.hoisted(() => ({ sendDecisionEmail: vi.fn(async () => true) }));
const pause = vi.hoisted(() => ({ value: false }));

vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: { findById: createFindByIdMock() } }));
vi.mock("@/repository/models/application", () => ({ default: applicationModel }));
vi.mock("@/lib/status", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/status")>()),
  get DECISIONS_PAUSED() {
    return pause.value;
  },
}));
vi.mock("@/utils/applicantEmails", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/utils/applicantEmails")>()), ...emails }));

import * as status from "@/app/api/(group)/status/[applicationId]/route";
import { runGuardCases } from "@/test/guard-cases";
import { NON_SUPER_ADMIN_ID, TEST_ADMIN_EMAIL, adminCookie, buildRequest, routeContext } from "@/test/http";

const APP_ID = "64c000000000000000000001";
const APPLICANT = { _id: APP_ID, email: "hacker@test.dev", firstName: "H", lastName: "K", status: "Submitted", travelReimbursement: false };

runGuardCases([
  { name: "PATCH /api/status/[id]", handler: status.PATCH, method: "PATCH", url: `/api/status/${APP_ID}`, level: "any", params: { applicationId: APP_ID } },
]);

/** Signs in as the super admin by default; `regular: true` signs in as a DB-confirmed regular admin. */
async function patch(body: unknown, options: { id?: string; regular?: boolean } = {}) {
  const id = options.id ?? APP_ID;
  const cookie = await adminCookie(options.regular ? { adminId: NON_SUPER_ADMIN_ID } : {});
  return status.PATCH(buildRequest(`/api/status/${id}`, { method: "PATCH", cookie, body }), routeContext({ applicationId: id }));
}

// The real config reader runs against these values: the decision emails need only the email settings.
const EMAIL_ENV = {
  EVENT_NAME: "ConUHacks XI",
  REGISTRATION_URL: "https://register.conuhacks.io/dashboard",
};

function stubEnv(env: Record<string, string>) {
  for (const name of ["EVENT_ID", "EVENT_MEALS", ...Object.keys(EMAIL_ENV)]) vi.stubEnv(name, env[name] ?? "");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  pause.value = false;
  applicationModel.findById.mockClear();
  emails.sendDecisionEmail.mockClear();
  stubEnv(EMAIL_ENV);
  applicationModel.findById.mockResolvedValue(APPLICANT);
  applicationModel.findOneAndUpdate.mockResolvedValue({ _id: APP_ID });
});

const TRAVEL_DECISION_UNSET = { isTravelReimbursementApproved: "", travelReimbursementAmount: "", travelReimbursementCurrency: "" };

describe("PATCH /api/status/[applicationId]", () => {
  it("refuses before writing anything while an email setting is missing", async () => {
    stubEnv({ ...EMAIL_ENV, REGISTRATION_URL: "" });

    const res = await patch({ action: "admit" });

    expect(res.status).toBe(500);
    expect(applicationModel.findById).not.toHaveBeenCalled();
    expect(applicationModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each(["admit", "waitlist", "reject"])("still decides (%s) when EVENT_ID and EVENT_MEALS are missing or invalid", async (action) => {
    for (const bad of [{} as Record<string, string>, { EVENT_ID: "placeholder", EVENT_MEALS: "not json" }]) {
      stubEnv({ ...EMAIL_ENV, ...bad });
      applicationModel.findOneAndUpdate.mockClear();

      const res = await patch({ action });

      expect(res.status).toBe(200);
      expect(applicationModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
    }
  });

  it("refuses before writing anything while the email settings are broken (CONTACT_EMAIL)", async () => {
    vi.stubEnv("CONTACT_EMAIL", "not-an-email");

    const res = await patch({ action: "admit" });

    expect(res.status).toBe(500);
    expect(applicationModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each([["admit", "Admitted"], ["waitlist", "Waitlisted"], ["reject", "Refused"]])("emails the %s decision only after the write won", async (action, decision) => {
    applicationModel.findOneAndUpdate.mockResolvedValueOnce(null);
    expect((await patch({ action })).status).toBe(409);
    expect(emails.sendDecisionEmail).not.toHaveBeenCalled();

    expect((await patch({ action })).status).toBe(200);
    expect(emails.sendDecisionEmail).toHaveBeenCalledWith(decision, APPLICANT, expect.anything(), undefined);
  });

  it("keeps the decision when the email throws", async () => {
    emails.sendDecisionEmail.mockRejectedValueOnce(new Error("boom"));
    expect((await patch({ action: "waitlist" })).status).toBe(200);
  });

  it("records the logged-in admin as processedBy, conditional on the status it read", async () => {
    const res = await patch({ action: "waitlist", adminEmail: "attacker@evil.dev" });

    expect(res.status).toBe(200);
    expect(applicationModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: APP_ID, status: { $in: ["Submitted", "Admitted", "Waitlisted", "Refused"], $eq: "Submitted" } },
      { $set: expect.objectContaining({ processedBy: TEST_ADMIN_EMAIL, status: "Waitlisted" }), $unset: TRAVEL_DECISION_UNSET },
      { new: true },
    );
    expect(emails.sendDecisionEmail).toHaveBeenCalledWith("Waitlisted", APPLICANT, expect.objectContaining({ registrationUrl: EMAIL_ENV.REGISTRATION_URL }), undefined);
  });

  it("approves the stored city's amount when admitting a travel asker, and passes it to the admission email", async () => {
    applicationModel.findById.mockResolvedValue({ ...APPLICANT, travelReimbursement: true, country: "CA", city: "Toronto" });
    // A client-sent decision is ignored: travel comes from the stored city only.
    const res = await patch({ action: "admit", travelReimbursement: { approved: true, amount: 150, currency: "USD" } }, { regular: true });

    expect(res.status).toBe(200);
    expect(applicationModel.findOneAndUpdate.mock.calls[0][1]).toEqual({
      $set: expect.objectContaining({
        status: "Admitted",
        isTravelReimbursementApproved: true,
        travelReimbursementAmount: 100,
        travelReimbursementCurrency: "CAD",
      }),
    });
    expect(emails.sendDecisionEmail).toHaveBeenCalledWith("Admitted", expect.anything(), expect.anything(), { approved: true, amount: 100, currency: "CAD" });
  });

  it("declines travel for a Quebec resident who asked, clearing any stale amount", async () => {
    applicationModel.findById.mockResolvedValue({ ...APPLICANT, travelReimbursement: true, country: "CA", city: "Montreal" });
    await patch({ action: "admit" });

    expect(emails.sendDecisionEmail).toHaveBeenCalledWith("Admitted", expect.anything(), expect.anything(), { approved: false });
    expect(applicationModel.findOneAndUpdate.mock.calls[0][1]).toEqual({
      $set: expect.objectContaining({ isTravelReimbursementApproved: false }),
      $unset: { travelReimbursementAmount: "", travelReimbursementCurrency: "" },
    });
  });

  it("admits an applicant who didn't ask without touching the travel fields", async () => {
    applicationModel.findById.mockResolvedValue({ ...APPLICANT, travelReimbursement: null, country: "CA", city: "Toronto" });
    const res = await patch({ action: "admit", travelReimbursement: { approved: true, amount: 100, currency: "CAD" } });

    expect(res.status).toBe(200);
    const update = applicationModel.findOneAndUpdate.mock.calls[0][1];
    expect(update.$set).not.toHaveProperty("isTravelReimbursementApproved");
    expect(update).not.toHaveProperty("$unset");
    expect(emails.sendDecisionEmail).toHaveBeenCalledWith("Admitted", expect.anything(), expect.anything(), undefined);
  });

  it("clears a stored travel approval when a regular admin waitlists or refuses (L1)", async () => {
    for (const action of ["waitlist", "reject"]) {
      applicationModel.findOneAndUpdate.mockClear();
      expect((await patch({ action }, { regular: true })).status).toBe(200);
      const update = applicationModel.findOneAndUpdate.mock.calls[0][1];
      expect(update.$unset).toEqual(TRAVEL_DECISION_UNSET);
      expect(update.$set).not.toHaveProperty("isTravelReimbursementApproved");
    }
  });

  it("refuses every decision with 423 while decisions are paused, before any read or write", async () => {
    pause.value = true;
    for (const action of ["admit", "waitlist", "reject"]) expect((await patch({ action })).status).toBe(423);
    expect(applicationModel.findById).not.toHaveBeenCalled();
    expect(emails.sendDecisionEmail).not.toHaveBeenCalled();
  });

  it("answers 409 for an undecidable status or a lost race, 400 for a bad action or id", async () => {
    applicationModel.findById.mockResolvedValueOnce({ ...APPLICANT, status: "Confirmed" });
    expect((await patch({ action: "admit" })).status).toBe(409);

    applicationModel.findOneAndUpdate.mockResolvedValueOnce(null);
    expect((await patch({ action: "reject" })).status).toBe(409);

    expect((await patch({ action: "delete" })).status).toBe(400);
    expect((await patch({ action: "admit" }, { id: "nope" })).status).toBe(400);
  });
});
