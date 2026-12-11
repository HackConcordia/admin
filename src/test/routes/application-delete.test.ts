import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFindByIdMock } from "@/test/admin-lookup";

const applicationModel = vi.hoisted(() => ({ findById: vi.fn(), findOneAndDelete: vi.fn() }));
const teams = vi.hoisted(() => ({ removeTeamMember: vi.fn() }));

vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: { findById: createFindByIdMock() } }));
vi.mock("@/repository/models/application", () => ({ default: applicationModel }));
vi.mock("@/repository/models/checkin", () => ({ default: {} }));
vi.mock("@/utils/applicantEmails", () => ({ sendDiscordInviteEmail: vi.fn() }));
vi.mock("@/lib/teams/remove-team-member", () => teams);

import * as applicationById from "@/app/api/(group)/application/[applicationId]/route";
import { adminCookie, buildRequest, routeContext } from "@/test/http";

const APP_ID = "64c000000000000000000001";
const TEAM_ID = "64c0000000000000000000ff";

async function del() {
  return applicationById.DELETE(
    buildRequest(`/api/application/${APP_ID}`, { method: "DELETE", cookie: await adminCookie({ isSuperAdmin: true }) }),
    routeContext({ applicationId: APP_ID }),
  );
}

const found = (doc: unknown) => ({ select: () => ({ lean: async () => doc }) });

beforeEach(() => {
  vi.clearAllMocks();
  applicationModel.findOneAndDelete.mockResolvedValue({ _id: APP_ID });
  teams.removeTeamMember.mockResolvedValue({ action: "member_removed", teamId: TEAM_ID });
});

describe("DELETE /api/application/[applicationId]", () => {
  it("deletes an applicant with no team without touching any team", async () => {
    applicationModel.findById.mockReturnValue(found({ teamId: "" }));
    expect((await del()).status).toBe(200);
    expect(teams.removeTeamMember).not.toHaveBeenCalled();
  });

  it("takes an applicant out of their team first, then deletes them", async () => {
    applicationModel.findById.mockReturnValue(found({ teamId: TEAM_ID }));

    expect((await del()).status).toBe(200);
    expect(teams.removeTeamMember).toHaveBeenCalledWith(TEAM_ID, APP_ID);
    expect(applicationModel.findOneAndDelete).toHaveBeenCalledWith({ _id: APP_ID, teamId: { $in: ["", null] } });
    expect(teams.removeTeamMember.mock.invocationCallOrder[0]).toBeLessThan(applicationModel.findOneAndDelete.mock.invocationCallOrder[0]);
  });

  it("answers 409 if they joined a team between the removal and the delete", async () => {
    applicationModel.findById.mockReturnValue(found({ teamId: "" }));
    applicationModel.findOneAndDelete.mockResolvedValue(null);
    expect((await del()).status).toBe(409);
  });

  it("answers 404 when the application doesn't exist", async () => {
    applicationModel.findById.mockReturnValue(found(null));
    expect((await del()).status).toBe(404);
    expect(applicationModel.findOneAndDelete).not.toHaveBeenCalled();
  });
});
