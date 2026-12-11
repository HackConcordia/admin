import { describe, expect, it } from "vitest";

import { holdersOf, planAutoAssign, teamReviewers, travelTeamIds } from "@/lib/auto-assign-groups";

describe("holdersOf", () => {
  it("maps each listed application to the admin holding it", () => {
    const holders = holdersOf([
      { email: "a@x.dev", assignedApplications: ["1", "2"] },
      { email: "b@x.dev", assignedApplications: ["3"] },
      { email: "c@x.dev" },
    ]);
    expect(holders).toEqual(new Map([["1", "a@x.dev"], ["2", "a@x.dev"], ["3", "b@x.dev"]]));
  });
});

describe("teamReviewers", () => {
  it("prefers the owner's holder over the majority", () => {
    const members = [{ _id: "owner", teamId: "t1" }, { _id: "m1", teamId: "t1" }, { _id: "m2", teamId: "t1" }];
    const holders = new Map([["owner", "a@x.dev"], ["m1", "b@x.dev"], ["m2", "b@x.dev"]]);
    expect(teamReviewers(members, new Map([["t1", "owner"]]), holders).get("t1")).toBe("a@x.dev");
  });

  it("falls back to the admin holding most of the team when nobody holds the owner", () => {
    const members = [{ _id: "owner", teamId: "t1" }, { _id: "m1", teamId: "t1" }, { _id: "m2", teamId: "t1" }];
    const holders = new Map([["m1", "b@x.dev"], ["m2", "b@x.dev"]]);
    expect(teamReviewers(members, new Map([["t1", "owner"]]), holders).get("t1")).toBe("b@x.dev");
  });

  it("ignores who decided (processedBy): only the lists count", () => {
    const members = [{ _id: "owner", teamId: "t1", processedBy: "decider@x.dev" }];
    expect(teamReviewers(members, new Map([["t1", "owner"]]), new Map([["owner", "a@x.dev"]])).get("t1")).toBe("a@x.dev");
    expect(teamReviewers(members, new Map([["t1", "owner"]]), new Map()).has("t1")).toBe(false);
  });
});

describe("planAutoAssign", () => {
  it("sends an unassigned joiner to their team's reviewer, and moves one another admin holds", () => {
    const plan = planAutoAssign(
      [
        { _id: "owner", teamId: "t1" },
        { _id: "joiner", teamId: "t1", processedBy: "Not processed" },
        { _id: "solo-then-joined", teamId: "t1", processedBy: "b@x.dev" },
      ],
      new Map([["t1", "a@x.dev"]]),
      new Map([["owner", "a@x.dev"], ["solo-then-joined", "b@x.dev"]]),
    );
    expect(plan.toTeamReviewer).toEqual(new Map([["a@x.dev", ["joiner", "solo-then-joined"]]]));
    expect(plan.moved).toEqual(["solo-then-joined"]);
    expect(plan.groups.size).toBe(0);
  });

  it("groups new teams and individuals, and leaves applications someone already holds alone", () => {
    const plan = planAutoAssign(
      [
        { _id: "n1", teamId: "t2", processedBy: "Not processed" },
        { _id: "n2", teamId: "t2" },
        { _id: "s1", teamId: "" },
        { _id: "s2" },
      ],
      new Map(),
      new Map([["s2", "b@x.dev"]]),
    );
    expect(plan.groups).toEqual(new Map([["t2", ["n1", "n2"]], ["individual_s1", ["s1"]]]));
    expect(plan.toTeamReviewer.size).toBe(0);
    expect(plan.moved).toEqual([]);
  });

  it("sends a travel asker without a team to the travel reviewer, moving them off another list", () => {
    const plan = planAutoAssign(
      [{ _id: "t", travelReimbursement: true }, { _id: "u", travelReimbursement: true }, { _id: "n" }],
      new Map(),
      new Map([["u", "b@x.dev"]]),
      "p@x.dev",
    );
    expect(plan.toTeamReviewer).toEqual(new Map([["p@x.dev", ["t", "u"]]]));
    expect(plan.moved).toEqual(["u"]);
    expect(plan.groups).toEqual(new Map([["individual_n", ["n"]]]));
  });
});

describe("travelTeamIds", () => {
  it("names every team with at least one travel asker", () => {
    expect(
      travelTeamIds([
        { _id: "1", teamId: "t1", travelReimbursement: true },
        { _id: "2", teamId: "t1" },
        { _id: "3", teamId: "t2", travelReimbursement: false },
        { _id: "4", travelReimbursement: true },
      ]),
    ).toEqual(new Set(["t1"]));
  });
});
