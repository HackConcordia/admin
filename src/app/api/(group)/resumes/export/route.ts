import type { NextRequest } from "next/server";

import mongoose from "mongoose";
import { GridFSBucket } from "mongodb";
import archiver from "archiver";
import { Readable } from "stream";

import { sendErrorResponse } from "@/repository/response";
import connectMongoDB from "@/repository/mongoose";
import Application from "@/repository/models/application";
import { requireAdmin } from "@/lib/require-admin";
import { CHECKED_IN_STATUSES } from "@/lib/status";

const STATUS_QUERIES: Record<string, Record<string, unknown>> = {
  all: { status: { $in: ["Submitted", "Admitted", "Waitlisted", "Confirmed", ...CHECKED_IN_STATUSES] } },
  admitted: { status: "Admitted" },
  confirmed: { status: "Confirmed" },
};

type ResumeRow = { _id: unknown; firstName?: string; lastName?: string; resume?: { id?: string } };

const safeName = (value: string | undefined) => value?.replace(/[^a-zA-Z0-9]/g, "_") || "Unknown";

/**
 * GET: a ZIP of the resumes of every application with the chosen status. Streamed, never buffered:
 * Vercel caps a buffered function response at 4.5 MB, but not a streamed one, and a few thousand
 * resumes are hundreds of MB.
 */
export const GET = async (req: NextRequest) => {
  const auth = await requireAdmin(req, { superAdmin: true });
  if (!auth.ok) return auth.response;

  const statusFilter = new URL(req.url).searchParams.get("statusFilter") || "all";
  if (!Object.hasOwn(STATUS_QUERIES, statusFilter)) {
    return sendErrorResponse("Invalid status filter. Must be: all, admitted, or confirmed", {}, 400);
  }

  try {
    await connectMongoDB();

    const applications = await Application.find({
      ...STATUS_QUERIES[statusFilter],
      "resume.id": { $exists: true, $nin: [null, ""] },
    })
      .select("firstName lastName resume.id _id")
      .lean<ResumeRow[]>()
      .exec();

    if (applications.length === 0) {
      return sendErrorResponse("No resumes found for the selected filter", {}, 404);
    }
    if (!mongoose.connection.db) {
      return sendErrorResponse("Database connection is not established", {}, 500);
    }

    const bucket = new GridFSBucket(mongoose.connection.db);
    const ids = applications.flatMap((app) => (mongoose.Types.ObjectId.isValid(app.resume?.id ?? "") ? [new mongoose.Types.ObjectId(app.resume!.id)] : []));
    // One query for which files exist: a missing file would otherwise error the whole archive midway.
    const stored = new Set((await bucket.find({ _id: { $in: ids } }).project({ _id: 1 }).toArray()).map((file) => String(file._id)));
    const withFiles = applications.filter((app) => stored.has(String(app.resume?.id)));

    if (withFiles.length === 0) {
      return sendErrorResponse("No resumes found for the selected filter", {}, 404);
    }

    const archive = archiver("zip", { zlib: { level: 6 } });
    archive.on("warning", (error) => console.warn("Resume archive warning:", error.message));
    // After the headers are sent an error can only cut the download short; log it and stop.
    archive.on("error", (error) => {
      console.error("Resume archive failed:", error.message);
      archive.destroy(error);
    });

    // archiver reads the entries one at a time, so only one GridFS download is open at once.
    for (const app of withFiles) {
      const stream = bucket.openDownloadStream(new mongoose.Types.ObjectId(app.resume!.id));
      archive.append(stream, { name: `${safeName(app.firstName)}_${safeName(app.lastName)}_${String(app._id)}.pdf` });
    }
    archive.finalize().catch((error: Error) => console.error("Resume archive failed to finalize:", error.message));

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, -5);
    return new Response(Readable.toWeb(archive) as ReadableStream, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="resumes_${statusFilter}_${timestamp}.zip"`,
        "Cache-Control": "no-cache",
      },
    });
  } catch (error) {
    console.error("Error exporting resumes:", error instanceof Error ? error.message : "unknown error");
    return sendErrorResponse("Error exporting resumes", null, 500);
  }
};
