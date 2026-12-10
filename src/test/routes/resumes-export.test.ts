import { Readable } from "stream";

import { describe, expect, it, vi } from "vitest";

import { createFindByIdMock } from "@/test/admin-lookup";

const ID_A = "64c0000000000000000000a1";
const ID_B = "64c0000000000000000000b2";
const ID_MISSING = "64c0000000000000000000c3";

const applicationModel = vi.hoisted(() => ({ find: vi.fn() }));
const bucket = vi.hoisted(() => ({
  find: vi.fn(),
  openDownloadStream: vi.fn(),
}));

vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: { findById: createFindByIdMock() } }));
vi.mock("@/repository/models/application", () => ({ default: applicationModel }));
vi.mock("mongodb", () => ({ GridFSBucket: vi.fn(() => bucket) }));
vi.mock("mongoose", async (importOriginal) => {
  const actual = (await importOriginal<{ default: typeof import("mongoose") }>()).default;
  return { default: { Types: actual.Types, connection: { db: {} } } };
});

import * as resumesExport from "@/app/api/(group)/resumes/export/route";
import { adminCookie, buildRequest } from "@/test/http";

describe("GET /api/resumes/export", () => {
  it("streams a ZIP of every stored resume and skips one missing from GridFS", async () => {
    applicationModel.find.mockReturnValue({
      select: () => ({
        lean: () => ({
          exec: async () => [
            { _id: ID_A, firstName: "Ada", lastName: "Lovelace", resume: { id: ID_A } },
            { _id: ID_B, firstName: "Alan", lastName: "Turing", resume: { id: ID_B } },
            { _id: ID_MISSING, firstName: "Ghost", lastName: "File", resume: { id: ID_MISSING } },
          ],
        }),
      }),
    });
    bucket.find.mockReturnValue({ project: () => ({ toArray: async () => [{ _id: ID_A }, { _id: ID_B }] }) });
    bucket.openDownloadStream.mockImplementation((id: { toString(): string }) => Readable.from([Buffer.from(`%PDF-${id.toString()}`)]));

    const res = await resumesExport.GET(
      buildRequest("/api/resumes/export?statusFilter=all", { cookie: await adminCookie({ isSuperAdmin: true }) }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-length")).toBeNull(); // streamed, not buffered
    const zip = Buffer.from(await res.arrayBuffer());
    expect(zip.subarray(0, 2).toString()).toBe("PK");
    const listing = zip.toString("latin1");
    expect(listing).toContain(`Ada_Lovelace_${ID_A}.pdf`);
    expect(listing).toContain(`Alan_Turing_${ID_B}.pdf`);
    expect(listing).not.toContain("Ghost_File");
    expect(bucket.openDownloadStream).toHaveBeenCalledTimes(2);
  });
});
