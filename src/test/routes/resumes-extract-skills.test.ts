import { Readable } from "stream";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFindByIdMock } from "@/test/admin-lookup";

const applicationModel = vi.hoisted(() => ({ find: vi.fn(), updateOne: vi.fn() }));
const bucket = vi.hoisted(() => ({ find: vi.fn(), openDownloadStream: vi.fn() }));

vi.mock("@/repository/mongoose", () => ({ default: vi.fn() }));
vi.mock("@/repository/models/admin", () => ({ default: { findById: createFindByIdMock() } }));
vi.mock("@/repository/models/application", () => ({ default: applicationModel }));
vi.mock("@/lib/gridfs", () => ({ getGridFSBucket: () => bucket }));

import * as route from "@/app/api/(group)/resumes/extract-skills/route";
import { runGuardCases } from "@/test/guard-cases";
import { adminCookie, buildRequest } from "@/test/http";

const URL_PATH = "/api/resumes/extract-skills";
const id = (n: number) => `64c0000000000000000000${String(n).padStart(2, "0")}`;
const UPLOADED = new Date("2027-01-10T00:00:00Z");

function store(apps: { n: number; extractedAt?: Date }[]) {
  const rows = apps.map(({ n, extractedAt }) => ({
    _id: id(n), firstName: "Hacker", lastName: String(n), resume: { id: id(n) }, skillTagsExtractedAt: extractedAt,
  }));
  applicationModel.find.mockReturnValue({ select: () => ({ sort: () => ({ lean: () => ({ exec: async () => rows }) }) }) });
  bucket.find.mockReturnValue({ project: () => ({ toArray: async () => rows.map((row) => ({ _id: row._id, uploadDate: UPLOADED })) }) });
}

const gemini = (skills: string[]) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ skills }) }] } }] }));

const post = async (body: unknown) =>
  route.POST(buildRequest(URL_PATH, { method: "POST", cookie: await adminCookie({ isSuperAdmin: true }), body }));

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  applicationModel.updateOne.mockResolvedValue({});
  bucket.openDownloadStream.mockImplementation(() => Readable.from([Buffer.from("%PDF-1.7")]));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

runGuardCases([
  { name: `GET ${URL_PATH}`, handler: route.GET, method: "GET", url: URL_PATH, level: "super" },
  { name: `POST ${URL_PATH}`, handler: route.POST, method: "POST", url: URL_PATH, level: "super" },
]);

describe("GET /api/resumes/extract-skills", () => {
  it("counts new and replaced resumes as pending, and skips scanned ones", async () => {
    store([{ n: 1 }, { n: 2, extractedAt: new Date("2027-01-09") }, { n: 3, extractedAt: new Date("2027-01-11") }]);
    const res = await route.GET(buildRequest(URL_PATH, { cookie: await adminCookie({ isSuperAdmin: true }) }));
    expect((await res.json()).data).toEqual({ total: 3, pending: 2 });
  });
});

describe("POST /api/resumes/extract-skills", () => {
  it("sends the PDF to Gemini and adds only tags of the allowed list", async () => {
    store([{ n: 1 }]);
    fetchMock.mockResolvedValue(gemini(["React", "React", "Python", "Best Candidate Ever"]));
    const res = await post({ audience: "sponsors" });
    expect((await res.json()).data).toEqual({ processed: 1, failed: [], after: id(1), remaining: 0, retryLater: false });

    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.contents[0].parts[0].inlineData).toEqual({
      mimeType: "application/pdf", data: Buffer.from("%PDF-1.7").toString("base64"),
    });
    const [filter, update] = applicationModel.updateOne.mock.calls[0];
    expect(filter).toEqual({ _id: id(1) });
    expect(update.$addToSet).toEqual({ skillTags: { $each: ["React", "Python"] } });
    expect(update.$set.skillTagsExtractedAt).toBeInstanceOf(Date);
  });

  it("works in batches of 5 and continues after the cursor", async () => {
    store([1, 2, 3, 4, 5, 6, 7].map((n) => ({ n })));
    fetchMock.mockImplementation(async () => gemini(["Go"]));
    expect((await (await post({ audience: "all" })).json()).data).toMatchObject({ processed: 5, after: id(5), remaining: 2 });
    expect((await (await post({ audience: "all", after: id(5) })).json()).data).toMatchObject({ processed: 2, after: id(7), remaining: 0 });
  });

  it("reports an unreadable resume by name and moves on", async () => {
    store([{ n: 1 }, { n: 2 }]);
    fetchMock.mockResolvedValueOnce(new Response("The document has no pages.", { status: 400 })).mockResolvedValueOnce(gemini([]));
    const { data } = await (await post({ audience: "sponsors" })).json();
    expect(data).toMatchObject({ processed: 1, after: id(2), remaining: 0 });
    expect(data.failed).toEqual([{ id: id(1), name: "Hacker 1", reason: "Gemini could not read this PDF (400)" }]);
  });

  it("keeps the cursor when Gemini is rate limited, so nobody is skipped", async () => {
    store([{ n: 1 }, { n: 2 }]);
    fetchMock.mockResolvedValueOnce(gemini(["Go"])).mockResolvedValueOnce(new Response("", { status: 429 }));
    expect((await (await post({ audience: "sponsors" })).json()).data).toEqual({
      processed: 1, failed: [], after: null, remaining: 1, retryLater: true,
    });
  });

  it("stops with a clear message when the key is missing or refused", async () => {
    store([{ n: 1 }]);
    fetchMock.mockResolvedValue(new Response("API key not valid.", { status: 400 }));
    expect((await post({ audience: "sponsors" })).status).toBe(503);
    vi.stubEnv("GEMINI_API_KEY", "");
    const res = await post({ audience: "sponsors" });
    expect(res.status).toBe(503);
    expect((await res.json()).message).toBe("GEMINI_API_KEY is not set");
    expect(applicationModel.updateOne).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ audience: "toString" }], [{ audience: "all", after: "nope" }]])("rejects %j", async (body) => {
    expect((await post(body)).status).toBe(400);
  });
});
