import { z } from "zod";
import { findSandbox } from "../runtime/sandbox.js";
import { BuildReportInputSchema, buildReport } from "@ai-self-test/evidence";

export { ReportResultSchema, type ReportResult, type FinalStatus } from "@ai-self-test/evidence";

export const ReportInputSchema = BuildReportInputSchema.omit({ timeline: true }).extend({
  sandbox_id: z.string().optional().describe("include this sandbox's timeline inline"),
});

export type ReportInput = z.input<typeof ReportInputSchema>;

/** MCP wrapper: resolve the sandbox timeline, then compose the report in @ai-self-test/evidence. */
export function report(raw: ReportInput) {
  const { sandbox_id, ...rest } = ReportInputSchema.parse(raw);
  const sb = sandbox_id ? findSandbox(sandbox_id) : undefined;
  return buildReport({ ...rest, timeline: sb ? sb.timeline : undefined });
}
