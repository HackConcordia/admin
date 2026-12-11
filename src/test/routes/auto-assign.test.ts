import { beforeEach, describe, expect, it, vi } from "vitest";

import { defaultSuperAdminLookup } from "@/test/admin-lookup";

const adminModel = vi.hoisted(() => ({
  find: vi.fn(),
  findById: vi.fn((id: string) => ({ select: () => ({ lean: async () => defaultSuperAdminLookup(id) }) })),
  countDocuments: vi.fn(),
  updateOne: vi.fn(),
  updateMany: vi.fn(),
}));
const applicationModel = vi.hoisted(() => ({
  find: vi.fn(),
  countDocuments: vi.fn(),
  updateMany: vi.fn(),
}));
const teamModel = vi.hoisted(() => ({ find: vi.fn() }));

vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: adminModel }));
vi.mock("@/repository/models/application", () => ({ default: applicationModel }));
vi.mock("@/repository/models/team", () => ({ default: teamModel }));

import * as autoAssign from "@/app/api/(group)/admin/auto-assign-applications/route";
import { TRAVEL_REVIEWER_EMAIL } from "@/lib/conuhacks/travel-decision";
import { adminCookie, buildRequest } from "@/test/http";

type Row = { _id: string; teamId?: string; processedBy?: string; status?: string; travelReimbursement?: boolean };

const query = (rows: unknown[]) => ({ select: () => ({ lean: () => ({ exec: async () => rows }) }) });

/** `rows` are every application; the route's two queries (Submitted, and assigned team members) filter them. */
function mockApplications(rows: Row[]) {
  applicationModel.find.mockImplementation((filter: { status?: string; teamId?: { $in: string[] } }) => {
    if (filter.status) return query(rows.filter((row) => (row.status ?? "Submitted") === filter.status));
    return query(rows.filter((row) => row.teamId && filter.teamId!.$in.includes(row.teamId)));
  });
}

function mockTeams(owners: Record<string, string>) {
  teamModel.find.mockReturnValue(query(Object.entries(owners).map(([_id, teamOwner]) => ({ _id, teamOwner }))));
}

/** `lists` maps an admin email to its assignedApplications. */
function mockAdmins(reviewers: string[], superAdmins: string[] = [], lists: Record<string, string[]> = {}) {
  const row = (email: string, isSuperAdmin: boolean) => ({ email, isSuperAdmin, assignedApplications: lists[email] ?? [] });
  adminModel.find.mockReturnValue(query([...reviewers.map((email) => row(email, false)), ...superAdmins.map((email) => row(email, true))]));
}

const authed = async (method?: string) =>
  buildRequest("/api/admin/auto-assign-applications", { ...(method ? { method } : {}), cookie: await adminCookie({ isSuperAdmin: true }) });

/** applicationId → reviewer email, from the updateMany calls. */
function assignments(): Record<string, string> {
  return Object.fromEntries(
    applicationModel.updateMany.mock.calls.flatMap((call) =>
      (call[0] as { _id: { $in: string[] } })._id.$in.map((id) => [id, (call[1] as { $set: { processedBy: string } }).$set.processedBy]),
    ),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  applicationModel.updateMany.mockResolvedValue({});
  adminModel.updateOne.mockResolvedValue({});
  adminModel.updateMany.mockResolvedValue({});
  mockAdmins(["r1@test.dev", "r2@test.dev"]);
  mockTeams({});
});

describe("POST /api/admin/auto-assign-applications", () => {
  it("assigns every member of a new team to one reviewer, travel askers included", async () => {
    mockApplications([{ _id: "a1", teamId: "t1" }, { _id: "a2", teamId: "t1" }, { _id: "a3", teamId: "t1" }, { _id: "s1" }]);

    const body = await (await autoAssign.POST(await authed("POST"))).json();
    const result = assignments();

    expect(new Set([result.a1, result.a2, result.a3]).size).toBe(1);
    expect(result.s1).toBeDefined();
    expect(result.s1).not.toBe(result.a1); // balanced: the lone applicant goes to the other reviewer
    expect(body.data.totalAssigned).toBe(4);
    expect(body.data.teamsAssigned).toBe(1);
  });

  it("sends a hacker who joined an assigned team to the owner's reviewer, even a super admin", async () => {
    mockAdmins(["r1@test.dev", "r2@test.dev"], ["boss@test.dev"], { "boss@test.dev": ["owner"], "r1@test.dev": ["m1"] });
    mockTeams({ t1: "owner" });
    mockApplications([
      { _id: "owner", teamId: "t1", processedBy: "boss@test.dev", status: "Admitted" },
      { _id: "m1", teamId: "t1", processedBy: "r1@test.dev" },
      { _id: "joiner", teamId: "t1" },
    ]);

    const body = await (await autoAssign.POST(await authed("POST"))).json();

    expect(assignments()).toEqual({ joiner: "boss@test.dev", m1: "boss@test.dev" });
    expect(adminModel.updateMany).toHaveBeenCalledWith({}, { $pull: { assignedApplications: { $in: ["m1"] } } });
    expect(adminModel.updateOne).toHaveBeenCalledWith({ email: "boss@test.dev" }, { $addToSet: { assignedApplications: { $each: ["m1", "joiner"] } } });
    expect(body.data.toTeamReviewer).toBe(2);
    expect(body.data.movedToTeamReviewer).toBe(1);
  });

  it("follows the admin whose list holds the owner, not whoever decided", async () => {
    mockAdmins(["r1@test.dev", "r2@test.dev"], ["boss@test.dev"], { "r2@test.dev": ["owner"] });
    mockTeams({ t1: "owner" });
    mockApplications([
      { _id: "owner", teamId: "t1", processedBy: "boss@test.dev", status: "Admitted" },
      { _id: "joiner", teamId: "t1" },
    ]);

    await autoAssign.POST(await authed("POST"));

    expect(assignments()).toEqual({ joiner: "r2@test.dev" });
  });

  it("leaves applications already with their team's reviewer, and assigns nothing when there is nothing to do", async () => {
    mockAdmins(["r1@test.dev", "r2@test.dev"], [], { "r2@test.dev": ["owner"] });
    mockTeams({ t1: "owner" });
    mockApplications([{ _id: "owner", teamId: "t1", processedBy: "r2@test.dev" }]);

    const body = await (await autoAssign.POST(await authed("POST"))).json();

    expect(applicationModel.updateMany).not.toHaveBeenCalled();
    expect(adminModel.updateMany).not.toHaveBeenCalled();
    expect(body.data.totalAssigned).toBe(0);
  });

  it("sends travel askers and their whole team to the president, even when another reviewer holds them", async () => {
    mockAdmins(["r1@test.dev", "r2@test.dev"], [TRAVEL_REVIEWER_EMAIL], { "r1@test.dev": ["owner", "mate"] });
    mockTeams({ t1: "owner" });
    mockApplications([
      { _id: "owner", teamId: "t1", processedBy: "r1@test.dev" },
      { _id: "mate", teamId: "t1", processedBy: "r1@test.dev", travelReimbursement: true },
      { _id: "joiner", teamId: "t1" },
      { _id: "solo", travelReimbursement: true },
      { _id: "plain" },
    ]);

    const body = await (await autoAssign.POST(await authed("POST"))).json();
    const result = assignments();

    expect(result).toMatchObject({ owner: TRAVEL_REVIEWER_EMAIL, mate: TRAVEL_REVIEWER_EMAIL, joiner: TRAVEL_REVIEWER_EMAIL, solo: TRAVEL_REVIEWER_EMAIL });
    expect(["r1@test.dev", "r2@test.dev"]).toContain(result.plain);
    expect(adminModel.updateMany).toHaveBeenCalledWith({}, { $pull: { assignedApplications: { $in: ["owner", "mate"] } } });
    expect(body.data.movedToTeamReviewer).toBe(2);
  });

  it("answers 400 when travel askers need the president but no such admin exists", async () => {
    mockApplications([{ _id: "solo", travelReimbursement: true }]);
    expect((await autoAssign.POST(await authed("POST"))).status).toBe(400);
    expect(applicationModel.updateMany).not.toHaveBeenCalled();
  });

  it("answers 400 when there are groups to balance but no regular reviewers", async () => {
    mockAdmins([], ["boss@test.dev"]);
    mockApplications([{ _id: "s1" }]);
    expect((await autoAssign.POST(await authed("POST"))).status).toBe(400);
  });
});

describe("GET /api/admin/auto-assign-applications preview", () => {
  it("counts what would be balanced, what follows an existing team reviewer and what goes to the president", async () => {
    mockAdmins(["r1@test.dev", "r2@test.dev"], [], { "r1@test.dev": ["owner"] });
    mockTeams({ t1: "owner" });
    mockApplications([
      { _id: "owner", teamId: "t1", processedBy: "r1@test.dev" },
      { _id: "joiner", teamId: "t1" },
      { _id: "s1" },
      { _id: "s2" },
      { _id: "t1", travelReimbursement: true },
    ]);

    const body = await (await autoAssign.GET(await authed())).json();

    expect(body.data).toEqual({ unassignedCount: 4, reviewerCount: 2, toBalance: 2, toTeamReviewer: 2, movedToTeamReviewer: 0, toTravelReviewer: 1 });
  });
});
