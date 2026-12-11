import type { NextRequest, NextResponse } from "next/server";

import Team from "@/repository/models/team";
import Application from "@/repository/models/application";
import connectMongoDB from "@/repository/mongoose";
import { sendErrorResponse, sendSuccessResponse } from "@/repository/response";
import { requireAdmin } from "@/lib/require-admin";
import { TEAM_ELIGIBLE_STATUSES } from "@/lib/status";
import { removeTeamMember } from "@/lib/teams/remove-team-member";

export const dynamic = "force-dynamic";

interface AddMemberRequest {
  teamId: string;
  userEmail: string;
  /** The admin confirmed moving someone who is in another team: they leave it first. */
  moveFromCurrentTeam?: boolean;
}

export const POST = async (req: NextRequest): Promise<NextResponse> => {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    await connectMongoDB();

    const body: AddMemberRequest = await req.json();
    const { teamId, userEmail, moveFromCurrentTeam } = body;

    if (!teamId || !userEmail) {
      return sendErrorResponse("Team ID and user email are required", {}, 400);
    }

    // Find the team
    const team = await Team.findById(teamId);
    if (!team) {
      return sendErrorResponse("Team not found", {}, 404);
    }

    // Check if team already has 4 members
    if (team.members.length >= 4) {
      return sendErrorResponse("Team already has maximum members (4)", {}, 400);
    }

    // Find the user by email
    const user = await Application.findOne({ email: userEmail.toLowerCase() });
    if (!user) {
      return sendErrorResponse("User not found with this email", {}, 404);
    }

    if (!TEAM_ELIGIBLE_STATUSES.includes(user.status)) {
      return sendErrorResponse(`This user can't join a team: their application is "${user.status}"`, {}, 400);
    }

    const userId = String(user._id);

    // Check if user is already in this team
    const isAlreadyMember = team.members.some((member: { userId: string }) => member.userId === userId);
    if (isAlreadyMember) {
      return sendErrorResponse("User is already a member of this team", {}, 400);
    }

    // In another team: ask the admin to confirm the move (409 + requiresConfirmation), then take
    // them out of it exactly like remove-member. A teamId pointing at no team is just cleared.
    const existingTeam = await Team.findOne({ "members.userId": userId });
    if (existingTeam && moveFromCurrentTeam !== true) {
      return sendErrorResponse(
        `This user is already in team "${existingTeam.teamName}"`,
        { requiresConfirmation: true, currentTeamName: existingTeam.teamName },
        409,
      );
    }
    const currentTeamId = existingTeam ? String(existingTeam._id) : user.teamId ? String(user.teamId) : "";
    if (currentTeamId) await removeTeamMember(currentTeamId, userId);

    // The checks above give clear messages; these two conditional writes make them hold under
    // concurrency. Claim the applicant first, the way the registration app does, so a join there at
    // the same moment can't put them in two teams.
    const claimed = await Application.findOneAndUpdate({ _id: userId, teamId: { $in: ["", null] } }, { $set: { teamId } });
    if (!claimed) {
      return sendErrorResponse("User is already a member of another team", {}, 400);
    }
    // Then join only while the team has room, so two adds at once can't make a fifth member.
    const joined = await Team.updateOne(
      { _id: teamId, "members.3": { $exists: false }, "members.userId": { $ne: userId } },
      { $push: { members: { userId, isAdmitted: true } } },
    );
    if (joined.modifiedCount === 0) {
      await Application.updateOne({ _id: userId, teamId }, { $set: { teamId: "" } });
      return sendErrorResponse("Team already has maximum members (4)", {}, 400);
    }

    return sendSuccessResponse(
      "Member added successfully",
      {
        teamId: team._id,
        newMember: {
          userId: userId,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
        },
      },
      200,
    );
  } catch (error) {
    return sendErrorResponse("Failed to add member to team", error, 500);
  }
};
