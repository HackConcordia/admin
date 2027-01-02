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

type Candidate = {
  _id: string;
  firstName: string;
  lastName: string;
  status: string;
  travelReimbursement?: boolean;
  travelDraft?: number;
  admissionEmailState?: string;
};

async function isPresident(id: string) {
  const admin = await Admin.findById(id).select("email").lean<{ email: string }>();
  return isTravelReviewer(admin?.email);
}

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;
  if (!(await isPresident(auth.admin.adminId))) return sendErrorResponse("Only the president can manage starred admissions", null, 403);
  const applications = await Application.find({
    $or: [
      { status: "Submitted", isStarred: true },
      { status: "Admitted", admissionEmailState: { $in: ["failed", "sending"] } },
    ],
  })
    .select("firstName lastName status travelReimbursement travelDraft admissionEmailState")
    .lean<Candidate[]>();

  const items = applications.map((app) => {
    const item = { id: String(app._id), name: [app.firstName, app.lastName].join(" ").trim() };
    if (app.status === "Admitted") {
      return { ...item, action: app.admissionEmailState === "failed" ? "retry" : "pending" };
    }
    if (app.travelReimbursement && !draftDecision(app.travelDraft)) return { ...item, action: "missing" };
    return { ...item, action: "admit", amount: app.travelReimbursement ? app.travelDraft : null };
  });
  return sendSuccessResponse("Starred admissions", { items, paused: decisionsPaused() });
}

export async function PATCH(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;
  if (!(await isPresident(auth.admin.adminId))) return sendErrorResponse("Only the president can save travel drafts", null, 403);

  const { ids, amount } = (await request.json().catch(() => null)) ?? {};
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || ids.some((id) => typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id))) {
    return sendErrorResponse("Select up to 50 applications", null, 400);
  }
  if (!draftDecision(amount)) return sendErrorResponse("Invalid travel draft", null, 400);

  const result = await Application.updateMany(
    { _id: { $in: ids }, status: "Submitted", travelReimbursement: true },
    { $set: { isStarred: true, travelDraft: amount } },
  );
  return sendSuccessResponse("Travel drafts saved", { saved: result.matchedCount });
}

// One conditional write per applicant keeps retries independent and prevents a stale preview
// from admitting someone who was unstarred or given a different travel draft.
export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;
  if (!(await isPresident(auth.admin.adminId))) return sendErrorResponse("Only the president can manage starred admissions", null, 403);
  if (decisionsPaused()) return sendErrorResponse("Decisions are paused", null, 423);
  const body = await request.json().catch(() => null);
  const { id, action, amount } = body ?? {};
  if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id) || (action !== "admit" && action !== "retry")) {
    return sendErrorResponse("Invalid request", null, 400);
  }
  const retry = action === "retry";
  const travel = !retry && amount !== null;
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

  // Preserve the original reviewer in processedBy when the president admits across assignments.
  const nonTravel = { travelReimbursement: { $ne: true } };
  const { set, unset } = travelUpdate("admit", decision);
  const application = await Application.findOneAndUpdate(
    retry
      ? { _id: id, status: "Admitted", admissionEmailState: "failed" }
      : {
          _id: id,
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
    { _id: id, status: "Admitted", admissionEmailState: "sending" },
    sent ? { $unset: { admissionEmailState: "" } } : { $set: { admissionEmailState: "failed" } },
  );
  return sendSuccessResponse("Admission recorded", { sent });
}
