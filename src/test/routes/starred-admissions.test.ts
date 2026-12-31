import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TRAVEL_REVIEWER_EMAIL } from "@/lib/conuhacks/travel-decision";
import { adminCookie, buildRequest, TEST_ADMIN_EMAIL } from "@/test/http";

const db = vi.hoisted(() => ({
  admin: vi.fn(),
  find: vi.fn(),
  findOneAndUpdate: vi.fn(),
  updateOne: vi.fn(),
  updateMany: vi.fn(),
  send: vi.fn(),
}));
vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: { findById: () => ({ select: () => ({ lean: db.admin }) }) } }));
vi.mock("@/repository/models/application", () => ({ default: db }));
vi.mock("@/utils/applicantEmails", () => ({ sendDecisionEmail: db.send }));

import { GET, PATCH, POST } from "@/app/api/(group)/status/starred/route";

const id = "64c000000000000000000001";
const path = "/api/status/starred";
const reviewer = { email: TEST_ADMIN_EMAIL, assignedApplications: [id] };
const president = { email: TRAVEL_REVIEWER_EMAIL, assignedApplications: [] };
const request = async (amount: number | null = null, action = "admit") =>
  POST(buildRequest(path, { method: "POST", cookie: await adminCookie(), body: { id, action, amount } }));

beforeEach(() => {
  vi.stubEnv("DECISIONS_PAUSED", "false");
  vi.stubEnv("EVENT_NAME", "ConUHacks XI");
  vi.stubEnv("REGISTRATION_URL", "https://register.conuhacks.io/dashboard");
  vi.stubEnv("SENDGRID_API_KEY", "mock");
  vi.stubEnv("SENDGRID_FROM_EMAIL", "test@example.com");
  db.admin.mockResolvedValue(president);
  db.send.mockResolvedValue(true);
  db.findOneAndUpdate.mockResolvedValue({ email: "applicant@example.com" });
});
afterEach(() => vi.unstubAllEnvs());

describe("bulk travel drafts", () => {
  const ids = [id, "64c000000000000000000002"];
  const save = async (body: unknown) =>
    PATCH(buildRequest(path, { method: "PATCH", cookie: await adminCookie({ email: TRAVEL_REVIEWER_EMAIL }), body }));

  it("checks the current president in the database even with a president cookie", async () => {
    expect((await PATCH(buildRequest(path, { method: "PATCH" }))).status).toBe(401);
    db.admin.mockResolvedValue({ ...reviewer, isSuperAdmin: true });
    expect((await save({ ids, amount: 50 })).status).toBe(403);
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it.each([0, 50, 100, 150])("stars only selected submitted travel requests at %i even while paused", async (amount) => {
    vi.stubEnv("DECISIONS_PAUSED", "true");
    db.updateMany.mockResolvedValue({ matchedCount: 1, modifiedCount: 0 });
    const response = await save({ ids, amount });
    expect((await response.json()).data).toEqual({ saved: 1 });
    expect(db.updateMany).toHaveBeenCalledWith(
      { _id: { $in: ids }, status: "Submitted", travelReimbursement: true },
      { $set: { isStarred: true, travelDraft: amount } },
    );
    expect(db.send).not.toHaveBeenCalled();
  });

  it("rejects invalid selections and amounts before writing", async () => {
    for (const selection of [null, [], [id, { $ne: null }], ["invalid"], Array(51).fill(id)]) {
      expect((await save({ ids: selection, amount: 50 })).status).toBe(400);
    }
    for (const amount of [undefined, null, "50", -1, 75]) {
      expect((await save({ ids, amount })).status).toBe(400);
    }
    expect(db.updateMany).not.toHaveBeenCalled();
  });
});

describe("starred admissions", () => {
  it.each([true, false])("blocks other reviewers even with assignments (super admin: %s)", async (isSuperAdmin) => {
    db.admin.mockResolvedValue({ ...reviewer, isSuperAdmin });
    const cookie = await adminCookie({ email: TRAVEL_REVIEWER_EMAIL });
    expect((await GET(buildRequest(path, { cookie }))).status).toBe(403);
    expect((await request()).status).toBe(403);
    expect((await request(100)).status).toBe(403);
    expect((await request(null, "retry")).status).toBe(403);
    expect(db.find).not.toHaveBeenCalled();
    expect(db.findOneAndUpdate).not.toHaveBeenCalled();
    expect(db.send).not.toHaveBeenCalled();
  });

  it("previews all starred submissions and distinguishes zero from missing travel drafts", async () => {
    db.find.mockReturnValue({
      select: () => ({
        lean: async () => [
          { _id: id, status: "Submitted" },
          ...[undefined, 0, 100].map((travelDraft) => ({
            _id: id,
            status: "Submitted",
            travelReimbursement: true,
            travelDraft,
          })),
          { _id: id, status: "Admitted", admissionEmailState: "failed" },
        ],
      }),
    });
    const preview = async () => (await (await GET(buildRequest(path, { cookie: await adminCookie() }))).json()).data.items;
    expect(await preview()).toMatchObject([
      { action: "admit", amount: null },
      { action: "missing" },
      { action: "admit", amount: 0 },
      { action: "admit", amount: 100 },
      { action: "retry" },
    ]);
    expect(db.find.mock.calls[0][0]).toEqual({
      $or: [{ status: "Submitted", isStarred: true }, { status: "Admitted", admissionEmailState: { $in: ["failed", "sending"] } }],
    });
    expect(db.send).not.toHaveBeenCalled();
  });

  it("blocks paused decisions, missing mail configuration and invalid drafts", async () => {
    expect((await POST(buildRequest(path, { method: "POST" }))).status).toBe(401);
    vi.stubEnv("DECISIONS_PAUSED", "true");
    expect((await request()).status).toBe(423);
    vi.stubEnv("DECISIONS_PAUSED", "false");
    expect((await request(75)).status).toBe(400);
    vi.stubEnv("SENDGRID_API_KEY", "");
    expect((await request()).status).toBe(503);
    expect(db.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("admits across reviewer assignments while checking star, status and travel choice", async () => {
    expect((await request()).status).toBe(200);
    expect(db.findOneAndUpdate.mock.calls[0][0]).toEqual({
      _id: id,
      status: "Submitted",
      isStarred: true,
      travelReimbursement: { $ne: true },
    });
    expect(db.findOneAndUpdate.mock.calls[0][1].$set).not.toHaveProperty("processedBy");
    db.findOneAndUpdate.mockResolvedValue(null);
    expect((await request()).status).toBe(409);
    expect((await request(50)).status).toBe(409);
    expect(db.findOneAndUpdate.mock.calls[2][0]).toMatchObject({ travelDraft: 50, travelReimbursement: true });
    expect(db.send).toHaveBeenCalledTimes(1);
  });

  it.each([0, 100])("finalizes a %i draft and sends the saved decision", async (amount) => {
    db.findOneAndUpdate.mockResolvedValue({
      travelReimbursement: true,
      isTravelReimbursementApproved: !!amount,
      travelReimbursementAmount: amount,
    });
    expect((await request(amount)).status).toBe(200);
    expect(db.findOneAndUpdate.mock.calls[0][1]).toMatchObject({
      $set: { status: "Admitted", isTravelReimbursementApproved: !!amount },
      $unset: { travelDraft: "" },
    });
    expect(db.send.mock.calls[0][3]).toEqual(amount ? { approved: true, amount, currency: "CAD" } : { approved: false });
  });

  it("retries failed email without admitting again or changing the approved amount", async () => {
    db.findOneAndUpdate.mockResolvedValue({
      travelReimbursement: true,
      isTravelReimbursementApproved: true,
      travelReimbursementAmount: 150,
    });
    db.send.mockResolvedValueOnce(false);
    expect((await (await request(150)).json()).data.sent).toBe(false);
    expect(db.updateOne.mock.calls[0][1]).toEqual({ $set: { admissionEmailState: "failed" } });
    await request(50, "retry");
    const [filter, update] = db.findOneAndUpdate.mock.calls[1];
    expect(filter).toEqual({ _id: id, status: "Admitted", admissionEmailState: "failed" });
    expect(update).toEqual({ $set: { admissionEmailState: "sending" } });
    expect(db.send.mock.calls[1][3].amount).toBe(150);
    expect(db.updateOne.mock.calls[1][1]).toEqual({ $unset: { admissionEmailState: "" } });
  });
});
