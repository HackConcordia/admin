"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type AutoAssignStats = {
  unassignedCount: number;
  reviewerCount: number;
  /** Unassigned applications of teams with no reviewer yet, and individuals: spread across reviewers. */
  toBalance?: number;
  /** Team members that go to the reviewer who already has their team. */
  toTeamReviewer?: number;
  /** Of those, how many another reviewer holds now. */
  movedToTeamReviewer?: number;
  /** Of toTeamReviewer, the travel reimbursement askers and their teams, who go to the president. */
  toTravelReviewer?: number;
} | null;

type AutoAssignDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stats: AutoAssignStats;
  onConfirm: () => void;
  autoAssigning: boolean;
};

export function AutoAssignDialog({ open, onOpenChange, stats, onConfirm, autoAssigning }: AutoAssignDialogProps) {
  const unassigned = stats?.unassignedCount ?? 0;
  const toBalance = stats?.toBalance ?? 0;
  const toTeamReviewer = stats?.toTeamReviewer ?? 0;
  const toPresident = stats?.toTravelReviewer ?? 0;
  const moved = stats?.movedToTeamReviewer ?? 0;
  const reviewers = stats?.reviewerCount ?? 0;
  const estimatedPerReviewer = reviewers > 0 ? Math.ceil(toBalance / reviewers) : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Auto Assign Applications</DialogTitle>
          <DialogDescription>
            Automatically distribute unassigned applications to reviewers while keeping teams together.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {stats ? (
            <div className="bg-muted rounded-md p-4 text-sm">
              <div className="mb-2 font-medium">Assignment Preview:</div>
              <ul className="text-muted-foreground space-y-1">
                <li>Unassigned applications: {unassigned}</li>
                <li>Available reviewers: {reviewers}</li>
                <li>Estimated per reviewer: ~{estimatedPerReviewer}</li>
                {toPresident > 0 && <li>Travel reimbursement applicants and their teams, to the president: {toPresident}</li>}
                {toTeamReviewer - toPresident > 0 && <li>Joining their team&apos;s existing reviewer: {toTeamReviewer - toPresident}</li>}
              </ul>
              <div className="text-muted-foreground mt-3 text-xs">
                Note: Team members will be assigned together to the same reviewer.
              </div>
              {moved > 0 && (
                <div className="mt-3 text-xs font-medium text-amber-600 dark:text-amber-400">
                  {moved} undecided application{moved === 1 ? "" : "s"} will move from another reviewer to the reviewer who
                  already has their team.
                </div>
              )}
            </div>
          ) : (
            <div className="text-muted-foreground text-sm">Loading statistics...</div>
          )}
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={onConfirm} disabled={autoAssigning || !stats || toBalance + toTeamReviewer === 0}>
            {autoAssigning ? "Assigning..." : "Auto Assign"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
