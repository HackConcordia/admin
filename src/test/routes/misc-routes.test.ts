import { vi } from "vitest";

import { createFindByIdMock } from "@/test/admin-lookup";

vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: { findById: createFindByIdMock() } }));
vi.mock("@/repository/models/application", () => ({ default: {} }));
vi.mock("@/repository/models/meal", () => ({ default: {} }));
vi.mock("@/repository/models/team", () => ({ default: {} }));

import * as meals from "@/app/api/(group)/meals/route";
import * as resumeExport from "@/app/api/(group)/resumes/export/route";
import * as advanced from "@/app/api/(group)/stats/advanced/route";
import * as stats from "@/app/api/(group)/stats/route";
import { runGuardCases } from "@/test/guard-cases";

runGuardCases([
  { name: "GET /api/stats", handler: stats.GET, method: "GET", url: "/api/stats", level: "any" },
  { name: "GET /api/stats/advanced", handler: advanced.GET, method: "GET", url: "/api/stats/advanced", level: "any" },
  { name: "GET /api/meals", handler: meals.GET, method: "GET", url: "/api/meals", level: "any" },
  { name: "GET /api/resumes/export", handler: resumeExport.GET, method: "GET", url: "/api/resumes/export", level: "super" },
]);
