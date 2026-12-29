import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFindByIdMock } from "@/test/admin-lookup";

const applicationModel = vi.hoisted(() => ({ findById: vi.fn(), findOneAndUpdate: vi.fn() }));
const emails = vi.hoisted(() => ({ sendDecisionEmail: vi.fn(async () => true) }));

vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: { findById: createFindByIdMock() } }));
vi.mock("@/repository/models/application", () => ({ default: applicationModel }));
vi.mock("@/utils/applicantEmails", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/utils/applicantEmails")>()), ...emails }));

import * as status from "@/app/api/(group)/status/[applicationId]/route";
import { TRAVEL_REVIEWER_EMAIL } from "@/lib/conuhacks/travel-decision";
import { runGuardCases } from "@/test/guard-cases";
import { NON_SUPER_ADMIN_ID, TEST_ADMIN_EMAIL, adminCookie, buildRequest, routeContext } from "@/test/http";

const APP_ID = "64c000000000000000000001";
const APPLICANT = { _id: APP_ID, email: "hacker@test.dev", firstName: "H", lastName: "K", status: "Submitted", travelReimbursement: false };
const TRAVEL_ASKER = { ...APPLICANT, travelReimbursement: true };

runGuardCases([
  { name: "PATCH /api/status/[id]", handler: status.PATCH, method: "PATCH", url: `/api/status/${APP_ID}`, level: "any", params: { applicationId: APP_ID } },
]);

/** Signs in as a super admin by default; `regular: true` as a DB-confirmed regular admin, `president: true` as the president. */
async function patch(body: unknown, options: { id?: string; regular?: boolean; president?: boolean } = {}) {
  const id = options.id ?? APP_ID;
  const cookie = await adminCookie(options.regular ? { adminId: NON_SUPER_ADMIN_ID } : options.president ? { email: TRAVEL_REVIEWER_EMAIL } : {});
  return status.PATCH(buildRequest(`/api/status/${id}`, { method: "PATCH", cookie, body }), routeContext({ applicationId: id }));
}

// The real config reader runs against these values: the decision emails need only the email settings.
const EMAIL_ENV = {
  EVENT_NAME: "ConUHacks XI",
  REGISTRATION_URL: "https://register.conuhacks.io/dashboard",
};

function stubEnv(env: Record<string, string>) {
  for (const name of ["EVENT_ID", "EVENT_MEALS", ...Object.keys(EMAIL_ENV)]) vi.stubEnv(name, env[name] ?? "");
  vi.stubEnv("DECISIONS_PAUSED", "false");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  applicationModel.findById.mockClear();
  emails.sendDecisionEmail.mockClear();
  stubEnv(EMAIL_ENV);
  applicationModel.findById.mockResolvedValue(APPLICANT);
  applicationModel.findOneAndUpdate.mockResolvedValue({ _id: APP_ID });
});

const CLEANUP = { travelDraft: "", admissionEmailState: "" };
const TRAVEL_DECISION_UNSET = { ...CLEANUP, isTravelReimbursementApproved: "", travelReimbursementAmount: "", travelReimbursementCurrency: "" };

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

  it("admits a travel asker with the amount the president chose, in CAD, and passes it to the admission email", async () => {
    applicationModel.findById.mockResolvedValue(TRAVEL_ASKER);
    const res = await patch({ action: "admit", travelReimbursement: { approved: true, amount: 100, currency: "USD" } }, { president: true });

    expect(res.status).toBe(200);
    expect(applicationModel.findOneAndUpdate.mock.calls[0][1]).toEqual({
      $set: expect.objectContaining({
        status: "Admitted",
        processedBy: TRAVEL_REVIEWER_EMAIL,
        isTravelReimbursementApproved: true,
        travelReimbursementAmount: 100,
        travelReimbursementCurrency: "CAD",
      }),
      $unset: CLEANUP,
    });
    expect(emails.sendDecisionEmail).toHaveBeenCalledWith("Admitted", expect.anything(), expect.anything(), { approved: true, amount: 100, currency: "CAD" });
  });

  it("lets the president admit a travel asker without reimbursement, clearing any stale amount", async () => {
    applicationModel.findById.mockResolvedValue(TRAVEL_ASKER);
    await patch({ action: "admit", travelReimbursement: { approved: false } }, { president: true });

    expect(emails.sendDecisionEmail).toHaveBeenCalledWith("Admitted", expect.anything(), expect.anything(), { approved: false });
    expect(applicationModel.findOneAndUpdate.mock.calls[0][1]).toEqual({
      $set: expect.objectContaining({ isTravelReimbursementApproved: false }),
      $unset: { ...CLEANUP, travelReimbursementAmount: "", travelReimbursementCurrency: "" },
    });
  });

  it("refuses any decision on a travel asker by anyone but the president, super admins included", async () => {
    applicationModel.findById.mockResolvedValue(TRAVEL_ASKER);
    for (const [body, options] of [
      [{ action: "admit", travelReimbursement: { approved: true, amount: 50 } }, {}],
      [{ action: "waitlist" }, {}],
      [{ action: "reject" }, { regular: true }],
    ] as const) {
      expect((await patch(body, options)).status).toBe(403);
    }
    expect(applicationModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(emails.sendDecisionEmail).not.toHaveBeenCalled();
  });

  it("requires one of the guideline amounts (or none) to admit a travel asker", async () => {
    applicationModel.findById.mockResolvedValue(TRAVEL_ASKER);
    for (const travelReimbursement of [undefined, { approved: true, amount: 75 }, { approved: true }, { approved: "yes" }, "150"]) {
      expect((await patch({ action: "admit", travelReimbursement }, { president: true })).status).toBe(400);
    }
    expect(applicationModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("lets the president waitlist a travel asker, clearing any stored approval", async () => {
    applicationModel.findById.mockResolvedValue(TRAVEL_ASKER);
    expect((await patch({ action: "waitlist" }, { president: true })).status).toBe(200);
    expect(applicationModel.findOneAndUpdate.mock.calls[0][1].$unset).toEqual(TRAVEL_DECISION_UNSET);
  });

  it("refuses a travel decision for an applicant who didn't ask, and admits them without one", async () => {
    applicationModel.findById.mockResolvedValue({ ...APPLICANT, travelReimbursement: null });
    expect((await patch({ action: "admit", travelReimbursement: { approved: true, amount: 100 } })).status).toBe(409);
    expect(applicationModel.findOneAndUpdate).not.toHaveBeenCalled();

    const res = await patch({ action: "admit" });
    expect(res.status).toBe(200);
    const update = applicationModel.findOneAndUpdate.mock.calls[0][1];
    expect(update.$set).not.toHaveProperty("isTravelReimbursementApproved");
    expect(update.$unset).toEqual(CLEANUP);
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
    vi.stubEnv("DECISIONS_PAUSED", "true");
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
