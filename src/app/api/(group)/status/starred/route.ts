import { getEmailEventConfig } from "@/config/event";
import { travelUpdate } from "@/lib/conuhacks/decision-update";
import { draftDecision, isTravelReviewer } from "@/lib/conuhacks/travel-decision";
import { requireAdmin } from "@/lib/require-admin";
import { decisionsPaused } from "@/lib/status";
import Admin from "@/repository/models/admin";
import Application from "@/repository/models/application";
import { sendErrorResponse, sendSuccessResponse } from "@/repository/response";
import { sendDecisionEmail } from "@/utils/applicantEmails";
import { assertEmailSettings } from "@/utils/sendEmail";

export const dynamic = "force-dynamic";

type Reviewer = { email: string; assignedApplications: string[] };
type Candidate = {
  _id: string;
  firstName: string;
  lastName: string;
  status: string;
  travelReimbursement?: boolean;
  travelDraft?: number;
  admissionEmailState?: string;
};

async function reviewer(id: string) {
  return Admin.findById(id).select("email assignedApplications").lean<Reviewer>();
}

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;
  const admin = await reviewer(auth.admin.adminId);
  if (!admin) return sendErrorResponse("Reviewer not found", null, 403);
  const president = isTravelReviewer(admin.email);
  const applications = await Application.find({
    _id: { $in: admin.assignedApplications ?? [] },
    processedBy: admin.email,
    $or: [
      { status: "Submitted", isStarred: true },
      { status: "Admitted", admissionEmailState: { $in: ["failed", "sending"] } },
    ],
  })
    .select("firstName lastName status travelReimbursement travelDraft admissionEmailState")
    .lean<Candidate[]>();

  const items = applications.map((app) => {
    const item = { id: String(app._id), name: [app.firstName, app.lastName].join(" ").trim() };
    if (app.travelReimbursement && !president) return { ...item, action: "restricted" };
    if (app.status === "Admitted") {
      return { ...item, action: app.admissionEmailState === "failed" ? "retry" : "pending" };
    }
    if (app.travelReimbursement && !draftDecision(app.travelDraft)) return { ...item, action: "missing" };
    return { ...item, action: "admit", amount: app.travelReimbursement ? app.travelDraft : null };
  });
  return sendSuccessResponse("Starred admissions", { items, president, paused: decisionsPaused() });
}

// One conditional write per applicant keeps retries independent and prevents a stale preview
// from admitting someone who was unstarred, reassigned or given a different travel draft.
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;
  if (decisionsPaused()) return sendErrorResponse("Decisions are paused", null, 423);
  const body = await request.json().catch(() => null);
  const { id, action, amount } = body ?? {};
  if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id) || (action !== "admit" && action !== "retry")) {
    return sendErrorResponse("Invalid request", null, 400);
  }
  const admin = await reviewer(auth.admin.adminId);
  if (!admin?.assignedApplications?.includes(id)) return sendErrorResponse("Not assigned to you", null, 403);
  const president = isTravelReviewer(admin.email);
  const retry = action === "retry";
  const travel = !retry && amount !== null;
  if (travel && !president) return sendErrorResponse("Only the president can decide travel", null, 403);
  const decision = travel ? draftDecision(amount) : null;
  if (travel && !decision) return sendErrorResponse("Invalid draft", null, 400);

  let config;
  try {
    config = getEmailEventConfig();
    assertEmailSettings();
    if (!process.env.SENDGRID_API_KEY?.trim()) throw new Error("Email delivery disabled");
  } catch {
    return sendErrorResponse("Configure email delivery before admitting applicants.", null, 503);
  }

  const scope = { _id: id, processedBy: admin.email };
  const nonTravel = { travelReimbursement: { $ne: true } };
  const { set, unset } = travelUpdate("admit", decision);
  const application = await Application.findOneAndUpdate(
    retry
      ? { ...scope, status: "Admitted", admissionEmailState: "failed", ...(president ? {} : nonTravel) }
      : {
          ...scope,
          status: "Submitted",
          isStarred: true,
          ...(travel ? { travelReimbursement: true, travelDraft: amount } : nonTravel),
        },
    retry
      ? { $set: { admissionEmailState: "sending" } }
      : {
          $set: { ...set, status: "Admitted", processedAt: new Date(), admissionEmailState: "sending" },
          $unset: { ...unset, travelDraft: "" },
        },
    { new: true },
  );
  if (!application) return sendErrorResponse("Application changed. Review it again.", null, 409);

  // A retry uses the final approved amount, never a new choice supplied by the browser.
  const finalDecision = application.travelReimbursement
    ? draftDecision(application.isTravelReimbursementApproved === false ? 0 : application.travelReimbursementAmount)
    : null;
  let sent = false;
  try {
    if (!application.travelReimbursement || finalDecision) {
      sent = await sendDecisionEmail("Admitted", application, config, finalDecision ?? undefined);
    }
  } catch {
    console.error("Failed to send an admission email");
  }
  await Application.updateOne(
    { ...scope, status: "Admitted", admissionEmailState: "sending" },
    sent ? { $unset: { admissionEmailState: "" } } : { $set: { admissionEmailState: "failed" } },
  );
  return sendSuccessResponse("Admission recorded", { sent });
}
