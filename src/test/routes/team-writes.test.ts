import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFindByIdMock } from "@/test/admin-lookup";

const TEAM_ID = "64d000000000000000000001";
const OLD_TEAM_ID = "64d000000000000000000002";
const OWNER = "64c0000000000000000000a1";
const MATE = "64c0000000000000000000b2";
const NEWBIE = "64c0000000000000000000c3";
const LATE = "64c0000000000000000000d4";

const applicationModel = vi.hoisted(() => ({
  find: vi.fn(),
  findOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  updateOne: vi.fn(),
  updateMany: vi.fn(),
}));
// Team is constructed (`new Team(...)`) when an owner leaves, and used statically everywhere else.
const teamModel = vi.hoisted(() => {
  const saved: unknown[] = [];
  const Team = vi.fn(function (this: Record<string, unknown>, data: Record<string, unknown>) {
    Object.assign(this, data, { save: vi.fn(async () => saved.push(data)) });
  }) as unknown as Record<string, ReturnType<typeof vi.fn>> & { saved: unknown[] };
  Object.assign(Team, { findById: vi.fn(), findOne: vi.fn(), updateOne: vi.fn(), findByIdAndDelete: vi.fn(), exists: vi.fn(), saved });
  return Team;
});

vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: { findById: createFindByIdMock() } }));
vi.mock("@/repository/models/application", () => ({ default: applicationModel }));
vi.mock("@/repository/models/team", () => ({ default: teamModel }));

import * as addMember from "@/app/api/(group)/teams/add-member/route";
import * as removeMember from "@/app/api/(group)/teams/remove-member/route";
import { adminCookie, buildRequest } from "@/test/http";

const post = async (handler: (req: never) => Promise<Response>, url: string, body: unknown) =>
  handler(buildRequest(url, { method: "POST", cookie: await adminCookie({ isSuperAdmin: true }), body }) as never);

const TARGET = { _id: TEAM_ID, teamName: "Target", members: [{ userId: OWNER }] };
const OLD_TEAM = () => ({ _id: OLD_TEAM_ID, teamName: "Old", teamOwner: MATE, members: [{ userId: MATE }, { userId: NEWBIE }], save: vi.fn() });

beforeEach(() => {
  vi.clearAllMocks();
  teamModel.saved.length = 0;
  teamModel.findById.mockImplementation(async (id: string) => (id === TEAM_ID ? TARGET : null));
  teamModel.findOne.mockResolvedValue(null);
  teamModel.updateOne.mockResolvedValue({ modifiedCount: 1 });
  teamModel.exists.mockResolvedValue({ _id: TEAM_ID });
  applicationModel.findOne.mockResolvedValue({ _id: NEWBIE, email: "new@test.dev", status: "Submitted", teamId: "" });
  applicationModel.findOneAndUpdate.mockResolvedValue({ _id: NEWBIE });
  applicationModel.updateOne.mockResolvedValue({});
  applicationModel.updateMany.mockResolvedValue({});
  mockStatuses({ [MATE]: "Submitted", [LATE]: "Admitted" });
});

/** The applications' statuses, for the owner hand-over's eligibility query. */
function mockStatuses(statuses: Record<string, string>) {
  applicationModel.find.mockImplementation((filter: { _id: { $in: string[] }; status: { $in: string[] } }) => ({
    select: () => ({
      lean: async () => filter._id.$in.filter((id) => filter.status.$in.includes(statuses[id])).map((_id) => ({ _id })),
    }),
  }));
}

describe("POST /api/teams/add-member", () => {
  const add = (body: Record<string, unknown> = {}) =>
    post(addMember.POST, "/api/teams/add-member", { teamId: TEAM_ID, userEmail: "new@test.dev", ...body });

  it("claims the applicant, then joins only while the team has room", async () => {
    expect((await add()).status).toBe(200);
    expect(applicationModel.findOneAndUpdate).toHaveBeenCalledWith({ _id: NEWBIE, teamId: { $in: ["", null] } }, { $set: { teamId: TEAM_ID } });
    expect(teamModel.updateOne).toHaveBeenCalledWith(
      { _id: TEAM_ID, "members.3": { $exists: false }, "members.userId": { $ne: NEWBIE } },
      { $push: { members: { userId: NEWBIE, isAdmitted: true } } },
    );
  });

  it("asks for confirmation before moving someone out of another team, changing nothing", async () => {
    teamModel.findOne.mockResolvedValue(OLD_TEAM());

    const res = await add();
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error).toEqual({ requiresConfirmation: true, currentTeamName: "Old" });
    expect(applicationModel.updateOne).not.toHaveBeenCalled();
    expect(teamModel.updateOne).not.toHaveBeenCalled();
  });

  it("once confirmed, takes them out of their old team, then adds them", async () => {
    const oldTeam = OLD_TEAM();
    teamModel.findOne.mockResolvedValue(oldTeam);
    teamModel.findById.mockImplementation(async (id: string) => (id === TEAM_ID ? TARGET : id === OLD_TEAM_ID ? oldTeam : null));
    applicationModel.findOne.mockResolvedValue({ _id: NEWBIE, email: "new@test.dev", status: "Submitted", teamId: OLD_TEAM_ID });

    expect((await add({ moveFromCurrentTeam: true })).status).toBe(200);
    expect(oldTeam.members).toEqual([{ userId: MATE }]);
    expect(oldTeam.save).toHaveBeenCalled();
    expect(applicationModel.updateOne).toHaveBeenCalledWith({ _id: NEWBIE, teamId: OLD_TEAM_ID }, { $set: { teamId: "" } });
    expect(teamModel.updateOne).toHaveBeenCalledWith(expect.objectContaining({ _id: TEAM_ID }), expect.anything());
  });

  it("clears a link to a team that no longer exists without asking", async () => {
    applicationModel.findOne.mockResolvedValue({ _id: NEWBIE, email: "new@test.dev", status: "Submitted", teamId: OLD_TEAM_ID });

    expect((await add()).status).toBe(200);
    expect(applicationModel.updateOne).toHaveBeenCalledWith({ _id: NEWBIE, teamId: OLD_TEAM_ID }, { $set: { teamId: "" } });
  });

  it("gives the applicant back when the team filled up meanwhile", async () => {
    teamModel.updateOne.mockResolvedValue({ modifiedCount: 0 });
    expect((await add()).status).toBe(400);
    expect(applicationModel.updateOne).toHaveBeenCalledWith({ _id: NEWBIE, teamId: TEAM_ID }, { $set: { teamId: "" } });
  });

  it("refuses an applicant who hasn't submitted", async () => {
    applicationModel.findOne.mockResolvedValue({ _id: NEWBIE, email: "new@test.dev", status: "Incomplete" });
    expect((await add()).status).toBe(400);
    expect(applicationModel.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe("POST /api/teams/remove-member", () => {
  const removeOwner = (members: { userId: string; isAdmitted: boolean }[]) => {
    teamModel.findById.mockResolvedValue({ _id: TEAM_ID, teamName: "T", teamCode: "abc123", teamOwner: OWNER, members, save: vi.fn() });
    return post(removeMember.POST, "/api/teams/remove-member", { teamId: TEAM_ID, userId: OWNER });
  };

  it("when the owner leaves, recreates the team under the first admitted teammate and repoints the members", async () => {
    const res = await removeOwner([
      { userId: OWNER, isAdmitted: true },
      { userId: MATE, isAdmitted: true },
      { userId: LATE, isAdmitted: true },
    ]);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toMatchObject({ action: "owner_changed", newTeamId: MATE, newOwner: MATE });
    expect(teamModel.findByIdAndDelete).toHaveBeenCalledWith(TEAM_ID);
    expect(teamModel.saved).toEqual([
      {
        _id: MATE,
        teamName: "T",
        teamCode: "abc123",
        members: [{ userId: MATE, isAdmitted: true }, { userId: LATE, isAdmitted: true }],
        teamOwner: MATE,
      },
    ]);
    expect(applicationModel.updateMany).toHaveBeenCalledWith({ _id: { $in: [MATE, LATE] }, teamId: TEAM_ID }, { $set: { teamId: MATE } });
    expect(applicationModel.updateOne).toHaveBeenCalledWith({ _id: OWNER, teamId: TEAM_ID }, { $set: { teamId: "" } });
  });

  it("skips a pending join request and a refused teammate when picking the new owner", async () => {
    mockStatuses({ [MATE]: "Refused", [NEWBIE]: "Submitted", [LATE]: "Admitted" });
    const body = await (
      await removeOwner([
        { userId: OWNER, isAdmitted: true },
        { userId: MATE, isAdmitted: true },
        { userId: NEWBIE, isAdmitted: false },
        { userId: LATE, isAdmitted: true },
      ])
    ).json();

    expect(body.data).toMatchObject({ action: "owner_changed", newOwner: LATE });
  });

  it("deletes the team and unlinks everyone when no teammate can take it over", async () => {
    mockStatuses({ [MATE]: "Refused", [NEWBIE]: "Submitted" });
    const body = await (
      await removeOwner([
        { userId: OWNER, isAdmitted: true },
        { userId: MATE, isAdmitted: true },
        { userId: NEWBIE, isAdmitted: false },
      ])
    ).json();

    expect(body.data.action).toBe("team_deleted");
    expect(teamModel.findByIdAndDelete).toHaveBeenCalledWith(TEAM_ID);
    expect(teamModel.saved).toEqual([]);
    expect(applicationModel.updateMany).toHaveBeenCalledWith({ _id: { $in: [MATE, NEWBIE] }, teamId: TEAM_ID }, { $set: { teamId: "" } });
  });

  it("deletes the team when its last member is removed", async () => {
    const body = await (await removeOwner([{ userId: OWNER, isAdmitted: true }])).json();

    expect(body.data.action).toBe("team_deleted");
    expect(teamModel.findByIdAndDelete).toHaveBeenCalledWith(TEAM_ID);
  });

  it("answers 400 for someone the team doesn't list, and 404 for a missing team", async () => {
    expect((await post(removeMember.POST, "/api/teams/remove-member", { teamId: TEAM_ID, userId: NEWBIE })).status).toBe(400);
    teamModel.exists.mockResolvedValue(null);
    expect((await post(removeMember.POST, "/api/teams/remove-member", { teamId: TEAM_ID, userId: OWNER })).status).toBe(404);
  });
});
