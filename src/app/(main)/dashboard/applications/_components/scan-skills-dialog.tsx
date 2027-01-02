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
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

const ENDPOINT = "/api/resumes/extract-skills";
const RETRY_DELAY_MS = 20_000;
const MAX_RETRIES_IN_A_ROW = 5;

const AUDIENCES = [
  { value: "sponsors", label: "Participants sponsors can see (admitted, confirmed, checked-in)" },
  { value: "all", label: "All submitted applicants" },
];

type Status = { total: number; pending: number };
type FailedResume = { id: string; name: string; reason: string };
type Batch = { processed: number; failed: FailedResume[]; after: string | null; remaining: number; retryLater: boolean };

type ScanSkillsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const json = await response.json().catch(() => null);
  if (!response.ok) throw new Error(json?.message ?? "Something went wrong");
  return json.data as T;
}

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export function ScanSkillsDialog({ open, onOpenChange }: ScanSkillsDialogProps) {
  const [audience, setAudience] = React.useState("sponsors");
  const [status, setStatus] = React.useState<Status | null>(null);
  const [running, setRunning] = React.useState(false);
  const [scanned, setScanned] = React.useState(0);
  const [failed, setFailed] = React.useState<FailedResume[]>([]);
  const [message, setMessage] = React.useState<string | null>(null);
  const stopRequested = React.useRef(false);

  const loadStatus = React.useCallback(async (selected: string) => {
    try {
      return await request<Status>(`${ENDPOINT}?audience=${selected}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Failed to load the resume scan status");
      return null;
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setStatus(null);
    setScanned(0);
    setFailed([]);
    setMessage(null);
    loadStatus(audience).then((loaded) => {
      if (!cancelled) setStatus(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [open, audience, loadStatus]);

  // Stop the loop when the admin leaves the page.
  React.useEffect(
    () => () => {
      stopRequested.current = true;
    },
    [],
  );

  async function runBatches() {
    let after: string | null = null;
    let retries = 0;
    while (!stopRequested.current) {
      const batch: Batch = await request<Batch>(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audience, after }),
      });
      setScanned((count) => count + batch.processed);
      setFailed((list) => [...list, ...batch.failed]);
      after = batch.after;
      if (batch.remaining === 0) return "Done. The tags are now in the HackerTracker.";

      if (!batch.retryLater) {
        retries = 0;
        setMessage(null);
        continue;
      }
      retries = batch.processed > 0 ? 1 : retries + 1;
      if (retries > MAX_RETRIES_IN_A_ROW) return "Gemini's limit is reached. Everything scanned so far is saved; try again later.";
      setMessage("Gemini is busy, waiting 20 seconds...");
      await wait(RETRY_DELAY_MS);
    }
    return "Stopped. Everything scanned so far is saved.";
  }

  async function handleStart() {
    stopRequested.current = false;
    setRunning(true);
    setScanned(0);
    setFailed([]);
    setMessage(null);
    try {
      const latest = await loadStatus(audience);
      if (!latest) return;
      setStatus(latest);
      setMessage(await runBatches());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Failed to scan resumes");
    } finally {
      setRunning(false);
    }
  }

  const pending = status?.pending ?? 0;
  const handled = scanned + failed.length;

  return (
    <Dialog open={open} onOpenChange={(next) => !running && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Scan resumes for skills</DialogTitle>
          <DialogDescription>
            Gemini reads each resume and adds skill tags. Sponsors can filter by them in the HackerTracker.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <RadioGroup value={audience} onValueChange={setAudience} disabled={running}>
            {AUDIENCES.map((option) => (
              <div key={option.value} className="flex items-center space-x-2">
                <RadioGroupItem value={option.value} id={`scan-${option.value}`} />
                <Label htmlFor={`scan-${option.value}`} className="cursor-pointer font-normal">
                  {option.label}
                </Label>
              </div>
            ))}
          </RadioGroup>
          {status && (
            <p className="text-sm">
              {status.total} resumes, {Math.max(0, pending - scanned)} still to scan.
            </p>
          )}
          {handled > 0 && <Progress value={pending > 0 ? Math.min(100, (handled / pending) * 100) : 100} />}
          {running && <p className="text-muted-foreground text-xs">Keep this page open until it finishes.</p>}
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
          {failed.length > 0 && (
            <div className="max-h-40 overflow-y-auto text-xs">
              <p className="font-medium">{failed.length} could not be scanned:</p>
              <ul className="text-muted-foreground">
                {failed.map((item) => (
                  <li key={item.id}>
                    {item.name}: {item.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <DialogFooter>
          {running ? (
            <Button
              variant="secondary"
              onClick={() => {
                stopRequested.current = true;
                setMessage("Stopping after this batch...");
              }}
            >
              Stop
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          )}
          <Button onClick={handleStart} disabled={running || pending - scanned <= 0}>
            {running ? "Scanning..." : "Start scan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
