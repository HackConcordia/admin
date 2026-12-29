"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Star } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Item = {
  id: string;
  name: string;
  action: "admit" | "retry" | "missing" | "restricted" | "pending";
  amount?: number | null;
};
type Preview = { items: Item[]; president: boolean; paused: boolean };

const endpoint = "/api/status/starred";
function description(item: Item) {
  switch (item.action) {
    case "missing":
      return "Skipped - Set draft";
    case "restricted":
      return "Skipped - President only";
    case "pending":
      return "Check email delivery";
    case "retry":
      return "Email failed";
    case "admit":
      return item.amount == null ? "Standard" : item.amount === 0 ? "No reimbursement" : `$${item.amount} CAD`;
  }
}

export function StarredAdmissions() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const items = preview?.items ?? [];
  const ready = items.filter((item) => item.action === "admit");
  const failed = items.filter((item) => item.action === "retry");
  const skipped = items.filter((item) => item.action === "missing" || item.action === "restricted");
  const travel = ready.filter((item) => item.amount != null);
  const funded = travel.filter((item) => item.amount);
  const total = funded.reduce((sum, item) => sum + (item.amount ?? 0), 0);

  async function load() {
    setPreview(undefined);
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      if (!response.ok) throw new Error();
      setPreview((await response.json()).data);
    } catch {
      setError("Could not load admissions. Close and reopen to refresh.");
    }
  }

  async function run(queue: Item[]) {
    if (running || !queue.length) return;
    setRunning(true);
    setError("");
    const retry = queue[0].action === "retry";
    let completed = 0;
    let changed = 0;
    let unsent = 0;
    let stop = false;
    const report = () =>
      setMessage(
        `${completed} of ${queue.length} ${retry ? "emails retried" : "admitted"} - ${changed} changed and skipped - ${unsent} emails failed`,
      );
    report();
    // Limit concurrent sends. An interrupted run can be resumed from a fresh preview.
    for (let i = 0; i < queue.length && !stop; i += 3) {
      await Promise.all(
        queue.slice(i, i + 3).map(async ({ id, action, amount }) => {
          try {
            const response = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id, action, amount }),
            });
            if (response.status === 409 || response.status === 403) {
              changed++;
            } else {
              const body = await response.json();
              if (!response.ok) throw new Error(body.message);
              completed++;
              if (!body.data.sent) unsent++;
            }
          } catch (cause) {
            stop = true;
            setError(cause instanceof Error ? cause.message : "Interrupted. Check the updated list.");
          }
          report();
        }),
      );
    }
    await load();
    router.refresh();
    setRunning(false);
  }

  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
          setMessage("");
          setError("");
          void load();
        }}
      >
        <Star /> Admit all starred
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!running) setOpen(next);
        }}
      >
        <DialogContent showCloseButton={!running} className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Review starred admissions</DialogTitle>
            <DialogDescription>
              All starred submissions assigned to you across all pages, regardless of filters. Confirming sends acceptance
              emails immediately. Keep this window open until processing finishes.
            </DialogDescription>
          </DialogHeader>
          {message && (
            <p role="status" className="text-sm font-medium">
              {message}
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          {!preview && !error && <p>Loading applications...</p>}
          {preview && (
            <>
              {preview.paused && (
                <p className="text-sm font-medium">Decisions are paused. You can still review and save drafts.</p>
              )}
              <div className="bg-muted space-y-1 rounded-lg p-4 text-sm tabular-nums">
                <p className="font-semibold">
                  {ready.length} ready to admit - {skipped.length} skipped
                </p>
                {preview.president && (
                  <>
                    <p>
                      {ready.length - travel.length} standard - {funded.length} with reimbursement -{" "}
                      {travel.length - funded.length} travel requests declined
                    </p>
                    <p>
                      Total reimbursement <strong>${total.toLocaleString()} CAD</strong>
                    </p>
                  </>
                )}
              </div>
              {items.some((item) => item.action === "pending") && (
                <p className="text-sm">
                  An email is in progress or its delivery is unknown. Check delivery before resending.
                </p>
              )}
              <ul className="max-h-60 divide-y overflow-y-auto text-sm">
                {items.map((item) => (
                  <li key={item.id} className="flex justify-between gap-3 py-2">
                    <Link className="underline" href={`/dashboard/applications/${item.id}`} target="_blank">
                      {item.name || item.id}
                    </Link>
                    <span className="text-muted-foreground shrink-0">{description(item)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={running} onClick={() => setOpen(false)}>
              Close
            </Button>
            {failed.length > 0 && (
              <Button variant="secondary" disabled={running || preview?.paused} onClick={() => run(failed)}>
                Retry {failed.length} failed emails
              </Button>
            )}
            <Button disabled={!ready.length || running || preview?.paused} onClick={() => run(ready)}>
              Admit {ready.length} and send emails
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
