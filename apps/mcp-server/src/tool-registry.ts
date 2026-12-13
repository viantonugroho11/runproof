import { z } from "zod";
import type { ServerConfig } from "./config/config.js";
import { findSandbox, listSandboxes } from "./runtime/sandbox.js";
import { audit, hashInput } from "./execution/audit-log.js";
import { record } from "./execution/timeline.js";
import { metrics } from "./observability/metrics.js";

import { projectDetect, ProjectDetectInputSchema } from "./tools/project-detect.js";
import { sandboxCreate, SandboxCreateInputSchema } from "./tools/sandbox-create.js";
import { sandboxDestroy, SandboxDestroyInputSchema } from "./tools/sandbox-destroy.js";
import { commandRun, CommandRunInputSchema } from "./tools/command-run.js";
import { programRun, programStop, ProgramRunInputSchema, ProgramStopInputSchema } from "./tools/program-run.js";
import { testRun, testRunBatch, TestRunInputSchema, TestRunBatchInputSchema } from "./tools/test-run.js";
import {
  serviceStart,
  serviceStop,
  serviceLogs,
  ServiceStartInputSchema,
  ServiceStopInputSchema,
  ServiceLogsInputSchema,
} from "./tools/service-start.js";
import { httpRequest, HttpRequestInputSchema } from "./tools/http-request.js";
import { browserRun, BrowserRunInputSchema } from "./tools/browser-run.js";
import { assertAny, AssertToolInputSchema } from "./tools/assert.js";
import { report, ReportInputSchema } from "./tools/report.js";
import { testDiscover, TestDiscoverInputSchema } from "./tools/test-discover.js";
import { fileAssert, FileAssertInputSchema } from "./tools/file-assert.js";
import { logSearch, LogSearchInputSchema } from "./tools/log-search.js";
import { dbQuery, DbQueryInputSchema } from "./tools/db-query.js";
import { coverageReport, CoverageReportInputSchema } from "./tools/coverage-report.js";
import { browserInstall, BrowserInstallInputSchema } from "./tools/browser-install.js";
import { semanticEvaluate, SemanticEvaluateInputSchema } from "./tools/semantic-evaluate.js";
import { kafkaProduce, kafkaConsume, KafkaProduceInputSchema, KafkaConsumeInputSchema } from "./tools/kafka.js";
import { timelineGet, TimelineGetInputSchema } from "./tools/timeline-get.js";
import { baselineSave, reportDiff, BaselineSaveInputSchema, ReportDiffInputSchema } from "./tools/baseline.js";
import { contractRun, ContractRunInputSchema } from "./tools/contract-run.js";
import { ticketDetect, TicketDetectInputSchema } from "./tools/ticket-detect.js";
import { scopeFromChanges, ScopeFromChangesInputSchema } from "./tools/scope-from-changes.js";
import { acExtract, AcExtractInputSchema } from "./tools/ac-extract.js";

export interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodTypeAny;
  handler: (input: never) => unknown | Promise<unknown>;
}

function def<S extends z.ZodTypeAny>(
  name: string,
  description: string,
  schema: S,
  handler: (input: z.infer<S>) => unknown | Promise<unknown>,
): ToolDef {
  return { name, description, schema, handler: handler as ToolDef["handler"] };
}

/**
 * Logic-only tools: they interpret evidence instead of executing anything. Each one now has a
 * replacement on the Skill side (scripts/evidence, built on @ai-self-test/evidence) or belongs to
 * the agent's own judgment. They keep working unchanged until v1.0; see docs/rfc-thin-mcp.md.
 */
export const DEPRECATED_SINCE = "0.5.0";
export const REMOVED_IN = "1.0.0";

interface Deprecation {
  replacement: string;
  /** When set, only calls for which this returns true are deprecated (e.g. assert keeps snapshots). */
  appliesTo?: (input: Record<string, unknown>) => boolean;
}

export const DEPRECATED_TOOLS: Record<string, Deprecation> = {
  assert: {
    replacement:
      "scripts/evidence assert (snapshot_* kinds stay on this tool: they read and write the sandbox workspace)",
    appliesTo: (i) => i.kind !== "snapshot_matches" && i.kind !== "snapshot_update",
  },
  file_assert: { replacement: "command_run to read the file, then scripts/evidence assert" },
  report: { replacement: "scripts/evidence report (pass timeline_get output as `timeline`)" },
  report_diff: { replacement: "scripts/evidence report-diff" },
  baseline_save: {
    replacement: "scripts/evidence baseline-key, then command_run to write .sandbox/history/<key>.json",
  },
  ac_extract: { replacement: "scripts/evidence extract-ac" },
  ticket_detect: {
    replacement: "command_run (git branch --show-current, git log) for the texts, then scripts/evidence detect-ticket",
  },
  scope_from_changes: {
    replacement: "command_run (git diff --name-status) and test_discover for the inputs, then scripts/evidence scope",
  },
  project_detect: { replacement: "test_discover plus command_run to read the manifests; classify them yourself" },
  semantic_evaluate: {
    replacement: "none: judge narrative criteria yourself and record the conclusion as llm_judgment evidence",
  },
  contract_run: {
    replacement:
      "a Skill workflow (workflows/*.yaml) driving executor tools, then scripts/evidence report; the CLI keeps `ai-self-test run`",
  },
};

function deprecationNote(name: string): string {
  return `[DEPRECATED since ${DEPRECATED_SINCE}, removed in ${REMOVED_IN}. Use instead: ${DEPRECATED_TOOLS[name]!.replacement}.] `;
}

/** Mark a logic-only tool: prefix its description and tag object results with `deprecated`. */
function markDeprecated(t: ToolDef): ToolDef {
  const d = DEPRECATED_TOOLS[t.name];
  if (!d) return t;
  const handler = async (input: never) => {
    const result = await t.handler(input);
    const applies = d.appliesTo ? d.appliesTo(input as Record<string, unknown>) : true;
    if (!applies || result === null || typeof result !== "object" || Array.isArray(result)) return result;
    return {
      ...(result as Record<string, unknown>),
      deprecated: { since: DEPRECATED_SINCE, removed_in: REMOVED_IN, replacement: d.replacement },
    };
  };
  return { ...t, description: deprecationNote(t.name) + t.description, handler: handler as ToolDef["handler"] };
}

export function buildTools(cfg: ServerConfig): ToolDef[] {
  const tools = allTools(cfg).map(markDeprecated);
  return cfg.legacyTools ? tools : tools.filter((t) => !(t.name in DEPRECATED_TOOLS));
}

function allTools(cfg: ServerConfig): ToolDef[] {
  return [
    def(
      "project_detect",
      "Detect project languages, test frameworks, infra (Docker/Compose), and available scripts.",
      ProjectDetectInputSchema,
      projectDetect,
    ),
    def(
      "sandbox_create",
      "Create a sandbox (process or docker runtime) with resource limits, network policy and an allowlist-enforcing egress proxy.",
      SandboxCreateInputSchema,
      (i) => sandboxCreate(i, cfg),
    ),
    def(
      "sandbox_destroy",
      "Destroy a sandbox and kill all its managed processes/services.",
      SandboxDestroyInputSchema,
      sandboxDestroy,
    ),
    def(
      "command_run",
      "Run a shell command inside a sandbox with timeout and structured, secret-redacted stdout/stderr.",
      CommandRunInputSchema,
      commandRun,
    ),
    def(
      "program_run",
      "Start a long-lived program (server) with optional healthcheck; returns process_id.",
      ProgramRunInputSchema,
      programRun,
    ),
    def("program_stop", "Gracefully stop a program started by program_run.", ProgramStopInputSchema, programStop),
    def(
      "test_run",
      "Run a test command; normalized TestResult. Supports runs/mode (flake detection), per-case parsers, and a retry budget.",
      TestRunInputSchema,
      testRun,
    ),
    def(
      "test_run_batch",
      "Run independent test commands concurrently (bounded by parallelism / CPU limit); results in input order.",
      TestRunBatchInputSchema,
      testRunBatch,
    ),
    def(
      "service_start",
      "Start a dependency service via docker-compose, docker run, or plain process.",
      ServiceStartInputSchema,
      serviceStart,
    ),
    def("service_stop", "Stop a service started by service_start.", ServiceStopInputSchema, serviceStop),
    def(
      "service_logs",
      "Retrieve stdout/stderr for a managed service; filter by request_id for trace correlation.",
      ServiceLogsInputSchema,
      serviceLogs,
    ),
    def(
      "http_request",
      "Execute an HTTP request; enforces production-URL and network allowlist policy; injects x-request-id.",
      HttpRequestInputSchema,
      httpRequest,
    ),
    def(
      "browser_run",
      "Run Playwright browser steps against base_url; returns screenshots, console, network errors.",
      BrowserRunInputSchema,
      browserRun,
    ),
    def(
      "assert",
      "Deterministic assertion evaluator (equals/contains/http_status/json_path/json_schema/snapshot_matches/...).",
      AssertToolInputSchema,
      assertAny,
    ),
    def(
      "report",
      "Aggregate TestResult[] into a final report with summary, failures (+related evidence by request_id), timeline.",
      ReportInputSchema,
      report,
    ),
    def(
      "test_discover",
      "Enumerate test files for the detected (or specified) framework; returns file list + filter example.",
      TestDiscoverInputSchema,
      testDiscover,
    ),
    def(
      "file_assert",
      "Assert file exists/absent/equals/contains/matches/json_schema inside the sandbox workspace. Deterministic.",
      FileAssertInputSchema,
      fileAssert,
    ),
    def(
      "log_search",
      "Regex/substring and/or request_id search over a managed service's logs; returns matches with line numbers.",
      LogSearchInputSchema,
      logSearch,
    ),
    def(
      "db_query",
      "Run parameterized SQL against a SQLite file inside the sandbox. Refuses production-looking paths.",
      DbQueryInputSchema,
      dbQuery,
    ),
    def(
      "coverage_report",
      "Parse istanbul/gocover/lcov coverage output into a normalized per-file summary.",
      CoverageReportInputSchema,
      coverageReport,
    ),
    def(
      "browser_install",
      "Install Playwright browser binaries into the sandbox (chromium/firefox/webkit).",
      BrowserInstallInputSchema,
      browserInstall,
    ),
    def(
      "semantic_evaluate",
      "LLM-based judgment (OpenAI-compatible). Always tagged llm_judgment; never a deterministic pass.",
      SemanticEvaluateInputSchema,
      semanticEvaluate,
    ),
    def(
      "kafka_produce",
      "Produce messages to a Kafka topic (kafkajs). Honors network allowlist on brokers.",
      KafkaProduceInputSchema,
      kafkaProduce,
    ),
    def(
      "kafka_consume",
      "Consume a bounded, seek-safe batch from a Kafka topic (kafkajs). Finite — never a live stream.",
      KafkaConsumeInputSchema,
      kafkaConsume,
    ),
    def(
      "timeline_get",
      "Ordered, monotonic event timeline of a sandbox (processes, healthchecks, requests, browser, tests).",
      TimelineGetInputSchema,
      timelineGet,
    ),
    def(
      "baseline_save",
      "Persist a report under .sandbox/history/<key>.json (key defaults to git HEAD) for regression comparison.",
      BaselineSaveInputSchema,
      baselineSave,
    ),
    def(
      "report_diff",
      "Compare two reports (objects or saved baseline keys): regressions (pass→fail), fixed, added, removed.",
      ReportDiffInputSchema,
      reportDiff,
    ),
    def(
      "contract_run",
      "Execute a self-test contract YAML end-to-end (sandbox, steps, expectations) and return the final report.",
      ContractRunInputSchema,
      (i) => contractRun(i, cfg),
    ),
    def(
      "ticket_detect",
      "Detect the Jira-style ticket key for the current change from hints (URLs, chat), git branch, commits and the open PR. Returns key + confidence, or a question to ask when ambiguous.",
      TicketDetectInputSchema,
      ticketDetect,
    ),
    def(
      "scope_from_changes",
      "Scope a self-test from the git diff: changed files vs merge-base, feature directories, related tests (co-located, same feature, ticket key or keyword in path) and copy-pasteable test commands with parsers. Runs nothing.",
      ScopeFromChangesInputSchema,
      scopeFromChanges,
    ),
    def(
      "ac_extract",
      "Extract acceptance criteria (Given/When/Then, checklists, lists or tables under an 'Acceptance Criteria' heading) from issue or PRD text the agent already fetched. Deterministic; returns stable AC-n ids and the lines it could not parse.",
      AcExtractInputSchema,
      acExtract,
    ),
  ];
}

let gaugesRegistered = false;
function registerGauges() {
  if (gaugesRegistered) return;
  gaugesRegistered = true;
  metrics.gauge("aist_sandboxes_live", "Live sandboxes.", () => listSandboxes().length);
  metrics.gauge("aist_processes_live", "Managed processes across sandboxes.", () =>
    listSandboxes().reduce((n, s) => n + s.processes.size, 0),
  );
  metrics.gauge("aist_services_live", "Managed services across sandboxes.", () =>
    listSandboxes().reduce((n, s) => n + s.services.size, 0),
  );
}

export interface CallOutcome {
  ok: boolean;
  result?: unknown;
  error?: string;
}

/**
 * Validate + dispatch one tool call. Every call is counted/timed in metrics;
 * sandbox-scoped calls are also written to the audit log (hashed input) and the
 * sandbox timeline.
 */
export async function callTool(tools: ToolDef[], name: string, args: unknown): Promise<CallOutcome> {
  registerGauges();
  const t = tools.find((x) => x.name === name);
  if (!t) return { ok: false, error: `unknown tool: ${name}` };
  const started = performance.now();
  const sidIn = (args as { sandbox_id?: unknown } | undefined)?.sandbox_id;
  const sbBefore = typeof sidIn === "string" ? findSandbox(sidIn) : undefined;
  if (sbBefore && !sbBefore.destroyed && name !== "timeline_get") record(sbBefore, "tool_started", { tool: name });

  let outcome: CallOutcome;
  try {
    const parsed = t.schema.parse(args ?? {});
    const result = await t.handler(parsed as never);
    outcome = { ok: true, result };
  } catch (err) {
    outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  const seconds = (performance.now() - started) / 1000;
  metrics.toolCalls.inc({ tool: name, status: outcome.ok ? "ok" : "error" });
  metrics.toolDuration.observe({ tool: name }, seconds);

  const sidOut = (outcome.result as { sandbox_id?: unknown } | undefined)?.sandbox_id;
  const sb = sbBefore ?? (typeof sidOut === "string" ? findSandbox(sidOut) : undefined);
  if (sb) {
    audit(sb, {
      kind: "tool_call",
      tool: name,
      input_hash: hashInput(args ?? {}),
      exit_status: outcome.ok ? "ok" : "error",
      error: outcome.error,
      duration_ms: Math.round(seconds * 1000),
    });
    if (!sb.destroyed && name !== "timeline_get") {
      record(sb, "tool_finished", { tool: name, ok: outcome.ok, duration_ms: Math.round(seconds * 1000) });
    }
  }
  return outcome;
}
