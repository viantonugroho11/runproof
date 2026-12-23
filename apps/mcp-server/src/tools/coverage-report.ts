import { z } from "zod";
import { getSandbox } from "../runtime/sandbox.js";
import { readWorkspaceFile } from "../runtime/workspace-files.js";

export const CoverageReportInputSchema = z.object({
  sandbox_id: z.string(),
  format: z.enum(["istanbul", "gocover", "lcov"]),
  path: z.string(),
});

export type CoverageReportInput = z.infer<typeof CoverageReportInputSchema>;

interface FileCoverage {
  path: string;
  lines: number;
  covered: number;
  percent: number;
}

interface Aggregate {
  format: string;
  lines: number;
  covered: number;
  percent: number;
  perFile: FileCoverage[];
}

function pct(covered: number, total: number): number {
  if (!total) return 0;
  return Math.round((covered / total) * 10000) / 100;
}

function parseIstanbul(text: string): Aggregate {
  const raw = JSON.parse(text);
  const perFile: FileCoverage[] = [];
  let lines = 0;
  let covered = 0;
  for (const [p, entry] of Object.entries(raw as Record<string, { s: Record<string, number> }>)) {
    const counts = Object.values(entry.s ?? {});
    const total = counts.length;
    const hit = counts.filter((n) => n > 0).length;
    lines += total;
    covered += hit;
    perFile.push({ path: p, lines: total, covered: hit, percent: pct(hit, total) });
  }
  return { format: "istanbul", lines, covered, percent: pct(covered, lines), perFile };
}

function parseGoCover(text: string): Aggregate {
  const perFileMap = new Map<string, { total: number; hit: number }>();
  for (const line of text.split("\n")) {
    if (!line || line.startsWith("mode:")) continue;
    const m = line.match(/^(\S+):\d+\.\d+,\d+\.\d+\s+(\d+)\s+(\d+)$/);
    if (!m) continue;
    const [, filePath, statements, hits] = m;
    const s = Number(statements);
    const h = Number(hits) > 0 ? s : 0;
    const cur = perFileMap.get(filePath!) ?? { total: 0, hit: 0 };
    cur.total += s;
    cur.hit += h;
    perFileMap.set(filePath!, cur);
  }
  const perFile: FileCoverage[] = [];
  let lines = 0;
  let covered = 0;
  for (const [p, v] of perFileMap) {
    lines += v.total;
    covered += v.hit;
    perFile.push({ path: p, lines: v.total, covered: v.hit, percent: pct(v.hit, v.total) });
  }
  return { format: "gocover", lines, covered, percent: pct(covered, lines), perFile };
}

function parseLcov(text: string): Aggregate {
  const perFile: FileCoverage[] = [];
  let lines = 0;
  let covered = 0;
  let current: { path: string; lf: number; lh: number } | null = null;
  for (const l of text.split("\n")) {
    if (l.startsWith("SF:")) current = { path: l.slice(3).trim(), lf: 0, lh: 0 };
    else if (l.startsWith("LF:") && current) current.lf = Number(l.slice(3));
    else if (l.startsWith("LH:") && current) current.lh = Number(l.slice(3));
    else if (l.startsWith("end_of_record") && current) {
      perFile.push({
        path: current.path,
        lines: current.lf,
        covered: current.lh,
        percent: pct(current.lh, current.lf),
      });
      lines += current.lf;
      covered += current.lh;
      current = null;
    }
  }
  return { format: "lcov", lines, covered, percent: pct(covered, lines), perFile };
}

export async function coverageReport(input: CoverageReportInput) {
  const sb = getSandbox(input.sandbox_id);
  const text = await readWorkspaceFile(sb, input.path);
  switch (input.format) {
    case "istanbul":
      return parseIstanbul(text);
    case "gocover":
      return parseGoCover(text);
    case "lcov":
      return parseLcov(text);
    default:
      throw new Error(`unknown format: ${input.format satisfies never}`);
  }
}
