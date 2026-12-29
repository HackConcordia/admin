import { afterEach, describe, expect, it, vi } from "vitest";

import { TRAVEL_REVIEWER_EMAIL } from "@/lib/conuhacks/travel-decision";
import { createFindByIdMock } from "@/test/admin-lookup";

const applicationModel = vi.hoisted(() => ({ findById: vi.fn(), findOneAndUpdate: vi.fn() }));

vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: { findById: createFindByIdMock() } }));
vi.mock("@/repository/models/application", () => ({ default: applicationModel }));

import * as star from "@/app/api/(group)/application/[applicationId]/star/route";
import { adminCookie, buildRequest, routeContext } from "@/test/http";

const APP_ID = "64c000000000000000000001";

async function patch(id: string, body: unknown, email?: string) {
  return star.PATCH(
    buildRequest(`/api/application/${id}/star`, { method: "PATCH", cookie: await adminCookie({ email }), body }),
    routeContext({ applicationId: id }),
  );
}

afterEach(() => vi.restoreAllMocks());

describe("PATCH /api/application/[id]/star", () => {
  it("answers 400 for a malformed id without querying the database", async () => {
    const res = await patch("not-an-object-id", { isStarred: true });
    expect(res.status).toBe(400);
    expect(applicationModel.findById).not.toHaveBeenCalled();
  });

  it("answers 400 for a body that is not valid JSON", async () => {
    const res = await star.PATCH(
      new (await import("next/server")).NextRequest(new URL(`/api/application/${APP_ID}/star`, "http://localhost"), {
        method: "PATCH",
        headers: { cookie: await adminCookie() },
        body: "{not json",
      }),
      routeContext({ applicationId: APP_ID }),
    );
    expect(res.status).toBe(400);
  });

  it("logs only the error name and code, and sends error: null", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    applicationModel.findById.mockRejectedValue(Object.assign(new Error("secret applicant@test.dev"), { code: 11000 }));

    const res = await patch(APP_ID, { isStarred: true });

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBeNull();
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).not.toContain("applicant@test.dev");
    expect(logged).toContain("11000");
  });
});

describe("travel drafts", () => {
  const application = { travelReimbursement: true, status: "Submitted" };
  it.each([0, 50, 100, 150])("saves %i while paused without a final decision", async (travelDraft) => {
    vi.stubEnv("DECISIONS_PAUSED", "true");
    applicationModel.findById.mockResolvedValue(application);
    applicationModel.findOneAndUpdate.mockResolvedValue({ toObject: () => application });
    const response = await patch(APP_ID, { isStarred: true, travelDraft }, TRAVEL_REVIEWER_EMAIL);
    expect(response.status).toBe(200);
    expect(applicationModel.findOneAndUpdate.mock.calls[0][1]).toEqual({ $set: { isStarred: true, travelDraft } });
    vi.unstubAllEnvs();
  });

  it("requires the president and a valid choice, including for previously starred applicants", async () => {
    applicationModel.findById.mockResolvedValue(application);
    expect((await patch(APP_ID, { isStarred: true, travelDraft: 50 })).status).toBe(403);
    for (const travelDraft of [undefined, null, "50", 75, -1]) {
      expect((await patch(APP_ID, { isStarred: true, travelDraft }, TRAVEL_REVIEWER_EMAIL)).status).toBe(400);
    }
    expect(applicationModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("clears the draft when the star is removed", async () => {
    applicationModel.findById.mockResolvedValue(application);
    applicationModel.findOneAndUpdate.mockResolvedValue({ toObject: () => application });
    await patch(APP_ID, { isStarred: false }, TRAVEL_REVIEWER_EMAIL);
    expect(applicationModel.findOneAndUpdate.mock.calls[0][1].$unset).toEqual({ travelDraft: "" });
  });
});
