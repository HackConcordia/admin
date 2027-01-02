"use client";

import { useEffect, useState } from "react";

import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { COMPARISON_SERIES, type ComparisonPoint, type CycleComparison } from "@/lib/conuhacks/cycle-comparison";

/** Year-over-year cumulative applications, the four charts of HackConcordia/graph_creator. */
export function CycleComparisonCharts() {
  const [comparison, setComparison] = useState<CycleComparison | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/stats/cycle-comparison")
      .then((response) => response.json())
      .then((body) => {
        if (body.status === "success") setComparison(body.data);
        else setError(body.message || "Failed to load the year-over-year comparison");
      })
      .catch(() => setError("Failed to connect to the server"));
  }, []);

  if (error) {
    return (
      <Card>
        <CardContent className="text-muted-foreground py-6 text-center text-sm">{error}</CardContent>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      {COMPARISON_SERIES.map(({ key, title }) =>
        comparison ? (
          <ComparisonCard
            key={key}
            title={title}
            points={comparison.series[key]}
            previousName={comparison.previousName}
            currentName={comparison.currentName}
          />
        ) : (
          <Skeleton key={key} className="h-[340px]" />
        ),
      )}
    </div>
  );
}

function ComparisonCard({
  title,
  points,
  previousName,
  currentName,
}: {
  title: string;
  points: ComparisonPoint[];
  previousName: string;
  currentName: string;
}) {
  const config = {
    previous: { label: previousName, color: "#6c757d" },
    current: { label: currentName, color: "#0d6efd" },
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{title}</CardTitle>
        <TodaySummary points={points} previousName={previousName} currentName={currentName} />
      </CardHeader>
      <CardContent>
        <ChartContainer config={config} className="aspect-auto h-[260px] w-full">
          <LineChart data={points} margin={{ left: 4, right: 12 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
            <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => v.toLocaleString()} />
            <ChartTooltip
              content={({ active, payload }) =>
                active && payload?.[0] ? (
                  <ComparisonTooltip
                    point={payload[0].payload as ComparisonPoint}
                    previousName={previousName}
                    currentName={currentName}
                  />
                ) : null
              }
            />
            <ChartLegend content={<ChartLegendContent />} />
            <Line
              dataKey="previous"
              type="monotone"
              stroke="var(--color-previous)"
              strokeWidth={2}
              strokeDasharray="6 5"
              strokeLinecap="round"
              dot={false}
            />
            <Line
              dataKey="current"
              type="monotone"
              stroke="var(--color-current)"
              strokeWidth={3}
              strokeLinecap="round"
              dot={false}
            />
          </LineChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

function ComparisonTooltip({
  point,
  previousName,
  currentName,
}: {
  point: ComparisonPoint;
  previousName: string;
  currentName: string;
}) {
  const rows = [
    { name: currentName, value: point.current, color: "var(--color-current)" },
    { name: previousName, value: point.previous, color: "var(--color-previous)" },
  ].filter((row) => row.value !== null);
  const difference =
    point.current !== null && point.previous !== null ? point.current - point.previous : null;

  return (
    <div className="bg-background min-w-[14rem] rounded-lg border px-4 py-3 text-sm shadow-xl">
      <p className="mb-2 font-semibold">{point.date}</p>
      <div className="space-y-1.5">
        {rows.map((row) => (
          <div key={row.name} className="flex items-center justify-between gap-6">
            <span className="text-muted-foreground flex items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color }} />
              {row.name}
            </span>
            <span className="font-mono font-semibold tabular-nums">{row.value!.toLocaleString()}</span>
          </div>
        ))}
      </div>
      {difference !== null && (
        <div className="mt-2 flex items-center justify-between gap-6 border-t pt-2">
          <span className="text-muted-foreground">Difference</span>
          <span
            className={`font-mono font-semibold tabular-nums ${difference < 0 ? "text-red-500" : "text-green-600"}`}
          >
            {difference > 0 ? "+" : difference < 0 ? "−" : "±"}
            {Math.abs(difference).toLocaleString()}
            {point.previous ? ` (${formatPercent(difference, point.previous)})` : ""}
          </span>
        </div>
      )}
    </div>
  );
}

function formatPercent(difference: number, base: number): string {
  const change = (difference / base) * 100;
  return `${change > 0 ? "+" : change < 0 ? "−" : "±"}${Math.abs(change).toFixed(1)}%`;
}

/** Today's total in large type, then the same day last year and the change. */
function TodaySummary({
  points,
  previousName,
  currentName,
}: {
  points: ComparisonPoint[];
  previousName: string;
  currentName: string;
}) {
  const today = [...points].reverse().find((p): p is ComparisonPoint & { current: number } => p.current !== null);
  if (!today) return <CardDescription>{currentName} has not opened yet</CardDescription>;

  const difference = today.previous === null ? null : today.current - today.previous;
  return (
    <div className="space-y-1 pt-1">
      <div className="flex items-baseline gap-2">
        <span className="text-3xl font-bold tabular-nums">{today.current.toLocaleString()}</span>
        <span className="text-muted-foreground text-sm">so far</span>
      </div>
      {difference !== null && today.previous !== null && (
        <CardDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>
            {previousName} had {today.previous.toLocaleString()} by {today.date}
          </span>
          {today.previous > 0 && (
            <span
              className={`rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums ${
                difference < 0 ? "bg-red-500/10 text-red-600" : "bg-green-500/10 text-green-600"
              }`}
            >
              {formatPercent(difference, today.previous)}
            </span>
          )}
        </CardDescription>
      )}
    </div>
  );
}
