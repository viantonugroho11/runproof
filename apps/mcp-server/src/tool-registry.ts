import { z } from "zod";
import type { ServerConfig } from "./config/config.js";
import { findSandbox, listSandboxes } from "./runtime/sandbox.js";
import { audit, hashInput } from "./execution/audit-log.js";
import { record } from "./execution/timeline.js";
import { metrics } from "./observability/metrics.js";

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
import { assertSnapshot, AssertToolInputSchema } from "./tools/assert.js";
import { testDiscover, TestDiscoverInputSchema } from "./tools/test-discover.js";
import { logSearch, LogSearchInputSchema } from "./tools/log-search.js";
import { dbQuery, DbQueryInputSchema } from "./tools/db-query.js";
import { coverageReport, CoverageReportInputSchema } from "./tools/coverage-report.js";
import { browserInstall, BrowserInstallInputSchema } from "./tools/browser-install.js";
import { kafkaProduce, kafkaConsume, KafkaProduceInputSchema, KafkaConsumeInputSchema } from "./tools/kafka.js";
import { timelineGet, TimelineGetInputSchema } from "./tools/timeline-get.js";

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

export function buildTools(cfg: ServerConfig): ToolDef[] {
  return [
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
      "Snapshot assertion against the sandbox workspace: snapshot_matches compares `actual` with .sandbox/snapshots/<name>.json (the first run records it); snapshot_update rewrites it. Value assertions are not a tool: use scripts/evidence assert.",
      AssertToolInputSchema,
      assertSnapshot,
    ),
    def(
      "test_discover",
      "Enumerate test files for the detected (or specified) framework; returns file list + filter example.",
      TestDiscoverInputSchema,
      testDiscover,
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
  ];
}

let gaugesRegistered = false;
function registerGauges() {
  if (gaugesRegistered) return;
  gaugesRegistered = true;
  metrics.gauge("runproof_sandboxes_live", "Live sandboxes.", () => listSandboxes().length);
  metrics.gauge("runproof_processes_live", "Managed processes across sandboxes.", () =>
    listSandboxes().reduce((n, s) => n + s.processes.size, 0),
  );
  metrics.gauge("runproof_services_live", "Managed services across sandboxes.", () =>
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
