/**
 * Freezes a finished cycle's daily application counts as the "previous year" of the comparison charts.
 * The CSV is an export of the applications collection with status, school and createdAt columns
 * (as in HackConcordia/graph_creator). Only daily totals are written; no applicant rows leave the CSV.
 *
 *   npm run build:cycle-snapshot -- ../graph_creator/2026.csv "ConUHacks X" 2025-11-06
 */
import { readFileSync, writeFileSync } from "node:fs";

import { countCycleByDay, type CycleApplication, type CycleSnapshot } from "../src/lib/conuhacks/cycle-comparison";

const OUTPUT = "src/lib/conuhacks/previous-cycle.json";

// A quoted field may hold commas ("Rutgers, The State University of New Jersey").
function parseCsvLine(line: string): string[] {
  const fields = line.match(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g) ?? [];
  return fields.map((f) => f.replace(/,$/, "").replace(/^"(.*)"$/, "$1").replace(/""/g, '"'));
}

function main(): void {
  const [csvPath, name, start] = process.argv.slice(2);
  if (!csvPath || !name || !/^\d{4}-\d{2}-\d{2}$/.test(start ?? "")) {
    throw new Error('Usage: build-cycle-snapshot <export.csv> "<cycle name>" <YYYY-MM-DD start>');
  }

  const [header, ...lines] = readFileSync(csvPath, "utf8").split(/\r?\n/).filter(Boolean);
  const columns = parseCsvLine(header);
  for (const column of ["status", "school", "createdAt"]) {
    if (!columns.includes(column)) throw new Error(`The CSV has no "${column}" column`);
  }

  const apps: CycleApplication[] = lines.map((line) => {
    const values = parseCsvLine(line);
    return Object.fromEntries(columns.map((column, i) => [column, values[i]]));
  });

  const snapshot: CycleSnapshot = { name, start, counts: countCycleByDay(apps, start) };
  writeFileSync(OUTPUT, `${JSON.stringify(snapshot)}\n`);
  console.log(`Wrote ${OUTPUT}: ${snapshot.counts.all.reduce((a, b) => a + b, 0)} applications over ${snapshot.counts.all.length} days`);
}

main();
