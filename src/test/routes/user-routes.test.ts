import { vi } from "vitest";

import { createFindByIdMock } from "@/test/admin-lookup";

vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: { findById: createFindByIdMock() } }));
vi.mock("@/repository/models/application", () => ({ default: {} }));
vi.mock("@/repository/models/meal", () => ({ default: {} }));

import * as userMeals from "@/app/api/(group)/users/meals/[userId]/route";
import * as userResume from "@/app/api/(group)/users/resume/[userId]/route";
import { runGuardCases } from "@/test/guard-cases";

const ID = "64c000000000000000000001";

runGuardCases([
  { name: "PATCH /api/users/meals/[userId]", handler: userMeals.PATCH, method: "PATCH", url: `/api/users/meals/${ID}`, level: "any", params: { userId: ID } },
  { name: "GET /api/users/resume/[userId]", handler: userResume.GET, method: "GET", url: `/api/users/resume/${ID}`, level: "any", params: { userId: ID } },
]);
