"use client";

import { Bar, BarChart, XAxis, YAxis, CartesianGrid } from "recharts";
import {
  ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";

import type { DailyApplicantCount } from "@/lib/conuhacks/daily-applicants";

interface WeeklyOverviewChartProps {
  /** One entry per Montreal calendar day, oldest first, ending today. */
  data: DailyApplicantCount[];
  weeklyTotal: number;
}

const chartConfig = {
  applicants: {
    label: "Applicants",
    color: "hsl(217, 91%, 60%)",
  },
} satisfies ChartConfig;

export function WeeklyOverviewChart({
  data,
  weeklyTotal,
}: WeeklyOverviewChartProps) {
  const chartData = data.map((entry, index) => ({
    day: index === data.length - 1 ? "Today" : entry.day,
    applicants: entry.count,
  }));

  return (
    <div className="flex h-full flex-col">
      <ChartContainer
        config={chartConfig}
        className="min-h-[200px] w-full flex-1"
      >
        <BarChart
          data={chartData}
          margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
        >
          <CartesianGrid
            vertical={false}
            strokeDasharray="3 3"
            className="stroke-muted"
          />
          <XAxis
            dataKey="day"
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 12 }}
            className="fill-muted-foreground"
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 12 }}
            className="fill-muted-foreground"
          />
          <ChartTooltip
            cursor={{ fill: "hsl(var(--muted))", opacity: 0.3 }}
            content={<ChartTooltipContent />}
          />
          <Bar
            dataKey="applicants"
            fill="var(--color-applicants)"
            radius={[4, 4, 0, 0]}
            maxBarSize={48}
          />
        </BarChart>
      </ChartContainer>
      <div className="mt-4 flex items-center gap-3">
        <span className="text-primary text-3xl font-bold">{weeklyTotal}</span>
        <span className="text-muted-foreground text-sm">
          We received{" "}
          <span className="text-foreground font-semibold">{weeklyTotal}</span>{" "}
          new applicants this past week (today and the 6 days before)! Keep up the great work!
        </span>
      </div>
    </div>
  );
}
