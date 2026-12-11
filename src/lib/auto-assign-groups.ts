export const NOT_PROCESSED = "Not processed";

export type AssignableApplication = {
  _id: { toString(): string } | string;
  teamId?: string | null;
  processedBy?: string | null;
  travelReimbursement?: boolean | null;
};

/** Teams with at least one travel reimbursement asker: the whole team goes to the travel reviewer. */
export function travelTeamIds(members: readonly AssignableApplication[]): Set<string> {
  return new Set(members.filter((app) => app.teamId && app.travelReimbursement === true).map((app) => app.teamId as string));
}

/**
 * Application id → email of the admin whose list (`assignedApplications`) holds it. That list is
 * what a reviewer sees; `processedBy` is overwritten by whoever decides, so it can't say who has a team.
 */
export function holdersOf(admins: readonly { email: string; assignedApplications?: readonly string[] }[]): Map<string, string> {
  const holders = new Map<string, string>();
  for (const admin of admins) {
    for (const id of admin.assignedApplications ?? []) holders.set(String(id), admin.email);
  }
  return holders;
}

/**
 * The reviewer who already has each team: the owner's holder when the owner is on someone's list,
 * otherwise the admin holding most of the team. A team nobody holds is left out.
 */
export function teamReviewers(
  members: readonly AssignableApplication[],
  teamOwners: ReadonlyMap<string, string>,
  holders: ReadonlyMap<string, string>,
): Map<string, string> {
  const tallies = new Map<string, Map<string, number>>();
  const ownerReviewers = new Map<string, string>();

  for (const app of members) {
    const id = app._id.toString();
    const reviewer = holders.get(id);
    if (!app.teamId || !reviewer) continue;
    if (teamOwners.get(app.teamId) === id) ownerReviewers.set(app.teamId, reviewer);
    const tally = tallies.get(app.teamId) ?? new Map<string, number>();
    tally.set(reviewer, (tally.get(reviewer) ?? 0) + 1);
    tallies.set(app.teamId, tally);
  }

  const result = new Map<string, string>();
  for (const [teamId, tally] of tallies) {
    const mostCommon = [...tally.entries()].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
    result.set(teamId, ownerReviewers.get(teamId) ?? mostCommon);
  }
  return result;
}

export type AutoAssignPlan = {
  /** Reviewer email → undecided team members to give them, because they already have the team. */
  toTeamReviewer: Map<string, string[]>;
  /** Ids in toTeamReviewer that another admin's list holds now (to remove from that list). */
  moved: string[];
  /** Unassigned applications whose team has no reviewer yet, keyed by teamId or `individual_<id>`, to balance. */
  groups: Map<string, string[]>;
};

/**
 * Plans an auto-assign over the undecided ("Submitted") applications. A member of a team that
 * already has a reviewer (`teamReviewers`) goes to that reviewer, even when someone else holds them
 * now: a hacker who joined an assigned team follows it. Every other unassigned application (on
 * nobody's list and not processed) is grouped by team, so each team lands on one reviewer.
 */
export function planAutoAssign(
  submitted: readonly AssignableApplication[],
  reviewerByTeam: ReadonlyMap<string, string>,
  holders: ReadonlyMap<string, string>,
  /** Who gets a travel reimbursement asker without a team (teams are routed through reviewerByTeam). */
  travelReviewer?: string,
): AutoAssignPlan {
  const toTeamReviewer = new Map<string, string[]>();
  const moved: string[] = [];
  const groups = new Map<string, string[]>();

  for (const app of submitted) {
    const id = app._id.toString();
    const holder = holders.get(id);
    const teamReviewer = app.teamId
      ? reviewerByTeam.get(app.teamId)
      : app.travelReimbursement === true
        ? travelReviewer
        : undefined;

    if (teamReviewer) {
      if (holder === teamReviewer) continue;
      toTeamReviewer.set(teamReviewer, [...(toTeamReviewer.get(teamReviewer) ?? []), id]);
      if (holder) moved.push(id);
    } else if (!holder && (app.processedBy || NOT_PROCESSED) === NOT_PROCESSED) {
      const key = app.teamId || `individual_${id}`;
      groups.set(key, [...(groups.get(key) ?? []), id]);
    }
  }
  return { toTeamReviewer, moved, groups };
}
