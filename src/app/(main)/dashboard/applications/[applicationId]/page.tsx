import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import mongoose from "mongoose";

import { COOKIE_NAME, verifyAuthToken } from "@/lib/auth-token";
import { toApplicationDetails, type TeamData } from "@/lib/conuhacks/application-details";
import { redactSensitiveApplicantFields } from "@/lib/conuhacks/redact-applicant-fields";
import { isTravelReviewer } from "@/lib/conuhacks/travel-decision";
import { decisionsPaused } from "@/lib/status";
import { fetchIsSuperAdmin } from "@/lib/require-admin";
import Application from "@/repository/models/application";
import Team from "@/repository/models/team";
import connectMongoDB from "@/repository/mongoose";

import ApplicationView from "./view";

export const dynamic = "force-dynamic";

/**
 * Same rules as the API: super-admin status comes from the database, not the JWT claim
 * (src/lib/require-admin.ts), and only the president decides travel applicants (status route).
 */
async function getViewerSSR(): Promise<{ isSuperAdmin: boolean; canDecideTravel: boolean }> {
  try {
    const token = (await cookies()).get(COOKIE_NAME)?.value;
    if (!token) return { isSuperAdmin: false, canDecideTravel: false };
    const payload = await verifyAuthToken(token);
    if (!payload) return { isSuperAdmin: false, canDecideTravel: false };
    const isSuperAdmin = await fetchIsSuperAdmin(payload.adminId);
    return { isSuperAdmin: isSuperAdmin === true, canDecideTravel: isSuperAdmin !== null && isTravelReviewer(payload.email) };
  } catch {
    return { isSuperAdmin: false, canDecideTravel: false };
  }
}

async function getTeamData(teamId: string): Promise<TeamData> {
  if (!teamId || !mongoose.Types.ObjectId.isValid(teamId)) return null;
  try {
    const team = await Team.findById(teamId).select("teamName members").lean<{ teamName?: string; members?: { userId: string }[] }>().exec();
    if (!team) return null;

    const memberIds = (team.members ?? []).map((member) => member.userId);
    const members = await Application.find({ _id: { $in: memberIds } }).select("_id firstName lastName email").lean().exec();

    return {
      teamId,
      teamName: team.teamName ?? "",
      members: (members as Record<string, unknown>[]).map((member) => ({
        userId: String(member._id),
        firstName: String(member.firstName ?? ""),
        lastName: String(member.lastName ?? ""),
        email: String(member.email ?? ""),
      })),
    };
  } catch (error) {
    console.error("Failed to fetch team data:", error instanceof Error ? error.message : "unknown error");
    return null;
  }
}

export default async function Page({ params }: { params: Promise<{ applicationId: string }> }) {
  const { applicationId } = await params;
  if (!applicationId || !mongoose.Types.ObjectId.isValid(applicationId)) return notFound();

  await connectMongoDB();
  const doc = await Application.findById(applicationId).select("+travelDraft").lean<Record<string, unknown>>();
  if (!doc) return notFound();

  const rawDetails = toApplicationDetails(doc);
  const [teamData, { isSuperAdmin, canDecideTravel }] = await Promise.all([getTeamData(rawDetails.teamId ?? ""), getViewerSSR()]);
  // Never send shirtSize/dietaryRestrictions/gender/pronouns etc. to a non-super admin's browser,
  // even though the view also hides them: server-side redaction is what actually keeps them out
  // of the page's initial HTML/RSC payload, not just out of the rendered UI.
  const application = redactSensitiveApplicantFields(rawDetails, isSuperAdmin);

  if (canDecideTravel && typeof doc.travelDraft === "number") application.travelDraft = doc.travelDraft;

  return (
    <ApplicationView
      application={application}
      teamData={teamData}
      isSuperAdmin={isSuperAdmin}
      canDecideTravel={canDecideTravel}
      decisionsPaused={decisionsPaused()}
    />
  );
}
