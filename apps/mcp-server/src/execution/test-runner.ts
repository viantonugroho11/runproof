import fs from "node:fs/promises";
import type { Sandbox } from "../runtime/sandbox.js";
import { runCommand, type RunResult } from "./command-executor.js";
import type { TestResult, TestType } from "@ai-self-test/evidence";
import { parseResults, type ParserName } from "@ai-self-test/evidence";
import { resolveInWorkspace } from "../security/filesystem-policy.js";
import { record } from "./timeline.js";
import { metrics } from "../observability/metrics.js";
import { randomBytes } from "node:crypto";

export type RunMode = "first" | "all" | "detect_flake";

export interface TestRunOptions {
  type: TestType;
  command: string;
  timeoutSeconds?: number;
  name?: string;
  cwd?: string;
  env?: Record<string, string>;
  /** How many times to execute (flake detection / deliberate reruns). Default 1. */
  runs?: number;
  mode?: RunMode;
  parser?: ParserName;
  /** Workspace-relative file the runner writes results to (preferred over stdout). */
  reportFile?: string;
}

export interface FlakeStats {
  runs: number;
  passes: number;
  failures: number;
  pass_rate: number;
  representative_failure?: { run: number; exitCode?: number; message: string };
  representative_pass?: { run: number; durationMs: number };
}

export type ExtendedTestResult = TestResult & {
  reason?: string;
  flaky?: boolean;
  flake?: FlakeStats;
  cases?: TestResult[];
  parse_error?: string;
};

const DEFAULT_BUDGET = { max: 3, windowSeconds: 60 };

/**
 * Retry budget: at most `max` identical (command, cwd) test_run calls per sliding
 * window. Returns undefined when allowed, or the reason when tripped.
 */
export function consumeRetryBudget(sb: Sandbox, command: string, cwd: string | undefined, now = Date.now()) {
  const budget = sb.spec.retryBudget ?? DEFAULT_BUDGET;
  const key = `${cwd ?? "."}\u0000${command}`;
  const windowMs = budget.windowSeconds * 1000;
  const recent = (sb.runHistory.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= budget.max) {
    sb.runHistory.set(key, recent);
    const retryInS = Math.ceil((windowMs - (now - recent[0]!)) / 1000);
    return `retry_budget_exceeded: ${recent.length} identical runs in the last ${budget.windowSeconds}s (max ${budget.max}); investigate the failure instead of rerunning, or wait ${retryInS}s`;
  }
  recent.push(now);
  sb.runHistory.set(key, recent);
  return undefined;
}

function failureMessage(r: RunResult): string {
  return (
    r.stderr.split("\n").slice(-20).join("\n").trim() ||
    r.stdout.split("\n").slice(-20).join("\n").trim() ||
    `exit ${r.exitCode}`
  );
}

function toStatus(r: RunResult): TestResult["status"] {
  return r.status === "passed" ? "passed" : r.status === "timeout" ? "blocked" : "failed";
}

async function applyParser(sb: Sandbox, opts: TestRunOptions, r: RunResult, result: ExtendedTestResult): Promise<void> {
  if (!opts.parser) return;
  try {
    const text = opts.reportFile
      ? await fs.readFile(resolveInWorkspace(sb.spec.workspace, opts.reportFile), "utf8")
      : r.stdout;
    const cases = parseResults(opts.parser, text, opts.type);
    result.cases = cases;
    if (cases.some((c) => c.status === "failed")) {
      result.status = "failed";
      result.failures = cases
        .filter((c) => c.status === "failed")
        .map((c) => ({
          message: `${c.name}: ${c.failures?.[0]?.message ?? "failed"}`,
          location: c.failures?.[0]?.location,
        }));
    } else if (cases.length === 0 && result.status === "passed") {
      // Exit 0 but nothing parsed: do not claim per-case evidence we do not have.
      result.parse_error = "parser found no test cases";
    }
  } catch (err) {
    result.parse_error = err instanceof Error ? err.message : String(err);
  }
}

export async function runTest(sb: Sandbox, opts: TestRunOptions): Promise<ExtendedTestResult> {
  const id = `t_${randomBytes(4).toString("hex")}`;
  const name = opts.name ?? opts.command.slice(0, 80);

  const denied = consumeRetryBudget(sb, opts.command, opts.cwd);
  if (denied) {
    metrics.policyDenials.inc({ kind: "retry_budget" });
    record(sb, "test_blocked", { name, reason: denied });
    return { id, name, type: opts.type, status: "blocked", reason: denied };
  }

  const runs = Math.max(1, opts.runs ?? 1);
  const mode: RunMode = opts.mode ?? (runs > 1 ? "detect_flake" : "first");
  const attempts: RunResult[] = [];
  record(sb, "test_started", { id, name, type: opts.type, runs, mode });

  for (let i = 0; i < runs; i++) {
    const r = await runCommand(sb, {
      command: opts.command,
      timeoutSeconds: opts.timeoutSeconds,
      cwd: opts.cwd,
      env: opts.env,
    });
    attempts.push(r);
    // "first": stop at the first pass (a deliberate, bounded retry). Earlier failures still mark it flaky.
    if (mode === "first" && r.status === "passed") break;
  }

  const last = attempts[attempts.length - 1]!;
  const passes = attempts.filter((a) => a.status === "passed").length;
  const failures = attempts.length - passes;

  let status: TestResult["status"];
  if (mode === "first") status = toStatus(last);
  else if (passes === attempts.length) status = "passed";
  else if (attempts.every((a) => a.status === "timeout")) status = "blocked";
  else status = "failed";

  const firstFail = attempts.findIndex((a) => a.status !== "passed");
  const firstPass = attempts.findIndex((a) => a.status === "passed");
  const representative = status === "passed" ? last : (attempts[firstFail] ?? last);

  const result: ExtendedTestResult = {
    id,
    name,
    type: opts.type,
    status,
    exitCode: representative.exitCode ?? undefined,
    stdout: representative.stdout,
    stderr: representative.stderr,
    durationMs: attempts.reduce((s, a) => s + a.durationMs, 0),
    failures: status === "failed" ? [{ message: failureMessage(representative) }] : undefined,
  };

  if (attempts.length > 1 || mode === "detect_flake") {
    result.flaky = passes > 0 && failures > 0;
    result.flake = {
      runs: attempts.length,
      passes,
      failures,
      pass_rate: Math.round((passes / attempts.length) * 1000) / 1000,
      representative_failure:
        firstFail >= 0
          ? {
              run: firstFail + 1,
              exitCode: attempts[firstFail]!.exitCode ?? undefined,
              message: failureMessage(attempts[firstFail]!),
            }
          : undefined,
      representative_pass:
        firstPass >= 0 ? { run: firstPass + 1, durationMs: attempts[firstPass]!.durationMs } : undefined,
    };
    // A flaky pass under "first" is still a pass, but it is never silently clean.
    if (mode === "first" && result.flaky) {
      result.failures = [{ message: `flaky: passed on attempt ${attempts.length} after ${failures} failure(s)` }];
    }
  }

  await applyParser(sb, opts, representative, result);
  record(sb, "test_finished", {
    id,
    name,
    status: result.status,
    flaky: result.flaky ?? false,
    cases: result.cases?.length,
    duration_ms: result.durationMs,
  });
  return result;
}

/** Run independent tests concurrently; results keep input order. */
export async function runTestBatch(
  sb: Sandbox,
  tests: TestRunOptions[],
  parallelism?: number,
): Promise<ExtendedTestResult[]> {
  const width = Math.max(1, Math.min(parallelism ?? Math.ceil(sb.spec.limits.cpuCores), tests.length));
  const results: ExtendedTestResult[] = new Array(tests.length);
  let next = 0;
  const worker = async () => {
    while (next < tests.length) {
      const i = next++;
      results[i] = await runTest(sb, tests[i]!);
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  return results;
}
