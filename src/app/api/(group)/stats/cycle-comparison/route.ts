import type { NextRequest } from "next/server";

import {
  buildCycleComparison,
  countCycleByDay,
  CURRENT_CYCLE,
  type CycleApplication,
  type CycleSnapshot,
} from "@/lib/conuhacks/cycle-comparison";
import previousCycle from "@/lib/conuhacks/previous-cycle.json";
import { requireAdmin } from "@/lib/require-admin";
import Application from "@/repository/models/application";
import connectMongoDB from "@/repository/mongoose";
import { sendErrorResponse, sendSuccessResponse } from "@/repository/response";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const GET = async (req: NextRequest) => {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    await connectMongoDB();
    const applications = await Application.find({}, "status school createdAt").lean<CycleApplication[]>();

    return sendSuccessResponse(
      "Cycle comparison retrieved successfully",
      buildCycleComparison(
        previousCycle as CycleSnapshot,
        countCycleByDay(applications, CURRENT_CYCLE.start),
        CURRENT_CYCLE.start,
        CURRENT_CYCLE.name,
        new Date(),
      ),
    );
  } catch (error) {
    console.error("Failed to compute cycle comparison:", error instanceof Error ? error.name : "unknown error");
    return sendErrorResponse("Failed to retrieve cycle comparison", null, 500);
  }
};
