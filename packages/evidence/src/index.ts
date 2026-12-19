export * from "./test-result.js";
export * from "./parsers.js";
export * from "./assertions.js";
export { unifiedDiff } from "./diff.js";
export * from "./ac-matrix.js";
export { extractAc, storageToLines, adfToLines, type AcKind, type AcExtracted } from "./ac-extract.js";
export {
  extractKeys,
  rankTickets,
  type SourceKind,
  type Confidence,
  type SourceText,
  type Candidate,
  type TicketDetection,
} from "./ticket.js";
export {
  featureOf,
  matchTests,
  frameworkOf,
  TEST_RE,
  UI_RE,
  type Framework,
  type Reason,
  type ChangedFile,
  type SuggestedTest,
} from "./scope.js";
export { ReportLikeSchema, ticketKey, diffReports, type ReportLike, type ReportDiff } from "./report-diff.js";
export {
  FlipInputSchema,
  flipCheck,
  flipVerdict,
  flipOverall,
  type FlipVerdict,
  type FlipOverall,
  type FlipCase,
  type FlipResult,
} from "./flip.js";
export {
  BuildReportInputSchema,
  ReportResultSchema,
  buildReport,
  type ReportInput,
  type ReportResult,
  type FinalStatus,
} from "./report.js";
export { BrowserStepSchema } from "./browser-step.js";
