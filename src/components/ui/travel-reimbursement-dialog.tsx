"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { draftDecision, TRAVEL_AMOUNT_OPTIONS, TRAVEL_CURRENCY, type TravelDecision } from "@/lib/conuhacks/travel-decision";

export function TravelAmountSelect({ value, onChange, disabled }: {
  value?: number;
  onChange: (amount: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2 py-4">
      <Label htmlFor="travel-amount">Travel reimbursement</Label>
      <Select value={value?.toString() ?? ""} onValueChange={(next) => { if (next) onChange(Number(next)); }} disabled={disabled}>
        <SelectTrigger id="travel-amount" className="w-full">
          <SelectValue placeholder="Choose an amount" />
        </SelectTrigger>
        <SelectContent>
          {TRAVEL_AMOUNT_OPTIONS.map(({ amount, example }) => (
            <SelectItem key={amount} value={String(amount)}>
              ${amount} {TRAVEL_CURRENCY} <span className="text-muted-foreground">({example})</span>
            </SelectItem>
          ))}
          <SelectItem value="0">No travel reimbursement</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

interface TravelReimbursementDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (decision: TravelDecision) => void;
  candidateName: string;
  draft?: boolean;
  initialAmount?: number;
  /** Quebec residents are flagged, not blocked: the president decides. */
  quebecResident?: boolean;
}

/** The president's admit step for a travel reimbursement applicant: one of the guideline amounts, or none. */
export function TravelReimbursementDialog({ open, onOpenChange, onSubmit, candidateName, draft = false, initialAmount, quebecResident = false }: TravelReimbursementDialogProps) {
  const [selected, setChoice] = React.useState<number>();
  const choice = selected ?? initialAmount;

  const close = (next: boolean) => {
    if (!next) setChoice(undefined);
    onOpenChange(next);
  };

  const submit = () => {
    const decision = draftDecision(choice);
    if (!decision) return;
    onSubmit(decision);
    close(false);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle>{draft ? "Travel reimbursement draft" : "Admit with travel reimbursement"}</DialogTitle>
          <DialogDescription>
            {candidateName} asked for travel reimbursement. Choose the amount per person ({TRAVEL_CURRENCY}) from the guideline.
            {draft && " Saving stars this application without admitting the applicant or sending an email."}
          </DialogDescription>
          {quebecResident && (
            <p
              role="alert"
              className="rounded-md border border-amber-500 bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200"
            >
              This applicant lives in Quebec. Travel reimbursement is normally for hackers from outside Quebec.
            </p>
          )}
        </DialogHeader>

        <TravelAmountSelect value={choice} onChange={setChoice} />

        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={choice === undefined}>
            {draft ? "Save draft and star" : "Admit"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
