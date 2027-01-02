"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { TravelReimbursementDialog } from "@/components/ui/travel-reimbursement-dialog";

type StarProps = {
  application: {
    _id: string;
    firstName?: string;
    lastName?: string;
    status: string;
    isStarred?: boolean;
    travelReimbursement?: boolean | null;
    canDecideTravel?: boolean;
    quebecResident?: boolean;
    travelDraft?: number;
  };
  onChange?: (starred: boolean, amount?: number) => void;
};

export function ApplicationStar({ application: app, onChange }: StarProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const locked = app.travelReimbursement && !app.canDecideTravel;
  const draft = app.travelReimbursement && app.status === "Submitted" && !locked;
  const label = locked
    ? "Only the president can star travel requests"
    : app.isStarred
      ? "Remove star and draft"
      : "Star application";

  async function save(isStarred: boolean, travelDraft?: number) {
    setSaving(true);
    try {
      const response = await fetch(`/api/application/${app._id}/star`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isStarred, travelDraft }),
      });
      if (!response.ok) throw new Error((await response.json()).message);
      onChange?.(isStarred, travelDraft);
      if (travelDraft !== undefined) toast.success("Draft saved. No email sent.");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save star");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        title={label}
        aria-label={label}
        aria-pressed={!!app.isStarred}
        disabled={saving || !!locked}
        onClick={() => (draft && !app.isStarred ? setOpen(true) : save(!app.isStarred))}
      >
        <Star className={app.isStarred ? "fill-yellow-400 text-yellow-400" : "text-muted-foreground"} />
      </Button>
      {draft && app.isStarred && (
        <Button variant="outline" size="sm" disabled={saving} onClick={() => setOpen(true)}>
          {app.travelDraft === undefined
            ? "Set draft"
            : app.travelDraft === 0
              ? "Draft: none"
              : `Draft: $${app.travelDraft}`}
        </Button>
      )}
      {draft && (
        <TravelReimbursementDialog
          draft
          open={open}
          onOpenChange={setOpen}
          initialAmount={app.travelDraft}
          candidateName={[app.firstName, app.lastName].join(" ")}
          quebecResident={app.quebecResident}
          onSubmit={(choice) => save(true, choice.approved ? choice.amount : 0)}
        />
      )}
    </div>
  );
}
