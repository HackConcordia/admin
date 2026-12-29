import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TRAVEL_REVIEWER_EMAIL } from "@/lib/conuhacks/travel-decision";
import { adminCookie, buildRequest, TEST_ADMIN_EMAIL } from "@/test/http";

const db = vi.hoisted(() => ({
  admin: vi.fn(),
  find: vi.fn(),
  findOneAndUpdate: vi.fn(),
  updateOne: vi.fn(),
  send: vi.fn(),
}));
vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: { findById: () => ({ select: () => ({ lean: db.admin }) }) } }));
vi.mock("@/repository/models/application", () => ({ default: db }));
vi.mock("@/utils/applicantEmails", () => ({ sendDecisionEmail: db.send }));

import { GET, POST } from "@/app/api/(group)/status/starred/route";

const id = "64c000000000000000000001";
const path = "/api/status/starred";
const reviewer = { email: TEST_ADMIN_EMAIL, assignedApplications: [id] };
const president = { ...reviewer, email: TRAVEL_REVIEWER_EMAIL };
const request = async (amount: number | null = null, action = "admit") =>
  POST(buildRequest(path, { method: "POST", cookie: await adminCookie(), body: { id, action, amount } }));

beforeEach(() => {
  vi.stubEnv("DECISIONS_PAUSED", "false");
  vi.stubEnv("EVENT_NAME", "ConUHacks XI");
  vi.stubEnv("REGISTRATION_URL", "https://register.conuhacks.io/dashboard");
  vi.stubEnv("SENDGRID_API_KEY", "mock");
  vi.stubEnv("SENDGRID_FROM_EMAIL", "test@example.com");
  db.admin.mockResolvedValue(reviewer);
  db.send.mockResolvedValue(true);
  db.findOneAndUpdate.mockResolvedValue({ email: "applicant@example.com" });
});
afterEach(() => vi.unstubAllEnvs());

describe("starred admissions", () => {
  it("previews assigned submissions, preserving zero and hiding drafts from other admins", async () => {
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
    const regular = await preview();
    expect(regular[3]).toMatchObject({ action: "restricted" });
    expect(regular[3]).not.toHaveProperty("amount");
    db.admin.mockResolvedValue(president);
    expect(await preview()).toMatchObject([
      { action: "admit", amount: null },
      { action: "missing" },
      { action: "admit", amount: 0 },
      { action: "admit", amount: 100 },
      { action: "retry" },
    ]);
    expect(db.find.mock.calls[0][0]).toMatchObject({ processedBy: reviewer.email, _id: { $in: [id] } });
    expect(db.send).not.toHaveBeenCalled();
  });

  it("blocks paused decisions, missing mail configuration, unassigned cases and unauthorized travel", async () => {
    expect((await POST(buildRequest(path, { method: "POST" }))).status).toBe(401);
    vi.stubEnv("DECISIONS_PAUSED", "true");
    expect((await request()).status).toBe(423);
    vi.stubEnv("DECISIONS_PAUSED", "false");
    expect((await request(100)).status).toBe(403);
    db.admin.mockResolvedValue({ ...reviewer, assignedApplications: [] });
    expect((await request()).status).toBe(403);
    db.admin.mockResolvedValue(president);
    expect((await request(75)).status).toBe(400);
    vi.stubEnv("SENDGRID_API_KEY", "");
    expect((await request()).status).toBe(503);
    expect(db.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("requires an unchanged assignment, star, status and travel choice before sending once", async () => {
    expect((await request()).status).toBe(200);
    expect(db.findOneAndUpdate.mock.calls[0][0]).toEqual({
      _id: id,
      processedBy: reviewer.email,
      status: "Submitted",
      isStarred: true,
      travelReimbursement: { $ne: true },
    });
    db.findOneAndUpdate.mockResolvedValue(null);
    expect((await request()).status).toBe(409);
    db.admin.mockResolvedValue(president);
    expect((await request(50)).status).toBe(409);
    expect(db.findOneAndUpdate.mock.calls[2][0]).toMatchObject({ travelDraft: 50, travelReimbursement: true });
    expect(db.send).toHaveBeenCalledTimes(1);
  });

  it.each([0, 100])("finalizes a %i draft and sends the saved decision", async (amount) => {
    db.admin.mockResolvedValue(president);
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
    db.admin.mockResolvedValue(president);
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
    expect(filter).toMatchObject({ status: "Admitted", admissionEmailState: "failed" });
    expect(update).toEqual({ $set: { admissionEmailState: "sending" } });
    expect(db.send.mock.calls[1][3].amount).toBe(150);
    expect(db.updateOne.mock.calls[1][1]).toEqual({ $unset: { admissionEmailState: "" } });
  });
});
