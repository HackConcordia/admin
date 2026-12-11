import { beforeEach, describe, expect, it, vi } from "vitest";

import { defaultSuperAdminLookup } from "@/test/admin-lookup";

const adminModel = vi.hoisted(() => ({
  findById: vi.fn((id: string) => ({ select: () => ({ lean: async () => defaultSuperAdminLookup(id) }) })),
  findOne: vi.fn(),
  updateMany: vi.fn(),
  updateOne: vi.fn(),
}));
const applicationModel = vi.hoisted(() => ({ find: vi.fn(), updateMany: vi.fn() }));

vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: adminModel }));
vi.mock("@/repository/models/application", () => ({ default: applicationModel }));

import * as assign from "@/app/api/(group)/admin/assign-applications/route";
import { TRAVEL_REVIEWER_EMAIL } from "@/lib/conuhacks/travel-decision";
import { adminCookie, buildRequest } from "@/test/http";

const A = "64c0000000000000000000a1";
const B = "64c0000000000000000000b2";
const MATE = "64c0000000000000000000c3";

type Row = { _id: string; teamId?: string; travelReimbursement?: boolean };

function mockApplications(rows: Row[]) {
  applicationModel.find.mockImplementation((filter: { _id?: { $in: string[] }; teamId?: { $in: string[] } }) => {
    const found = filter._id
      ? rows.filter((row) => filter._id!.$in.includes(row._id))
      : rows.filter((row) => row.teamId && filter.teamId!.$in.includes(row.teamId));
    return { select: () => ({ lean: async () => found }) };
  });
}

async function post(body: unknown) {
  return assign.POST(
    buildRequest("/api/admin/assign-applications", { method: "POST", cookie: await adminCookie({ isSuperAdmin: true }), body }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  adminModel.findOne.mockReturnValue({ select: () => ({ lean: async () => ({ _id: "x" }) }) });
  adminModel.updateMany.mockResolvedValue({});
  adminModel.updateOne.mockResolvedValue({});
  applicationModel.updateMany.mockResolvedValue({});
});

describe("POST /api/admin/assign-applications", () => {
  it("assigns the selection plus teammates, taking them off every other admin's list", async () => {
    mockApplications([{ _id: A, teamId: "t1" }, { _id: MATE, teamId: "t1" }, { _id: B }]);

    const res = await post({ selectedAdminEmail: "r@test.dev", selectedApplicants: [A, B] });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toEqual({ totalAssigned: 3, teamMembersAdded: 1 });
    expect(adminModel.updateMany).toHaveBeenCalledWith(
      { email: { $ne: "r@test.dev" } },
      { $pull: { assignedApplications: { $in: [A, B, MATE] } } },
    );
    expect(applicationModel.updateMany).toHaveBeenCalledWith({ _id: { $in: [A, B, MATE] } }, { $set: { processedBy: "r@test.dev" } });
    expect(adminModel.updateOne).toHaveBeenCalledWith(
      { email: "r@test.dev" },
      { $addToSet: { assignedApplications: { $each: [A, B, MATE] } } },
    );
  });

  it("writes nothing when a selected application doesn't exist", async () => {
    mockApplications([{ _id: A }]);

    const res = await post({ selectedAdminEmail: "r@test.dev", selectedApplicants: [A, B] });

    expect(res.status).toBe(404);
    expect(applicationModel.updateMany).not.toHaveBeenCalled();
    expect(adminModel.updateMany).not.toHaveBeenCalled();
    expect(adminModel.updateOne).not.toHaveBeenCalled();
  });

  it("answers 400 to a malformed body and 404 to an unknown admin", async () => {
    expect((await post({ selectedAdminEmail: "r@test.dev", selectedApplicants: ["nope"] })).status).toBe(400);
    expect((await post({ selectedAdminEmail: "r@test.dev", selectedApplicants: [] })).status).toBe(400);
    adminModel.findOne.mockReturnValue({ select: () => ({ lean: async () => null }) });
    expect((await post({ selectedAdminEmail: "x@test.dev", selectedApplicants: [A] })).status).toBe(404);
  });

  it("refuses to give a travel asker, or a teammate of one, to anyone but the president", async () => {
    mockApplications([{ _id: A, teamId: "t1" }, { _id: MATE, teamId: "t1", travelReimbursement: true }, { _id: B, travelReimbursement: true }]);

    expect((await post({ selectedAdminEmail: "r@test.dev", selectedApplicants: [A] })).status).toBe(400);
    expect((await post({ selectedAdminEmail: "r@test.dev", selectedApplicants: [B] })).status).toBe(400);
    expect(applicationModel.updateMany).not.toHaveBeenCalled();
    expect(adminModel.updateMany).not.toHaveBeenCalled();

    const res = await post({ selectedAdminEmail: TRAVEL_REVIEWER_EMAIL, selectedApplicants: [A, B] });
    expect(res.status).toBe(200);
    expect(applicationModel.updateMany).toHaveBeenCalledWith({ _id: { $in: [A, B, MATE] } }, { $set: { processedBy: TRAVEL_REVIEWER_EMAIL } });
  });
});
