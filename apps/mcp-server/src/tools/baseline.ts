import { z } from "zod";
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { getSandbox } from "../runtime/sandbox.js";
import { ReportLikeSchema, diffReports, ticketKey, type ReportLike } from "@ai-self-test/evidence";

export { diffReports, ticketKey, type ReportDiff } from "@ai-self-test/evidence";

export const HISTORY_DIR = ".sandbox/history";
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$/;

function gitHead(workspace: string): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: workspace, stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return undefined;
  }
}

function gitBranch(workspace: string): string | undefined {
  try {
    // symbolic-ref works before the first commit and fails when detached.
    return execFileSync("git", ["symbolic-ref", "--short", "HEAD"], {
      cwd: workspace,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    return undefined;
  }
}

function historyFile(workspace: string, key: string): string {
  if (!KEY_RE.test(key)) throw new Error(`invalid baseline key "${key}"`);
  return path.join(workspace, HISTORY_DIR, `${key}.json`);
}

export const BaselineSaveInputSchema = z.object({
  sandbox_id: z.string(),
  report: ReportLikeSchema.describe("output of the report tool"),
  key: z
    .string()
    .optional()
    .describe("defaults to <ticket>@<branch> when the report has a ticket, else the workspace git HEAD sha"),
});
export type BaselineSaveInput = z.infer<typeof BaselineSaveInputSchema>;

export async function baselineSave(input: BaselineSaveInput) {
  const sb = getSandbox(input.sandbox_id);
  const ticket = input.report.ticket?.key;
  const key = input.key ?? (ticket ? ticketKey(ticket, gitBranch(sb.spec.workspace)) : gitHead(sb.spec.workspace));
  if (!key) throw new Error("no key given and the workspace is not a git repository");
  const file = historyFile(sb.spec.workspace, key);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const doc = { key, saved_at: new Date().toISOString(), report: input.report };
  await fs.writeFile(file, JSON.stringify(doc, null, 2) + "\n");
  // `latest` pointer for "compare against the last saved run".
  await fs.writeFile(path.join(path.dirname(file), "latest.json"), JSON.stringify(doc, null, 2) + "\n");
  // Per-ticket pointer: compare against the last run for this ticket on any branch.
  if (ticket)
    await fs.writeFile(
      historyFile(sb.spec.workspace, ticketKey(ticket, "latest")),
      JSON.stringify(doc, null, 2) + "\n",
    );
  return { key, path: file };
}

const ReportRefSchema = z.union([z.string().describe("baseline key, e.g. a git sha or 'latest'"), ReportLikeSchema]);

export const ReportDiffInputSchema = z.object({
  sandbox_id: z.string(),
  base: ReportRefSchema.describe(
    "report object, or a baseline key: git sha, 'latest', '<ticket>@<branch>', '<ticket>@latest'",
  ),
  head: ReportRefSchema,
});
export type ReportDiffInput = z.infer<typeof ReportDiffInputSchema>;

async function resolveRef(workspace: string, ref: string | ReportLike): Promise<ReportLike> {
  if (typeof ref !== "string") return ref;
  const raw = await fs.readFile(historyFile(workspace, ref), "utf8").catch(() => {
    throw new Error(`baseline not found: ${ref}`);
  });
  return ReportLikeSchema.parse(JSON.parse(raw).report);
}

export async function reportDiff(input: ReportDiffInput) {
  const sb = getSandbox(input.sandbox_id);
  const [base, head] = await Promise.all([
    resolveRef(sb.spec.workspace, input.base),
    resolveRef(sb.spec.workspace, input.head),
  ]);
  const d = diffReports(base, head);
  return { ...d, has_regressions: d.regressions.length > 0 || (d.ac?.regressions.length ?? 0) > 0 };
}
