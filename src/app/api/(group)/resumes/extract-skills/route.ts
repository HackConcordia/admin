import type { NextRequest } from "next/server";

import mongoose from "mongoose";
import type { GridFSBucket } from "mongodb";

import { SkillExtractionError, extractSkillTags } from "@/lib/conuhacks/skill-extraction";
import { getGridFSBucket } from "@/lib/gridfs";
import { requireAdmin } from "@/lib/require-admin";
import { CHECKED_IN_STATUSES } from "@/lib/status";
import Application from "@/repository/models/application";
import connectMongoDB from "@/repository/mongoose";
import { sendErrorResponse, sendSuccessResponse } from "@/repository/response";

/** Seconds Vercel lets one request run. One request handles one small batch, so this is plenty. */
export const maxDuration = 60;

const BATCH_SIZE = 5;

const AUDIENCES: Record<string, readonly string[]> = {
  // The statuses the HackerTracker shows to sponsors.
  sponsors: ["Admitted", "Confirmed", ...CHECKED_IN_STATUSES],
  all: ["Submitted", "Admitted", "Waitlisted", "Confirmed", ...CHECKED_IN_STATUSES],
};

type ResumeRow = {
  _id: mongoose.Types.ObjectId;
  firstName?: string;
  lastName?: string;
  resume?: { id?: string };
  skillTagsExtractedAt?: Date | null;
};
type Outcome = { ok: true } | { ok: false; error: SkillExtractionError };

/**
 * Applications with a stored resume, and the ones still to scan: never scanned, or the resume was
 * replaced after the last scan. So pressing the button again only costs the new resumes.
 */
async function findResumes(bucket: GridFSBucket, statuses: readonly string[]) {
  const applications = await Application.find({
    status: { $in: [...statuses] },
    "resume.id": { $exists: true, $nin: [null, ""] },
  })
    .select("firstName lastName resume.id skillTagsExtractedAt")
    .sort({ _id: 1 })
    .lean<ResumeRow[]>()
    .exec();

  const ids = applications.flatMap((app) =>
    mongoose.Types.ObjectId.isValid(app.resume?.id ?? "") ? [new mongoose.Types.ObjectId(app.resume!.id)] : [],
  );
  const files = await bucket.find({ _id: { $in: ids } }).project<{ _id: unknown; uploadDate: Date }>({ uploadDate: 1 }).toArray();
  const uploadedAt = new Map(files.map((file) => [String(file._id), file.uploadDate]));

  const stored = applications.filter((app) => uploadedAt.has(String(app.resume?.id)));
  const pending = stored.filter((app) => {
    const uploaded = uploadedAt.get(String(app.resume?.id))!;
    return !app.skillTagsExtractedAt || uploaded > app.skillTagsExtractedAt;
  });
  return { total: stored.length, pending };
}

async function readFile(bucket: GridFSBucket, id: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of bucket.openDownloadStream(new mongoose.Types.ObjectId(id))) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function scanResume(bucket: GridFSBucket, app: ResumeRow): Promise<Outcome> {
  // Taken before reading the file: a resume replaced during the scan is scanned again next time.
  const startedAt = new Date();
  try {
    const tags = await extractSkillTags(await readFile(bucket, app.resume!.id!));
    // $addToSet: tags a reviewer added by hand are kept, and nothing is duplicated.
    await Application.updateOne(
      { _id: app._id },
      { $addToSet: { skillTags: { $each: tags } }, $set: { skillTagsExtractedAt: startedAt } },
    );
    return { ok: true };
  } catch (error) {
    if (error instanceof SkillExtractionError) return { ok: false, error };
    console.error("Error scanning a resume:", error instanceof Error ? error.name : "unknown error");
    return { ok: false, error: new SkillExtractionError("resume", "The resume could not be read or saved") };
  }
}

/** GET ?audience=sponsors|all: how many resumes there are, and how many still need a scan. */
export const GET = async (req: NextRequest) => {
  const auth = await requireAdmin(req, { superAdmin: true });
  if (!auth.ok) return auth.response;

  const audience = new URL(req.url).searchParams.get("audience") ?? "sponsors";
  if (!Object.hasOwn(AUDIENCES, audience)) return sendErrorResponse("Invalid audience", null, 400);

  try {
    await connectMongoDB();
    const { total, pending } = await findResumes(getGridFSBucket(), AUDIENCES[audience]);
    return sendSuccessResponse("Resume scan status", { total, pending: pending.length }, 200);
  } catch (error) {
    console.error("Error counting resumes to scan:", error instanceof Error ? error.name : "unknown error");
    return sendErrorResponse("Failed to load the resume scan status", null, 500);
  }
};

/**
 * POST { audience, after? }: scans the next few resumes. The dialog calls it again with the returned
 * `after` until `remaining` is 0. `after` is the last application handled, so a resume that failed is
 * not tried twice in one run (the next run picks it up again).
 */
export const POST = async (req: NextRequest) => {
  const auth = await requireAdmin(req, { superAdmin: true });
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => null)) as { audience?: unknown; after?: unknown } | null;
  const audience = body?.audience;
  if (typeof audience !== "string" || !Object.hasOwn(AUDIENCES, audience)) return sendErrorResponse("Invalid audience", null, 400);
  const after = body?.after ?? null;
  if (after !== null && (typeof after !== "string" || !/^[0-9a-f]{24}$/.test(after))) {
    return sendErrorResponse("Invalid cursor", null, 400);
  }

  try {
    await connectMongoDB();
    const bucket = getGridFSBucket();
    const { pending } = await findResumes(bucket, AUDIENCES[audience]);
    const queue = after === null ? pending : pending.filter((app) => String(app._id) > after);
    const batch = queue.slice(0, BATCH_SIZE);
    const outcomes = await Promise.all(batch.map((app) => scanResume(bucket, app)));

    const errors = outcomes.flatMap((outcome) => (outcome.ok ? [] : [outcome.error]));
    const configError = errors.find((error) => error.kind === "config");
    if (configError) return sendErrorResponse(configError.message, null, 503);

    const processed = outcomes.length - errors.length;
    if (errors.some((error) => error.kind === "retry")) {
      // Same cursor: the resumes that succeeded are no longer pending, the others are tried again.
      return sendSuccessResponse(
        "Gemini is busy",
        { processed, failed: [], after, remaining: queue.length - processed, retryLater: true },
        200,
      );
    }

    const failed = outcomes.flatMap((outcome, index) =>
      outcome.ok
        ? []
        : [
            {
              id: String(batch[index]._id),
              name: `${batch[index].firstName ?? ""} ${batch[index].lastName ?? ""}`.trim() || "Unknown",
              reason: outcome.error.message,
            },
          ],
    );
    return sendSuccessResponse(
      "Batch scanned",
      {
        processed,
        failed,
        after: batch.length > 0 ? String(batch[batch.length - 1]._id) : after,
        remaining: queue.length - batch.length,
        retryLater: false,
      },
      200,
    );
  } catch (error) {
    console.error("Error scanning resumes:", error instanceof Error ? error.name : "unknown error");
    return sendErrorResponse("Failed to scan resumes", null, 500);
  }
};
