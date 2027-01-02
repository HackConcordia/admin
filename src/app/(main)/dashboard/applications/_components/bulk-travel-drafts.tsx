"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { TravelAmountSelect } from "@/components/ui/travel-reimbursement-dialog";

import type { ApplicationTableRow } from "./columns";

export function BulkTravelDrafts({ selected, onSaved }: { selected: ApplicationTableRow[]; onSaved: () => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState<number>();
  const [saving, setSaving] = useState(false);
  const eligible = selected.filter((app) => app.status === "Submitted" && app.travelReimbursement);
  const skipped = selected.length - eligible.length;

  async function save() {
    if (saving || amount === undefined || !eligible.length) return;
    setSaving(true);
    try {
      const response = await fetch("/api/status/starred", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: eligible.map((app) => app._id), amount }),
      });
      if (!response.ok) throw new Error();
      const { saved } = (await response.json()).data;
      if (saved === eligible.length) {
        toast.success(`Saved ${saved} travel drafts. No emails sent.`);
        onSaved();
      } else {
        toast.warning(`Saved ${saved} of ${eligible.length} drafts. Review the selection for changed applications.`);
      }
      setOpen(false);
    } catch {
      toast.error("Could not confirm the save. Check the drafts before retrying.");
    } finally {
      setSaving(false);
      router.refresh();
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (saving) return;
      if (next) setAmount(undefined);
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button variant="outline" disabled={!selected.length}>Set TR drafts ({eligible.length})</Button>
      </DialogTrigger>
      <DialogContent showCloseButton={!saving} className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Set travel reimbursement drafts</DialogTitle>
          <DialogDescription>
            {eligible.length} of {selected.length} selected on this page qualify.
            {skipped > 0 && " Only submitted applications requesting travel reimbursement are included."}
          </DialogDescription>
        </DialogHeader>
        {eligible.length > 0 && (
          <>
            <p className="text-sm">
              Saving stars the applicants below and replaces their drafts with the same amount per person.
              No one will be admitted or emailed.
            </p>
            {eligible.some((app) => app.quebecResident) && (
              <p role="alert" className="rounded-md border border-amber-500 p-2 text-sm">
                Travel reimbursement is normally for applicants outside Quebec. Check the flagged names before saving.
              </p>
            )}
            <ul className="max-h-48 divide-y overflow-y-auto rounded-md border text-sm">
              {eligible.map((app) => (
                <li key={app._id} className="flex justify-between gap-2 p-2">
                  <span className="break-all">
                    {[app.firstName, app.lastName].join(" ").trim() || app.email}
                    {app.quebecResident && <strong> (Quebec)</strong>}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {app.travelDraft === undefined ? "No draft" : app.travelDraft === 0 ? "Draft: none" : `Draft: $${app.travelDraft}`}
                  </span>
                </li>
              ))}
            </ul>
            <TravelAmountSelect value={amount} onChange={setAmount} disabled={saving} />
          </>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={saving || !eligible.length || amount === undefined} onClick={save}>
            {saving ? "Saving…" : `Save drafts and star (${eligible.length})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
