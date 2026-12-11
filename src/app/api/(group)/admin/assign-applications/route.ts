import type { NextRequest } from "next/server";

import connectMongoDB from "@/repository/mongoose";
import { sendErrorResponse, sendSuccessResponse } from "@/repository/response";
import Admin from "@/repository/models/admin";
import Application from "@/repository/models/application";
import { isTravelReviewer, TRAVEL_REVIEWER_EMAIL } from "@/lib/conuhacks/travel-decision";
import { requireAdmin } from "@/lib/require-admin";

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

/**
 * POST: a super admin gives the selected applications, and every teammate of theirs, to one admin.
 * Each application leaves whichever other admin's list held it. A few bulk queries, whatever the
 * selection size, and nothing is written until every selected application is found. A travel
 * reimbursement applicant, and so their whole team, may only go to the president.
 */
export const POST = async (req: NextRequest) => {
  try {
    const auth = await requireAdmin(req, { superAdmin: true });
    if (!auth.ok) return auth.response;

    const body: unknown = await req.json().catch(() => null);
    const { selectedAdminEmail, selectedApplicants } = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
    if (
      typeof selectedAdminEmail !== "string" ||
      !Array.isArray(selectedApplicants) ||
      selectedApplicants.length === 0 ||
      !selectedApplicants.every((id) => typeof id === "string" && OBJECT_ID.test(id))
    ) {
      return sendErrorResponse("An admin email and a list of application ids are required", null, 400);
    }

    await connectMongoDB();

    const admin = await Admin.findOne({ email: selectedAdminEmail }).select("_id").lean();
    if (!admin) {
      return sendErrorResponse("Admin not found", null, 404);
    }

    const selectedIds = [...new Set(selectedApplicants as string[])];
    type Row = { _id: unknown; teamId?: string; travelReimbursement?: boolean | null };
    const selected = await Application.find({ _id: { $in: selectedIds } }).select("_id teamId travelReimbursement").lean<Row[]>();
    if (selected.length !== selectedIds.length) {
      return sendErrorResponse("Applicant not found", null, 404);
    }

    // Teammates come from the applications' own teamId, so a stale team member list can't add a missing id.
    const teamIds = [...new Set(selected.map((app) => app.teamId).filter((id): id is string => Boolean(id)))];
    const teammates =
      teamIds.length > 0 ? await Application.find({ teamId: { $in: teamIds } }).select("_id travelReimbursement").lean<Row[]>() : [];
    const ids = [...new Set([...selectedIds, ...teammates.map((app) => String(app._id))])];

    if ([...selected, ...teammates].some((app) => app.travelReimbursement === true) && !isTravelReviewer(selectedAdminEmail)) {
      return sendErrorResponse(
        `Travel reimbursement applicants, and their teams, can only be assigned to the president (${TRAVEL_REVIEWER_EMAIL})`,
        null,
        400
      );
    }

    await Admin.updateMany({ email: { $ne: selectedAdminEmail } }, { $pull: { assignedApplications: { $in: ids } } });
    await Promise.all([
      Application.updateMany({ _id: { $in: ids } }, { $set: { processedBy: selectedAdminEmail } }),
      Admin.updateOne({ email: selectedAdminEmail }, { $addToSet: { assignedApplications: { $each: ids } } }),
    ]);

    return sendSuccessResponse(
      "Applications successfully assigned",
      { totalAssigned: ids.length, teamMembersAdded: ids.length - selectedIds.length },
      200
    );
  } catch (error) {
    console.error("Failed to assign applications:", error instanceof Error ? error.name : "unknown error");
    return sendErrorResponse("Failed to assign applications", null, 500);
  }
};
