import { TEAM_ELIGIBLE_STATUSES } from "@/lib/status";
import Application from "@/repository/models/application";
import Team from "@/repository/models/team";

interface Member {
  userId: string;
  isAdmitted: boolean;
}

export type RemoveTeamMemberResult =
  /** No team document under that id, or it doesn't list the applicant: only their stale link was cleared. */
  | { action: "not_in_team" }
  /** They were the last member, or the owner with no teammate able to take over: the team is gone. */
  | { action: "team_deleted"; deletedTeamId: string }
  /** They owned it: the team now lives under its new owner's id (a team's _id is its owner's application _id). */
  | { action: "owner_changed"; oldTeamId: string; newTeamId: string; newOwner: string }
  | { action: "member_removed"; teamId: string };

/**
 * Takes an applicant out of a team, the one way the admin does it (remove-member, deleting an
 * application, moving someone to another team), with the registration app's rules (lib/teams/leavePlan.ts):
 * the last member leaving deletes the team; the owner leaving hands it to the earliest-listed teammate
 * who was admitted to the team and whose application can still be on one, and deletes it when there
 * is none. The applicant's own teamId is always cleared, also when the team no longer exists, so a
 * stale link heals instead of blocking them.
 */
export async function removeTeamMember(teamId: string, userId: string): Promise<RemoveTeamMemberResult> {
  const clearOwnLink = () => Application.updateOne({ _id: userId, teamId }, { $set: { teamId: "" } });

  const team = await Team.findById(teamId);
  const memberIndex = team ? team.members.findIndex((member: Member) => member.userId === userId) : -1;
  if (!team || memberIndex === -1) {
    await clearOwnLink();
    return { action: "not_in_team" };
  }

  if (team.members.length === 1) {
    await Team.findByIdAndDelete(teamId);
    await clearOwnLink();
    return { action: "team_deleted", deletedTeamId: teamId };
  }

  team.members.splice(memberIndex, 1);

  if (team.teamOwner !== userId) {
    await team.save();
    await clearOwnLink();
    return { action: "member_removed", teamId };
  }

  // The owner leaves. A pending join request (isAdmitted false) or a refused/declined application
  // can't inherit the team.
  const members: Member[] = team.members;
  const memberIds = members.map((m) => m.userId);
  const eligible = await Application.find({
    _id: { $in: members.filter((m) => m.isAdmitted === true).map((m) => m.userId) },
    status: { $in: TEAM_ELIGIBLE_STATUSES },
  })
    .select("_id")
    .lean<{ _id: unknown }[]>();
  const eligibleIds = new Set(eligible.map((app) => String(app._id)));
  const heir = members.find((m) => m.isAdmitted === true && eligibleIds.has(m.userId));

  if (!heir) {
    await Team.findByIdAndDelete(teamId);
    await Application.updateMany({ _id: { $in: memberIds }, teamId }, { $set: { teamId: "" } });
    await clearOwnLink();
    return { action: "team_deleted", deletedTeamId: teamId };
  }

  // A team's _id is its owner's id: re-create it under the heir's id, deleting the old document first
  // so its unique name and code are free, then re-point the members still linked to the old id.
  const newOwnerId = heir.userId;
  await Team.findByIdAndDelete(teamId);
  await new Team({ _id: newOwnerId, teamName: team.teamName, teamCode: team.teamCode, members, teamOwner: newOwnerId }).save();
  await Application.updateMany({ _id: { $in: memberIds }, teamId }, { $set: { teamId: newOwnerId } });
  await clearOwnLink();
  return { action: "owner_changed", oldTeamId: teamId, newTeamId: newOwnerId, newOwner: newOwnerId };
}
