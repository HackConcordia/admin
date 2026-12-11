import { isValidObjectId } from "mongoose";
import type { NextRequest } from "next/server";

import connectMongoDB from "@/repository/mongoose";
import { sendErrorResponse, sendSuccessResponse } from "@/repository/response";
import Admin from "@/repository/models/admin";
import Application from "@/repository/models/application";
import Team from "@/repository/models/team";
import {
  NOT_PROCESSED,
  holdersOf,
  planAutoAssign,
  teamReviewers,
  travelTeamIds,
  type AssignableApplication,
  type AutoAssignPlan,
} from "@/lib/auto-assign-groups";
import { isTravelReviewer, TRAVEL_REVIEWER_EMAIL } from "@/lib/conuhacks/travel-decision";
import { requireAdmin } from "@/lib/require-admin";

/**
 * GET: previews an auto-assign. POST: runs it. Super admins only.
 *
 * Every team ends up with one reviewer:
 * 1. An undecided ("Submitted") member of a team that already has a reviewer (the admin whose list
 *    holds the owner, else most of the team) goes to that reviewer, including a hacker who joined
 *    after the team was assigned and one another admin's list holds now.
 * 2. Every other unassigned "Submitted" application is grouped by team (no team = its own group) and
 *    the groups, largest first, go to the regular (non-super) reviewer with the fewest this run.
 * Travel reimbursement askers come first: each, with their whole team, goes to the president
 * (TRAVEL_REVIEWER_EMAIL), moved off any other reviewer's list.
 */

type AdminRow = { email: string; isSuperAdmin?: boolean; assignedApplications?: string[] };

async function loadPlan(): Promise<{ plan: AutoAssignPlan; admins: AdminRow[]; unassignedCount: number }> {
  const submitted = await Application.find({ status: "Submitted" })
    .select("_id teamId processedBy travelReimbursement")
    .lean<AssignableApplication[]>()
    .exec();
  const teamIds = [...new Set(submitted.map((app) => app.teamId).filter((id): id is string => Boolean(id)))];

  const [members, teams, admins] = await Promise.all([
    Application.find({ teamId: { $in: teamIds } })
      .select("_id teamId travelReimbursement")
      .lean<AssignableApplication[]>()
      .exec(),
    Team.find({ _id: { $in: teamIds.filter((id) => isValidObjectId(id)) } })
      .select("_id teamOwner")
      .lean<{ _id: { toString(): string }; teamOwner?: string }[]>()
      .exec(),
    Admin.find({}).select("email isSuperAdmin assignedApplications").lean<AdminRow[]>().exec(),
  ]);

  const owners = new Map(teams.map((team) => [team._id.toString(), team.teamOwner ?? ""]));
  const holders = holdersOf(admins);
  const reviewerByTeam = new Map([
    ...teamReviewers(members, owners, holders),
    ...[...travelTeamIds(members)].map((teamId) => [teamId, TRAVEL_REVIEWER_EMAIL] as const),
  ]);
  const unassignedCount = submitted.filter((app) => (app.processedBy || NOT_PROCESSED) === NOT_PROCESSED).length;
  return { plan: planAutoAssign(submitted, reviewerByTeam, holders, TRAVEL_REVIEWER_EMAIL), admins, unassignedCount };
}

const countIds = (groups: Map<string, string[]>) => [...groups.values()].reduce((sum, ids) => sum + ids.length, 0);

export const GET = async (req: NextRequest) => {
  try {
    const auth = await requireAdmin(req, { superAdmin: true });
    if (!auth.ok) return auth.response;

    await connectMongoDB();
    const { plan, admins, unassignedCount } = await loadPlan();

    return sendSuccessResponse(
      "Auto-assign statistics retrieved",
      {
        unassignedCount,
        reviewerCount: admins.filter((admin) => !admin.isSuperAdmin).length,
        toBalance: countIds(plan.groups),
        toTeamReviewer: countIds(plan.toTeamReviewer),
        movedToTeamReviewer: plan.moved.length,
        toTravelReviewer: plan.toTeamReviewer.get(TRAVEL_REVIEWER_EMAIL)?.length ?? 0,
      },
      200
    );
  } catch (error) {
    console.error("Error fetching auto-assign statistics:", error);
    return sendErrorResponse("Failed to fetch auto-assign statistics", error, 500);
  }
};

export const POST = async (req: NextRequest) => {
  try {
    const auth = await requireAdmin(req, { superAdmin: true });
    if (!auth.ok) return auth.response;

    await connectMongoDB();
    const { plan, admins } = await loadPlan();

    // Start from the team members this run already routes, so balancing accounts for them.
    const assignments = new Map<string, string[]>(plan.toTeamReviewer);
    const reviewers = admins.filter((admin) => !admin.isSuperAdmin).map((admin) => admin.email);

    if (plan.toTeamReviewer.has(TRAVEL_REVIEWER_EMAIL) && !admins.some((admin) => isTravelReviewer(admin.email))) {
      return sendErrorResponse(`Travel reimbursement applicants go to ${TRAVEL_REVIEWER_EMAIL}, which has no admin account.`, null, 400);
    }
    if (plan.groups.size > 0 && reviewers.length === 0) {
      return sendErrorResponse("No reviewers available. Cannot auto-assign applications.", null, 400);
    }

    let teamsAssigned = 0;
    const sortedGroups = [...plan.groups.entries()].sort((a, b) => b[1].length - a[1].length);
    for (const [key, ids] of sortedGroups) {
      const reviewer = reviewers.reduce((best, email) =>
        (assignments.get(email)?.length ?? 0) < (assignments.get(best)?.length ?? 0) ? email : best
      );
      assignments.set(reviewer, [...(assignments.get(reviewer) ?? []), ...ids]);
      if (!key.startsWith("individual_")) teamsAssigned += 1;
    }

    // Take moved applications off whoever holds them before giving them to the team's reviewer.
    if (plan.moved.length > 0) {
      await Admin.updateMany({}, { $pull: { assignedApplications: { $in: plan.moved } } });
    }
    await Promise.all(
      [...assignments.entries()].flatMap(([email, ids]) => [
        Application.updateMany({ _id: { $in: ids } }, { $set: { processedBy: email } }),
        Admin.updateOne({ email }, { $addToSet: { assignedApplications: { $each: ids } } }),
      ])
    );

    const reviewerStats = [...assignments.entries()].map(([reviewer, ids]) => ({ reviewer, newAssignments: ids.length }));
    const totalAssigned = reviewerStats.reduce((sum, stat) => sum + stat.newAssignments, 0);
    const teamNote =
      countIds(plan.toTeamReviewer) > 0
        ? ` ${countIds(plan.toTeamReviewer)} went to the reviewer who already has their team (${plan.moved.length} moved from another reviewer).`
        : "";

    return sendSuccessResponse(
      totalAssigned > 0 ? `Applications successfully auto-assigned.${teamNote}` : "No unassigned applications found",
      {
        totalAssigned,
        reviewerStats,
        teamsAssigned,
        toTeamReviewer: countIds(plan.toTeamReviewer),
        movedToTeamReviewer: plan.moved.length,
      },
      200
    );
  } catch (error) {
    console.error("Error in auto-assign:", error);
    return sendErrorResponse("Failed to auto-assign applications", error, 500);
  }
};
