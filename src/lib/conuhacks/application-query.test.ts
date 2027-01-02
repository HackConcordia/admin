import { describe, expect, it } from "vitest";

import { buildApplicationsQuery, travelFilterClause } from "@/lib/conuhacks/application-query";
import { QUEBEC_CITIES } from "@/lib/conuhacks/quebec";

describe("travelFilterClause", () => {
  it("lists requests from outside Quebec: another country, or a Canadian city that isn't in Quebec", () => {
    expect(travelFilterClause("outside-quebec")).toEqual({
      travelReimbursement: true,
      $or: [{ country: { $ne: "CA" } }, { country: "CA", city: { $nin: [...QUEBEC_CITIES] } }],
    });
    expect(QUEBEC_CITIES).toContain("other-quebec");
  });

  it("separates 'said no' from 'not answered' (null or missing)", () => {
    expect(travelFilterClause("false")).toEqual({ travelReimbursement: false });
    expect(travelFilterClause("unanswered")).toEqual({ travelReimbursement: null });
  });

  it("ignores unknown values", () => {
    expect(travelFilterClause("everything")).toBeNull();
  });
});

describe("buildApplicationsQuery", () => {
  it("filters starred travel requests regardless of approval, within the existing status and assignment filters", () => {
    const travelReimbursement = "starred-travel";
    const requests = { isStarred: true, travelReimbursement: true };
    expect(buildApplicationsQuery({ travelReimbursement, isSuperAdmin: true })).toEqual(requests);
    expect(buildApplicationsQuery({ travelReimbursement, status: "Submitted", assignedIds: ["1"] })).toEqual({
      $and: [{ status: "Submitted" }, requests, { _id: { $in: ["1"] } }],
    });
    expect(travelFilterClause("starred")).toEqual({ isStarred: true });
    expect(travelFilterClause("true")).toEqual({ travelReimbursement: true });
  });

  it("searches email, full name, selected schools and custom schools with the same literal text", () => {
    const match = { $regex: "St\\. Mary", $options: "i" };
    expect(buildApplicationsQuery({ search: " St. Mary " }).$or).toEqual(
      expect.arrayContaining([
        { email: match },
        { school: match },
        { schoolOther: match },
        { $expr: { $regexMatch: { input: { $concat: ["$firstName", " ", "$lastName"] }, regex: match.$regex, options: "i" } } },
      ]),
    );
  });

  it("keeps the search when the outside-Quebec filter is also on (both used to write $or)", () => {
    const query = buildApplicationsQuery({ search: "ada", travelReimbursement: "outside-quebec" });
    expect(query.$and).toHaveLength(2);
    expect(JSON.stringify(query)).toContain("ada");
    expect(JSON.stringify(query)).toContain("$nin");
  });

  it("ignores the approved-travel filter unless the caller is a super admin", () => {
    const reviewer = buildApplicationsQuery({ travelReimbursement: "approved", assignedIds: ["1"], isSuperAdmin: false });
    expect(JSON.stringify(reviewer)).not.toContain("isTravelReimbursementApproved");
    expect(reviewer).toEqual({ _id: { $in: ["1"] } });
    expect(JSON.stringify(buildApplicationsQuery({ travelReimbursement: "approved" }))).not.toContain("isTravelReimbursementApproved");
    expect(buildApplicationsQuery({ travelReimbursement: "approved", isSuperAdmin: true })).toEqual({ isTravelReimbursementApproved: true });
  });

  it("escapes regex characters in the search", () => {
    expect(JSON.stringify(buildApplicationsQuery({ search: "a.b(" }))).toContain("a\\\\.b\\\\(");
  });

  it("returns a single clause unwrapped, and nothing for no filters", () => {
    expect(buildApplicationsQuery({ status: "Submitted" })).toEqual({ status: "Submitted" });
    expect(buildApplicationsQuery({})).toEqual({});
  });

  it("matches both checked-in spellings, the reviewer and the assigned ids together", () => {
    expect(buildApplicationsQuery({ status: "Checked-in", assignedTo: "a@x.dev", assignedIds: ["1"] })).toEqual({
      $and: [
        { status: { $in: ["Checked-in", "CheckedIn"] } },
        { processedBy: { $in: ["a@x.dev"] } },
        { _id: { $in: ["1"] } },
      ],
    });
  });
});
