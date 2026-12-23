import { z } from "zod";
// Final report composition: summary, status verdict, failure grouping, AC matrix. Pure: no I/O.
import type { Artifact } from "./test-result.js";
import { AcItemSchema, TicketSchema, acFullyVerified, buildAcMatrix, summarizeAc } from "./ac-matrix.js";

const StatusSchema = z.enum(["passed", "failed", "not_run", "blocked", "unknown"]);
const TypeSchema = z.enum(["unit", "integration", "api", "e2e", "custom"]);
const FailureSchema = z.object({
  message: z.string(),
  location: z.string().optional(),
  request_id: z.string().optional(),
});
const ArtifactSchema = z.object({
  name: z.string(),
  path: z.string(),
  contentType: z.string().optional(),
  sizeBytes: z.number().optional(),
});
const CaseSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: TypeSchema,
  status: StatusSchema,
  durationMs: z.number().optional(),
  failures: z.array(FailureSchema).optional(),
  flaky: z.boolean().optional(),
});

export const ReportResultSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    type: TypeSchema,
    status: StatusSchema,
    durationMs: z.number().optional(),
    exitCode: z.number().optional(),
    failures: z.array(FailureSchema).optional(),
    artifacts: z.array(ArtifactSchema).optional(),
    flaky: z.boolean().optional(),
    cases: z.array(CaseSchema).optional(),
    request_ids: z.array(z.string()).optional().describe("request ids this check exercised (trace correlation)"),
  })
  .passthrough();

export const BuildReportInputSchema = z.object({
  results: z.array(ReportResultSchema),
  evidence: z.array(z.object({ kind: z.string(), data: z.unknown(), timestamp: z.string() })).optional(),
  notes: z.string().optional(),
  timeline: z.unknown().optional().describe("timeline to include inline, e.g. timeline_get output"),
  coverage: z.unknown().optional().describe("coverage_report output to attach"),
  ticket: TicketSchema.optional().describe("the ticket this self-test verifies"),
  ac: z
    .array(AcItemSchema)
    .optional()
    .describe(
      "acceptance criteria; each maps to results via covered_by. Uncovered AC cap the status at partially_verified",
    ),
});

export type ReportInput = z.input<typeof BuildReportInputSchema>;
export type ReportResult = z.infer<typeof ReportResultSchema>;
export type FinalStatus = "passed" | "failed" | "partially_verified";

/** Collect every request id mentioned by a result (explicit list + per-failure ids). */
function requestIdsOf(r: ReportResult): string[] {
  const ids = new Set<string>(r.request_ids ?? []);
  for (const f of r.failures ?? []) if (f.request_id) ids.add(f.request_id);
  return [...ids];
}

/**
 * AC backed by a whole test suite (no per-case results) prove less than they
 * look: the suite may pass without the one case that matters. Point the agent
 * at `parser`.
 */
function wholeSuiteNote(acMatrix: ReturnType<typeof buildAcMatrix> | undefined, results: ReportResult[]) {
  if (!acMatrix) return undefined;
  const suites = new Set(
    results.filter((r) => r.type !== "api" && r.type !== "custom" && !r.cases?.length).map((r) => r.id),
  );
  const refs = [...new Set(acMatrix.flatMap((a) => a.covered_by).filter((ref) => suites.has(ref)))];
  if (refs.length === 0) return undefined;
  return `AC covered by whole suites without per-case results (${refs.join(", ")}); rerun with test_run.parser to map single cases`;
}

export function buildReport(raw: ReportInput) {
  const input = BuildReportInputSchema.parse(raw);
  // One flaky case makes the whole result flaky, whoever composed it.
  const results = input.results.map((r) => (r.cases?.some((c) => c.flaky) ? { ...r, flaky: true } : r));
  const evidence = input.evidence ?? [];
  const total = results.length;
  const count = (s: string) => results.filter((r) => r.status === s).length;
  const flakyCount = results.filter((r) => r.flaky).length;
  const summary = {
    total,
    passed: count("passed"),
    failed: count("failed"),
    not_run: count("not_run"),
    blocked: count("blocked"),
    unknown: count("unknown"),
    flaky: flakyCount,
    // llm_judgment evidence is informational; it never contributes to `passed`.
    llm_judgments: evidence.filter((e) => e.kind === "llm_judgment").length,
  };

  const cases = results.flatMap((r) => r.cases ?? []);
  const caseSummary =
    cases.length > 0
      ? {
          total: cases.length,
          passed: cases.filter((c) => c.status === "passed").length,
          failed: cases.filter((c) => c.status === "failed").length,
          not_run: cases.filter((c) => c.status === "not_run").length,
        }
      : undefined;

  const acMatrix = input.ac ? buildAcMatrix(input.ac, results) : undefined;
  const acIncomplete = acMatrix !== undefined && !acFullyVerified(acMatrix);

  const status: FinalStatus =
    summary.failed > 0
      ? "failed"
      : total === 0 ||
          summary.not_run > 0 ||
          summary.blocked > 0 ||
          summary.unknown > 0 ||
          flakyCount > 0 ||
          acIncomplete
        ? "partially_verified"
        : "passed";

  const failures = results
    .filter((r) => r.status === "failed" || r.status === "blocked")
    .map((r) => {
      const ids = requestIdsOf(r);
      const related =
        ids.length > 0
          ? evidence.filter((e) => {
              const text = JSON.stringify(e.data ?? "");
              return ids.some((id) => text.includes(id));
            })
          : [];
      return {
        id: r.id,
        name: r.name,
        type: r.type,
        status: r.status,
        failures: r.failures ?? [],
        request_ids: ids.length ? ids : undefined,
        related_evidence: related.length ? related : undefined,
      };
    });
  const artifacts: Artifact[] = results.flatMap((r) => r.artifacts ?? []);

  return {
    status,
    summary,
    cases: caseSummary,
    checks: results.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      status: r.status,
      durationMs: r.durationMs,
      flaky: r.flaky || undefined,
    })),
    failures,
    artifacts,
    coverage: input.coverage,
    evidence,
    timeline: input.timeline,
    notes:
      [input.notes, total === 0 ? "no checks were executed" : undefined, wholeSuiteNote(acMatrix, results)]
        .filter(Boolean)
        .join("; ") || undefined,
    ...(input.ticket ? { ticket: input.ticket } : {}),
    ...(acMatrix ? { ac_matrix: acMatrix, ac_summary: summarizeAc(acMatrix) } : {}),
  };
}
