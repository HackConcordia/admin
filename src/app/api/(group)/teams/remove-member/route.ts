import type { NextRequest } from "next/server";
import { sendErrorResponse, sendSuccessResponse } from "@/repository/response";
import { requireAdmin } from "@/lib/require-admin";
import { removeTeamMember } from "@/lib/teams/remove-team-member";
import connectMongoDB from "@/repository/mongoose";
import Team from "@/repository/models/team";

export const dynamic = "force-dynamic";

const MESSAGES = {
  team_deleted: "Member removed, and the team deleted: nobody left could own it",
  owner_changed: "Member removed and new team owner assigned",
  member_removed: "Member removed successfully",
} as const;

// POST to remove a member from a team - only super admins can perform this action
export const POST = async (req: NextRequest) => {
  try {
    const auth = await requireAdmin(req, { superAdmin: true });
    if (!auth.ok) return auth.response;

    const body = await req.json();
    const { teamId, userId } = body;

    if (!teamId) {
      return sendErrorResponse("Team ID is required", null, 400);
    }

    if (!userId) {
      return sendErrorResponse("User ID is required", null, 400);
    }

    await connectMongoDB();

    if (!(await Team.exists({ _id: teamId }))) {
      return sendErrorResponse("Team not found", null, 404);
    }

    const result = await removeTeamMember(String(teamId), String(userId));
    if (result.action === "not_in_team") {
      return sendErrorResponse("User is not a member of this team", null, 400);
    }

    return sendSuccessResponse(MESSAGES[result.action], { ...result, removedUserId: userId }, 200);
  } catch (error) {
    console.error("Error removing team member:", error);
    return sendErrorResponse("Failed to remove team member", error, 500);
  }
};
