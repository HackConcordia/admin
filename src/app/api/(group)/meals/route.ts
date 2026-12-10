import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import Meal from "@/repository/models/meal";
import connectMongoDB from "@/repository/mongoose";
import { escapeRegex } from "@/lib/conuhacks/application-query";
import { requireAdmin } from "@/lib/require-admin";

const MAX_PAGE_SIZE = 100;

/** A positive whole number from the query string, or `fallback`. */
function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** GET: one page of meal records, searchable by name or email. Ticking a meal is PATCH /api/users/meals/[userId]. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    await connectMongoDB();

    const { searchParams } = new URL(req.url);
    const page = positiveInt(searchParams.get("page"), 1);
    const pageSize = Math.min(positiveInt(searchParams.get("pageSize"), 10), MAX_PAGE_SIZE);
    const search = searchParams.get("search") || "";

    // Escaped: the search box is plain text, so "(" or "+" must match literally, not break the query.
    const pattern = escapeRegex(search);
    const matchQuery = search ? { $or: [{ name: { $regex: pattern, $options: "i" } }, { email: { $regex: pattern, $options: "i" } }] } : {};

    const totalRecords = await Meal.countDocuments(matchQuery);
    const meals = await Meal.find(matchQuery)
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean();

    return NextResponse.json(
      { data: meals, pagination: { page, pageSize, totalRecords, totalPages: Math.ceil(totalRecords / pageSize) } },
      { status: 200 },
    );
  } catch (error) {
    console.error("Error fetching meals:", error instanceof Error ? error.name : "unknown error");
    return NextResponse.json({ message: "Failed to fetch meals" }, { status: 500 });
  }
}
