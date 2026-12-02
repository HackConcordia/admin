import type { DailyApplicantCount } from "@/lib/conuhacks/daily-applicants";

export interface IStats {
  /** False for a regular reviewer: the T-shirt and dietary counts are zeroed, so the page hides those charts. */
  sensitiveVisible: boolean;
  totalApplicants: number;
  statusCounts: {
    Unverified: number;
    Submitted: number;
    Incomplete: number;
    Waitlisted: number;
    Admitted: number;
    Refused: number;
    Confirmed: number;
    Declined: number;
    "Checked-in": number;
  };
  /** Applications created since midnight today, Montreal time. */
  newApplicantsToday: number;
  /** Applications created yesterday (midnight to midnight), Montreal time. */
  newApplicantsYesterday: number;
  /** newApplicantsToday - newApplicantsYesterday. */
  applicantsChange: number;
  /** Sum of dailyApplicants: today plus the 6 calendar days before it. */
  weeklyApplicants: number;
  /** The last 7 Montreal calendar days, oldest first, ending today. */
  dailyApplicants: DailyApplicantCount[];
  topUniversities: {
    university: string;
    count: number;
  }[];
  tshirtCounts: {
    S: number;
    M: number;
    L: number;
    XL: number;
  };
  totalTeams: number;
  dietaryRestrictionsData: {
    restriction: string;
    count: number;
  }[];
  starredApplicantsCount: number;
  validApplicantsCount: number;
  starredPercentage: number;
  unassignedApplications: number;
}
