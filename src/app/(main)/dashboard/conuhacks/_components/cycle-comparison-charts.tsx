"use client";

import { useEffect, useState } from "react";

import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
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
        <CardDescription>{summarize(points, previousName, currentName)}</CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer config={config} className="aspect-auto h-[260px] w-full">
          <LineChart data={points} margin={{ left: 4, right: 12 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
            <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => v.toLocaleString()} />
            <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
            <ChartLegend content={<ChartLegendContent />} />
            <Line dataKey="previous" type="stepAfter" stroke="var(--color-previous)" strokeWidth={2} dot={false} />
            <Line dataKey="current" type="stepAfter" stroke="var(--color-current)" strokeWidth={2} dot={false} />
          </LineChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

/** "1,601 so far vs 2,015 for ConUHacks X by Dec 15 (−20.5%)": today against the same day last year. */
function summarize(points: ComparisonPoint[], previousName: string, currentName: string): string {
  const today = [...points].reverse().find((p): p is ComparisonPoint & { current: number } => p.current !== null);
  if (!today) return `${currentName} has not opened yet`;
  if (today.previous === null || today.previous === 0) return `${today.current.toLocaleString()} for ${currentName} so far`;
  const change = ((today.current - today.previous) / today.previous) * 100;
  const sign = change > 0 ? "+" : change < 0 ? "−" : "±";
  return `${today.current.toLocaleString()} so far vs ${today.previous.toLocaleString()} for ${previousName} by ${today.date} (${sign}${Math.abs(change).toFixed(1)}%)`;
}
